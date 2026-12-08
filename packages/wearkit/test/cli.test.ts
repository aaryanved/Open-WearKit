import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli/main.js";
import { stripJsonComments } from "../src/cli/project.js";

let stdout = "";
let stderr = "";

beforeEach(() => {
  stdout = "";
  stderr = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  vi.stubEnv("CI", "true");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function project(files: Record<string, string>, git = true): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "wearkit-cli-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), content);
  }
  if (git) execFileSync("git", ["init", "-q"], { cwd: root });
  return root;
}

const nextProject = () =>
  project({
    "package.json": JSON.stringify({
      name: "my-app",
      dependencies: { next: "^16.0.0", react: "^19.0.0" },
    }),
    "tsconfig.json": `{
      // Next.js projects use comments and trailing commas here.
      "compilerOptions": { "paths": { "@/*": ["./src/*"], }, },
    }`,
    "src/app/page.tsx": "export default function Page() { return null; }",
    "pnpm-lock.yaml": "",
    "AGENTS.md": "# Agents\n",
  });

describe("wearkit init", () => {
  it("sets up a Next.js App Router project", async () => {
    const root = await nextProject();
    const code = await main(["init", "--cwd", root, "--no-install", "--json"]);
    expect(code).toBe(0);
    const result = JSON.parse(stdout) as {
      created: string[];
      mock: boolean;
      project: { framework: string; packageManager: string };
      gitignoreAdded: string[];
    };
    expect(result.project).toEqual({
      framework: "next-app",
      typescript: true,
      packageManager: "pnpm",
    });
    expect(result.created).toEqual([
      "src/lib/wearkit.ts",
      "src/app/api/wearkit/[...wearkit]/route.ts",
      "src/app/wearkit/page.tsx",
    ]);
    expect(result.mock).toBe(true);
    expect(result.gitignoreAdded).toEqual([".env.local", ".wearkit/"]);

    const route = readFileSync(join(root, "src/app/api/wearkit/[...wearkit]/route.ts"), "utf8");
    expect(route).toContain('from "@/lib/wearkit"');
    const env = parseEnv(readFileSync(join(root, ".env.local"), "utf8"));
    expect(env.WEARKIT_MOCK).toBe("true");
    expect(env.WEARKIT_GOOGLE_REDIRECT_URI).toBe("http://localhost:3000/api/wearkit/callback");
    expect(env.WEARKIT_ENCRYPTION_KEY).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const example = parseEnv(readFileSync(join(root, ".env.example"), "utf8"));
    expect(example.WEARKIT_ENCRYPTION_KEY).toBe("");
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toContain("## WearKit");
  });

  it("is idempotent and never overwrites existing files or values", async () => {
    const root = await nextProject();
    await main(["init", "--cwd", root, "--no-install", "--json"]);
    const envBefore = readFileSync(join(root, ".env.local"), "utf8");
    const agentsBefore = readFileSync(join(root, "AGENTS.md"), "utf8");
    stdout = "";
    await main(["init", "--cwd", root, "--no-install", "--json", "--no-mock"]);
    const result = JSON.parse(stdout) as {
      created: string[];
      skipped: string[];
      envKeysAdded: string[];
    };
    expect(result.created).toEqual([]);
    expect(result.skipped).toHaveLength(3);
    expect(result.envKeysAdded).toEqual([]);
    expect(readFileSync(join(root, ".env.local"), "utf8")).toBe(envBefore);
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(agentsBefore);
  });

  it("uses relative imports without a path alias, and requested metrics", async () => {
    const root = await project({
      "package.json": JSON.stringify({ dependencies: { next: "15.2.0" } }),
      "app/page.jsx": "",
    });
    await main(["init", "--cwd", root, "--no-install", "--json", "--metrics", "steps,sleep"]);
    const route = readFileSync(join(root, "app/api/wearkit/[...wearkit]/route.js"), "utf8");
    expect(route).toContain('from "../../../../lib/wearkit"');
    const page = readFileSync(join(root, "app/wearkit/page.jsx"), "utf8");
    expect(page).toContain('from "../../lib/wearkit"');
    expect(page).not.toMatch(/: (string|number)\b/);
    expect(parseEnv(readFileSync(join(root, ".env.local"), "utf8")).WEARKIT_METRICS).toBe(
      "steps,sleep",
    );
  });

  it("sets up a plain Node.js project with an example script", async () => {
    const root = await project({
      "package.json": JSON.stringify({ name: "script", type: "module" }),
    });
    await main(["init", "--cwd", root, "--no-install", "--json"]);
    const result = JSON.parse(stdout) as { created: string[] };
    expect(result.created).toEqual(["wearkit.js", "wearkit-example.js"]);
    expect(readFileSync(join(root, "wearkit-example.js"), "utf8")).toContain('from "./wearkit.js"');
    expect(parseEnv(readFileSync(join(root, ".env"), "utf8")).WEARKIT_GOOGLE_REDIRECT_URI).toBe(
      "http://localhost:8787/callback",
    );
  });

  it("sets up an Express project", async () => {
    const root = await project({
      "package.json": JSON.stringify({ dependencies: { express: "^5.0.0" } }),
      "tsconfig.json": "{}",
      "src/index.ts": "",
    });
    await main(["init", "--cwd", root, "--no-install", "--json"]);
    const result = JSON.parse(stdout) as { created: string[] };
    expect(result.created).toEqual(["src/wearkit.ts", "src/wearkit-routes.ts"]);
    expect(readFileSync(join(root, "src/wearkit-routes.ts"), "utf8")).toContain("toNodeHandler");
  });

  it("explains how to proceed outside a project", async () => {
    const root = await mkdtemp(join(tmpdir(), "wearkit-empty-"));
    expect(await main(["init", "--cwd", root, "--no-install"])).toBe(2);
    expect(stderr).toMatch(/No package.json/);
  });

  it("rejects unknown metrics and options", async () => {
    const root = await nextProject();
    expect(await main(["init", "--cwd", root, "--metrics", "steps,mood"])).toBe(2);
    expect(stderr).toMatch(/Unknown metrics: mood/);
    expect(await main(["init", "--bogus"])).toBe(2);
  });
});

