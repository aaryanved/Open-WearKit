import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { generateEncryptionKey } from "../crypto.js";
import { ALL_METRICS, METRICS, type MetricName } from "../metrics.js";
import { addMissingEnv, ensureGitIgnored, loadEnv, type EnvEntry } from "./env.js";
import { detectProject, frameworkLabel, installCommand, type ProjectInfo } from "./project.js";
import {
  AGENT_SECTION_MARKER,
  agentSection,
  expressRoutes,
  nextPage,
  nextRoute,
  nodeExample,
  serverModule,
} from "./templates.js";
import type { Ui } from "./ui.js";

export interface InitOptions {
  cwd: string;
  /** Metrics to request; prompts (or defaults to all) when omitted. */
  metrics?: MetricName[];
  /** Use mock data; prompts (or defaults to "no credentials yet") when omitted. */
  mock?: boolean;
  install: boolean;
  force: boolean;
  agentDocs: boolean;
}

export interface InitResult {
  project: { framework: string; typescript: boolean; packageManager: string };
  created: string[];
  skipped: string[];
  envFile: string;
  envKeysAdded: string[];
  gitignoreAdded: string[];
  installed: boolean | null;
  mock: boolean;
  nextSteps: string[];
}

const SETUP_GUIDE = "https://developers.google.com/health/setup";

