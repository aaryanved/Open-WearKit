import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type Framework = "next-app" | "next-pages" | "express" | "node";
export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

export interface ProjectInfo {
  root: string;
  name: string | null;
  framework: Framework;
  /** Major version of Next.js, when it's a Next.js project. */
  nextMajor: number | null;
  typescript: boolean;
  /** `src` when the project keeps code under src/, otherwise "". */
  sourceDir: string;
  /** Import prefix for the project root's source directory, such as "@/", when a path alias exists. */
  alias: string | null;
  packageManager: PackageManager;
  /** Whether `wearkit` is already a dependency. */
  hasWearKit: boolean;
  /** The env file the framework loads for local secrets. */
  envFile: ".env.local" | ".env";
  isGitRepo: boolean;
}

interface PackageJson {
  name?: string;
  type?: string;
  packageManager?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** Detects framework, language, layout, and package manager. Returns `null` without a package.json. */
export function detectProject(root: string): ProjectInfo | null {
  const packageJsonPath = join(root, "package.json");
  if (!existsSync(packageJsonPath)) return null;
  const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8")) as PackageJson;
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const has = (path: string) => existsSync(join(root, path));

  let framework: Framework = "node";
  let nextMajor: number | null = null;
  if (deps.next) {
    nextMajor = majorVersion(deps.next);
    framework =
      has("app") || has("src/app") || !(has("pages") || has("src/pages"))
        ? "next-app"
        : "next-pages";
  } else if (deps.express) {
    framework = "express";
  }

  const typescript = has("tsconfig.json");
  const sourceDir = framework.startsWith("next")
    ? has("src/app") || has("src/pages")
      ? "src"
      : ""
    : has("src")
      ? "src"
      : "";

  return {
    root,
    name: pkg.name ?? null,
    framework,
    nextMajor,
    typescript,
    sourceDir,
    alias: detectAlias(root, sourceDir),
    packageManager: detectPackageManager(root, pkg),
    hasWearKit: Boolean(deps.wearkit),
    envFile: framework.startsWith("next") ? ".env.local" : ".env",
    isGitRepo: insideGitWorkTree(root),
  };
}

function majorVersion(range: string): number | null {
  const match = /(\d+)/.exec(range);
  return match ? Number(match[1]) : null;
}

/**
 * The package manager in use: the `packageManager` field or a lockfile, in the project folder or the
 * nearest parent (workspaces keep the lockfile at the root).
 */
function detectPackageManager(root: string, pkg: PackageJson): PackageManager {
  const fromField = (value: string | undefined): PackageManager | null => {
    const name = value?.split("@")[0];
    return name === "pnpm" || name === "yarn" || name === "bun" || name === "npm" ? name : null;
  };
  const declared = fromField(pkg.packageManager);
  if (declared) return declared;
  for (let directory = root; ; directory = dirname(directory)) {
    if (existsSync(join(directory, "pnpm-lock.yaml"))) return "pnpm";
    if (existsSync(join(directory, "yarn.lock"))) return "yarn";
    if (existsSync(join(directory, "bun.lockb")) || existsSync(join(directory, "bun.lock")))
      return "bun";
    if (existsSync(join(directory, "package-lock.json"))) return "npm";
    if (directory !== root && existsSync(join(directory, "package.json"))) {
      try {
        const parent = JSON.parse(
          readFileSync(join(directory, "package.json"), "utf8"),
        ) as PackageJson;
        const parentDeclared = fromField(parent.packageManager);
        if (parentDeclared) return parentDeclared;
      } catch {
        // Ignore unreadable parent manifests.
      }
    }
    if (existsSync(join(directory, ".git")) || dirname(directory) === directory) return "npm";
  }
}

function insideGitWorkTree(root: string): boolean {
  try {
    return (
      execFileSync("git", ["rev-parse", "--is-inside-work-tree"], {
        cwd: root,
        stdio: ["ignore", "pipe", "ignore"],
      })
        .toString()
        .trim() === "true"
    );
  } catch {
    return false;
  }
}

/**
 * Finds a tsconfig/jsconfig path alias that maps to the source directory, such as `"@/*": ["./src/*"]`.
 * Returns the import prefix ("@/") or `null`.
 */
function detectAlias(root: string, sourceDir: string): string | null {
  for (const file of ["tsconfig.json", "jsconfig.json"]) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    let config: { compilerOptions?: { paths?: Record<string, string[]> } };
    try {
      config = JSON.parse(stripJsonComments(readFileSync(path, "utf8"))) as typeof config;
    } catch {
      continue;
    }
    const target = sourceDir ? `./${sourceDir}/*` : "./*";
    for (const [alias, targets] of Object.entries(config.compilerOptions?.paths ?? {})) {
      if (
        alias.endsWith("/*") &&
        targets.some((value) => value === target || value === target.slice(2))
      ) {
        return alias.slice(0, -1);
      }
    }
  }
  return null;
}

/** Removes // and /* *\/ comments and trailing commas so tsconfig files parse as JSON. */
export function stripJsonComments(text: string): string {
  let result = "";
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] ?? "";
    const next = text[index + 1] ?? "";
    if (inString) {
      result += char;
      if (char === "\\") result += text[++index] ?? "";
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
      result += char;
    } else if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index++;
      result += "\n";
    } else if (char === "/" && next === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) index++;
      index++;
    } else {
      result += char;
    }
  }
  return result.replace(/,(\s*[}\]])/g, "$1");
}

export function installCommand(manager: PackageManager, spec: string): [string, string[]] {
  switch (manager) {
    case "pnpm":
      return ["pnpm", ["add", spec]];
    case "yarn":
      return ["yarn", ["add", spec]];
    case "bun":
      return ["bun", ["add", spec]];
    default:
      return ["npm", ["install", spec]];
  }
}

export function frameworkLabel(project: ProjectInfo): string {
  switch (project.framework) {
    case "next-app":
      return `Next.js${project.nextMajor ? ` ${project.nextMajor}` : ""} (App Router)`;
    case "next-pages":
      return `Next.js${project.nextMajor ? ` ${project.nextMajor}` : ""} (Pages Router)`;
    case "express":
      return "Express";
    default:
      return "Node.js";
  }
}