describe("wearkit doctor", () => {
  it("passes a freshly initialized mock project apart from the placeholder user", async () => {
    const root = await nextProject();
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ dependencies: { next: "^16.0.0", wearkit: "^0.1.0" } }),
    );
    await main(["init", "--cwd", root, "--no-install", "--json"]);
    stdout = "";
    const code = await main(["doctor", "--cwd", root, "--json"]);
    const report = JSON.parse(stdout) as {
      ok: boolean;
      checks: Array<{ id: string; status: string }>;
    };
    expect(code).toBe(0);
    expect(report.ok).toBe(true);
    const byId = Object.fromEntries(report.checks.map((check) => [check.id, check.status]));
    expect(byId).toMatchObject({
      dependency: "pass",
      mode: "info",
      "encryption-key": "pass",
      "redirect-uri": "pass",
      route: "pass",
      "gitignore:.env.local": "pass",
      "gitignore:.wearkit/": "pass",
      "user-id": "warn",
    });
    expect(stdout).not.toContain(
      parseEnv(readFileSync(join(root, ".env.local"), "utf8")).WEARKIT_ENCRYPTION_KEY,
    );
  });

  it("finds real problems", async () => {
    const root = await project({
      "package.json": JSON.stringify({ dependencies: { next: "^16.0.0" } }),
      "app/widget.tsx": '"use client";\nimport { getWearKit } from "../lib/wearkit";\n',
      ".env.local": [
        "WEARKIT_GOOGLE_CLIENT_ID=not-a-client-id",
        "WEARKIT_GOOGLE_REDIRECT_URI=http://example.com/callback",
        "WEARKIT_ENCRYPTION_KEY=short",
        "NEXT_PUBLIC_WEARKIT_SECRET=oops",
      ].join("\n"),
    });
    const code = await main(["doctor", "--cwd", root, "--json"]);
    expect(code).toBe(1);
    const failures = (
      JSON.parse(stdout) as { checks: Array<{ id: string; status: string }> }
    ).checks
      .filter((check) => check.status === "fail")
      .map((check) => check.id);
    expect(failures).toEqual(
      expect.arrayContaining([
        "dependency",
        "client-id",
        "client-secret",
        "public-env",
        "redirect-uri",
        "encryption-key",
        "gitignore:.env.local",
        "client-import",
      ]),
    );
  });

  it("prints a readable report", async () => {
    const root = await nextProject();
    await main(["doctor", "--cwd", root]);
    expect(stdout).toMatch(/^WearKit doctor/);
    expect(stdout).toMatch(/✗ wearkit is not in package.json/);
  });
});