export async function runInit(options: InitOptions, ui: Ui): Promise<InitResult> {
  const project = detectProject(options.cwd);
  if (!project) {
    throw new UsageError(
      `No package.json found in ${options.cwd}. Run \`npx wearkit init\` from your project's root folder.`,
    );
  }

  ui.intro("WearKit setup");
  ui.info(
    `Detected ${frameworkLabel(project)}, ${project.typescript ? "TypeScript" : "JavaScript"}, ${project.packageManager}.`,
  );
  if (project.framework === "next-pages") {
    ui.warn(
      "Pages Router detected. WearKit adds App Router files (an app/ directory), which Next.js runs alongside pages/.",
    );
  }
  if (project.nextMajor !== null && project.nextMajor < 15) {
    ui.warn(
      `Next.js ${project.nextMajor} detected. The generated page targets Next.js 15 or later (async searchParams).`,
    );
  }

  const metrics =
    options.metrics ??
    (await ui.multiselect(
      "Which data should your app request access to?",
      ALL_METRICS.map((metric) => ({
        value: metric,
        label: metric,
        hint: METRICS[metric].description,
      })),
      [...ALL_METRICS],
    ));

  const env = loadEnv(project.root);
  const hasCredentials = Boolean(env.WEARKIT_GOOGLE_CLIENT_ID && env.WEARKIT_GOOGLE_CLIENT_SECRET);
  const mock =
    options.mock ??
    (await ui.confirm(
      hasCredentials
        ? "Google credentials found. Use mock data anyway?"
        : "No Google credentials yet. Start with mock data (synthetic, no Google account needed)?",
      !hasCredentials,
    ));

  const installed = options.install && !project.hasWearKit ? install(project, ui) : null;

  const files = plannedFiles(project);
  const created: string[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    const path = join(project.root, file.path);
    if (existsSync(path) && !options.force) {
      skipped.push(file.path);
      ui.warn(`${file.path} already exists; left unchanged (use --force to overwrite).`);
      continue;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.content);
    created.push(file.path);
    ui.success(`Created ${file.path}`);
  }

  const port = 3000;
  const redirectUri =
    project.framework === "node"
      ? "http://localhost:8787/callback"
      : `http://localhost:${port}/api/wearkit/callback`;
  const metricsValue = metrics.length === ALL_METRICS.length ? "" : metrics.join(",");
  const entries: EnvEntry[] = [
    {
      key: "WEARKIT_MOCK",
      value: String(mock),
      comment: "true serves synthetic data and never calls Google.",
    },
    {
      key: "WEARKIT_GOOGLE_CLIENT_ID",
      value: "",
      comment: `OAuth client ID (type "Web application") from Google Cloud: ${SETUP_GUIDE}`,
    },
    {
      key: "WEARKIT_GOOGLE_CLIENT_SECRET",
      value: "",
      comment: "OAuth client secret. Server-side only.",
    },
    {
      key: "WEARKIT_GOOGLE_REDIRECT_URI",
      value: redirectUri,
      comment: "Must exactly match an Authorized redirect URI of the OAuth client.",
    },
    ...(metricsValue
      ? [{ key: "WEARKIT_METRICS", value: metricsValue, comment: "Metrics to request access to." }]
      : []),
  ];

  const envKeysAdded = await addMissingEnv(
    join(project.root, project.envFile),
    [
      ...entries,
      {
        key: "WEARKIT_ENCRYPTION_KEY",
        value: generateEncryptionKey(),
        comment: "Encrypts stored tokens. Keep it secret; changing it disconnects every user.",
      },
    ],
    "# WearKit",
  );
  if (envKeysAdded.length > 0) ui.success(`Added ${envKeysAdded.join(", ")} to ${project.envFile}`);

  const exampleAdded = await addMissingEnv(
    join(project.root, ".env.example"),
    [
      ...entries.map((entry) =>
        entry.key === "WEARKIT_MOCK" ? { ...entry, value: "true" } : entry,
      ),
      {
        key: "WEARKIT_ENCRYPTION_KEY",
        value: "",
        comment: "Generate with: npx wearkit keygen",
      },
    ],
    "# WearKit: copy to your env file and fill in. Never commit real values.",
  );
  if (exampleAdded.length > 0) ui.success("Updated .env.example");

  let gitignoreAdded: string[] = [];
  if (project.isGitRepo) {
    gitignoreAdded = await ensureGitIgnored(project.root, [
      { pattern: project.envFile, probe: project.envFile },
      { pattern: ".wearkit/", probe: ".wearkit/connections/x" },
    ]);
    if (gitignoreAdded.length > 0) ui.success(`Added ${gitignoreAdded.join(", ")} to .gitignore`);
  } else {
    ui.warn(
      `Not a git repository. Make sure ${project.envFile} and .wearkit/ are never committed.`,
    );
  }

  if (options.agentDocs) {
    const server = files.find((file) => file.role === "server")?.path ?? "";
    const route = files.find((file) => file.role === "route")?.path;
    const page = files.find((file) => file.role === "page")?.path;
    for (const name of ["AGENTS.md", "CLAUDE.md"]) {
      const path = join(project.root, name);
      if (existsSync(path) && !readFileSync(path, "utf8").includes(AGENT_SECTION_MARKER)) {
        await appendFile(
          path,
          agentSection({ server, ...(route ? { route } : {}), ...(page ? { page } : {}) }),
        );
        ui.success(`Added a WearKit section to ${name}`);
      }
    }
    // Projects that already use Claude Code get the WearKit skill.
    const skillTarget = join(project.root, ".claude", "skills", "wearkit", "SKILL.md");
    const skillSource = bundledSkillPath();
    if (existsSync(join(project.root, ".claude")) && !existsSync(skillTarget) && skillSource) {
      await mkdir(dirname(skillTarget), { recursive: true });
      await writeFile(skillTarget, readFileSync(skillSource, "utf8"));
      created.push(".claude/skills/wearkit/SKILL.md");
      ui.success("Added the WearKit skill to .claude/skills/wearkit/");
    }
  }

  const nextSteps = buildNextSteps(project, mock, redirectUri);
  ui.note("Next steps", nextSteps.map((step, index) => `${index + 1}. ${step}`).join("\n"));
  ui.outro("WearKit is set up. Run `npx wearkit doctor` any time to check the configuration.");

  return {
    project: {
      framework: project.framework,
      typescript: project.typescript,
      packageManager: project.packageManager,
    },
    created,
    skipped,
    envFile: project.envFile,
    envKeysAdded,
    gitignoreAdded,
    installed,
    mock,
    nextSteps,
  };
}

interface PlannedFile {
  path: string;
  role: "server" | "route" | "page" | "example";
  content: string;
}