describe("terminal commands", () => {
  it("connects and prints summaries in mock mode", async () => {
    const root = await project({ "package.json": "{}" }, false);
    expect(await main(["connect", "--cwd", root, "--mock"])).toBe(0);
    expect(stdout).toMatch(/Connected "local-user" in mock mode/);
    expect(existsSync(join(root, ".wearkit/mock-connections"))).toBe(true);

    stdout = "";
    expect(await main(["status", "--cwd", root, "--mock"])).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ mock: true, connected: true });

    stdout = "";
    expect(await main(["summary", "--cwd", root, "--mock", "--date", "2026-11-30"])).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      date: "2026-11-30",
      steps: { status: "available" },
    });

    stdout = "";
    expect(
      await main([
        "summary",
        "--cwd",
        root,
        "--mock",
        "--start",
        "2026-11-28",
        "--end",
        "2026-11-30",
      ]),
    ).toBe(0);
    expect(JSON.parse(stdout)).toHaveLength(3);

    stdout = "";
    expect(await main(["disconnect", "--cwd", root, "--mock"])).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ revoked: true });
  });

  it("reports errors with stable codes", async () => {
    const root = await project({ "package.json": "{}" }, false);
    expect(await main(["summary", "--cwd", root, "--mock", "--json"])).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({ error: { code: "NOT_CONNECTED" } });
    expect(await main(["summary", "--cwd", root])).toBe(1);
    expect(stderr).toMatch(/CONFIG_INVALID: Missing environment variables/);
  });

  it("prints help, version, and keys", async () => {
    expect(await main(["--help"])).toBe(0);
    expect(stdout).toMatch(/Usage: npx wearkit <command>/);
    expect(await main([])).toBe(2);
    stdout = "";
    expect(await main(["keygen"])).toBe(0);
    expect(stdout.trim()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await main(["frobnicate"])).toBe(2);
  });
});

describe("stripJsonComments", () => {
  it("keeps comment-like text inside strings", () => {
    expect(JSON.parse(stripJsonComments('{ "a": "http://x/*y*/", // c\n "b": [1,], }'))).toEqual({
      a: "http://x/*y*/",
      b: [1],
    });
  });
});

describe("project detection in workspaces", () => {
  it("finds the git repository and package manager of a parent folder", async () => {
    const root = await project({
      "package.json": JSON.stringify({ private: true, packageManager: "pnpm@10.0.0" }),
      "apps/web/package.json": JSON.stringify({ dependencies: { next: "^16.0.0" } }),
      "apps/web/app/page.tsx": "",
    });
    await main(["init", "--cwd", join(root, "apps/web"), "--no-install", "--json"]);
    const result = JSON.parse(stdout) as {
      project: { packageManager: string };
      gitignoreAdded: string[];
    };
    expect(result.project.packageManager).toBe("pnpm");
    expect(result.gitignoreAdded).toEqual([".env.local", ".wearkit/"]);
  });
});

describe("agent integration", () => {
  it("installs the WearKit skill in projects that use Claude Code", async () => {
    const root = await project({
      "package.json": JSON.stringify({ dependencies: { next: "^16.0.0" } }),
      "app/page.tsx": "",
      ".claude/settings.json": "{}",
    });
    await main(["init", "--cwd", root, "--no-install", "--json"]);
    const skill = readFileSync(join(root, ".claude/skills/wearkit/SKILL.md"), "utf8");
    expect(skill).toMatch(/^---\nname: wearkit\n/);
    expect((JSON.parse(stdout) as { created: string[] }).created).toContain(
      ".claude/skills/wearkit/SKILL.md",
    );
  });

  it("leaves projects without agent files alone", async () => {
    const root = await project({
      "package.json": JSON.stringify({ dependencies: { next: "^16.0.0" } }),
      "app/page.tsx": "",
    });
    await main(["init", "--cwd", root, "--no-install", "--json", "--no-agents"]);
    expect(existsSync(join(root, ".claude"))).toBe(false);
    expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
  });
});