function plannedFiles(project: ProjectInfo): PlannedFile[] {
  const ts = project.typescript;
  const src = project.sourceDir;
  const at = (...parts: string[]) => posix.join(...(src ? [src, ...parts] : parts));

  if (project.framework === "next-app" || project.framework === "next-pages") {
    const ext = ts ? "ts" : "js";
    const server = at("lib", `wearkit.${ext}`);
    const route = at("app", "api", "wearkit", "[...wearkit]", `route.${ext}`);
    const page = at("app", "wearkit", `page.${ts ? "tsx" : "jsx"}`);
    const importFrom = (file: string) =>
      project.alias ? `${project.alias}lib/wearkit` : relativeImport(file, server, false);
    return [
      { path: server, role: "server", content: serverModule({ typescript: ts, libImport: "" }) },
      {
        path: route,
        role: "route",
        content: nextRoute({ typescript: ts, libImport: importFrom(route) }),
      },
      {
        path: page,
        role: "page",
        content: nextPage({ typescript: ts, libImport: importFrom(page) }),
      },
    ];
  }

  const moduleJs = isEsmPackage(project.root);
  const ext = ts ? "ts" : moduleJs ? "js" : "mjs";
  const server = at(`wearkit.${ext}`);
  const importFrom = (file: string) => relativeImport(file, server, true);
  if (project.framework === "express") {
    const routes = at(`wearkit-routes.${ext}`);
    return [
      { path: server, role: "server", content: serverModule({ typescript: ts, libImport: "" }) },
      {
        path: routes,
        role: "route",
        content: expressRoutes({ typescript: ts, libImport: importFrom(routes) }),
      },
    ];
  }
  const example = at(`wearkit-example.${ext}`);
  return [
    { path: server, role: "server", content: serverModule({ typescript: ts, libImport: "" }) },
    {
      path: example,
      role: "example",
      content: nodeExample({ typescript: ts, libImport: importFrom(example) }),
    },
  ];
}

/** An import specifier from one project file to another, POSIX style. */
function relativeImport(from: string, to: string, keepExtension: boolean): string {
  let specifier = relative(dirname(from), to).split(sep).join("/");
  if (!specifier.startsWith(".")) specifier = `./${specifier}`;
  if (!keepExtension) return specifier.replace(/\.(ts|js)$/, "");
  // TypeScript with NodeNext resolution imports .ts files through a .js specifier.
  return specifier.replace(/\.ts$/, ".js");
}

function isEsmPackage(root: string): boolean {
  try {
    return (
      (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { type?: string }).type ===
      "module"
    );
  } catch {
    return false;
  }
}

function install(project: ProjectInfo, ui: Ui): boolean {
  const spec = process.env.WEARKIT_INSTALL_SPEC ?? "wearkit";
  const [command, args] = installCommand(project.packageManager, spec);
  ui.step(`Installing ${spec} with ${command}...`);
  const result = spawnSync(command, args, {
    cwd: project.root,
    stdio: ui.interactive ? "inherit" : "pipe",
    shell: process.platform === "win32",
  });
  if (result.status === 0) {
    ui.success(`Installed ${spec}`);
    return true;
  }
  ui.warn(`Couldn't install ${spec} automatically. Run \`${command} ${args.join(" ")}\` yourself.`);
  return false;
}

function buildNextSteps(project: ProjectInfo, mock: boolean, redirectUri: string): string[] {
  const steps: string[] = [];
  const isNext = project.framework.startsWith("next");
  const devCommand =
    project.packageManager === "npm" ? "npm run dev" : `${project.packageManager} dev`;
  if (isNext) {
    steps.push(`Start your app (\`${devCommand}\`) and open http://localhost:3000/wearkit`);
  } else if (project.framework === "express") {
    steps.push(
      'Mount the routes: `app.all("/api/wearkit/*", wearkitRoutes)` (from the generated wearkit-routes file)',
    );
  } else {
    steps.push(
      "Connect an account from the terminal: `npx wearkit connect`, then `npx wearkit summary`",
    );
  }
  if (mock) {
    steps.push(
      `For real data, create Google OAuth credentials (${SETUP_GUIDE}), add them to ${project.envFile}, and set WEARKIT_MOCK=false`,
    );
  }
  steps.push(`Register ${redirectUri} as an Authorized redirect URI of your OAuth client`);
  steps.push(
    "Replace the placeholder getUserId() in the generated server module with your auth before deploying",
  );
  steps.push("Run `npx wearkit doctor` to verify the configuration");
  return steps;
}

/** The skill file shipped in the package: next to dist/ when built, next to src/ in development. */
function bundledSkillPath(): string | null {
  for (const candidate of ["../skills/wearkit/SKILL.md", "../../skills/wearkit/SKILL.md"]) {
    const path = fileURLToPath(new URL(candidate, import.meta.url));
    if (existsSync(path)) return path;
  }
  return null;
}

/** An error caused by how the CLI was invoked or where it was run. */
export class UsageError extends Error {}
