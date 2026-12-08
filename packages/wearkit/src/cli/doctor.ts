import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { parseEncryptionKey } from "../crypto.js";
import { isMetricName } from "../metrics.js";
import { isGitIgnored, loadEnv } from "./env.js";
import { detectProject, frameworkLabel } from "./project.js";

export type CheckStatus = "pass" | "warn" | "fail" | "info";

export interface Check {
  id: string;
  status: CheckStatus;
  message: string;
  /** How to fix a warning or failure. */
  fix?: string;
}

const SETUP_GUIDE = "https://developers.google.com/health/setup";

/** Inspects a project's WearKit setup. Never prints secret values. */
export function runDoctor(cwd: string): Check[] {
  const checks: Check[] = [];
  const add = (check: Check) => checks.push(check);

  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  add(
    major > 22 || (major === 22 && minor >= 12)
      ? { id: "node", status: "pass", message: `Node.js ${process.versions.node}` }
      : {
          id: "node",
          status: "fail",
          message: `Node.js ${process.versions.node} is too old.`,
          fix: "Use Node.js 22.12 or later.",
        },
  );

  const project = detectProject(cwd);
  if (!project) {
    add({
      id: "project",
      status: "fail",
      message: `No package.json in ${cwd}.`,
      fix: "Run this from your project's root folder.",
    });
    return checks;
  }
  add({
    id: "project",
    status: "info",
    message: `${frameworkLabel(project)} project, ${project.typescript ? "TypeScript" : "JavaScript"}`,
  });
  add(
    project.hasWearKit
      ? { id: "dependency", status: "pass", message: "wearkit is a dependency" }
      : {
          id: "dependency",
          status: "fail",
          message: "wearkit is not in package.json.",
          fix: "Run `npx wearkit init`, or install it with your package manager.",
        },
  );

  const env = loadEnv(project.root);
  const mock = /^(1|true|yes)$/i.test(env.WEARKIT_MOCK ?? "");
  if (mock) {
    add({
      id: "mode",
      status: "info",
      message: "Mock mode is on (WEARKIT_MOCK=true): synthetic data, no Google requests.",
    });
  }

  const clientId = env.WEARKIT_GOOGLE_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.WEARKIT_GOOGLE_CLIENT_SECRET?.trim() ?? "";
  const redirectUri = env.WEARKIT_GOOGLE_REDIRECT_URI?.trim() ?? "";
  const missingStatus: CheckStatus = mock ? "warn" : "fail";

  if (!clientId) {
    add({
      id: "client-id",
      status: missingStatus,
      message: "WEARKIT_GOOGLE_CLIENT_ID is not set.",
      fix: `Create an OAuth client ID (Web application): ${SETUP_GUIDE}`,
    });
  } else if (!clientId.endsWith(".apps.googleusercontent.com")) {
    add({
      id: "client-id",
      status: "fail",
      message: "WEARKIT_GOOGLE_CLIENT_ID doesn't look like a Google OAuth client ID.",
      fix: "It should end with .apps.googleusercontent.com.",
    });
  } else {
    add({ id: "client-id", status: "pass", message: "WEARKIT_GOOGLE_CLIENT_ID is set" });
  }

  add(
    clientSecret
      ? { id: "client-secret", status: "pass", message: "WEARKIT_GOOGLE_CLIENT_SECRET is set" }
      : {
          id: "client-secret",
          status: missingStatus,
          message: "WEARKIT_GOOGLE_CLIENT_SECRET is not set.",
          fix: "Copy the client secret from the OAuth client in Google Cloud.",
        },
  );

  const exposed = Object.entries(env).filter(
    ([key, value]) =>
      /^(NEXT_PUBLIC_|VITE_|PUBLIC_|EXPO_PUBLIC_|REACT_APP_)/.test(key) &&
      value !== undefined &&
      value !== "" &&
      (key.includes("WEARKIT") || value === clientSecret || value === env.WEARKIT_ENCRYPTION_KEY),
  );
  if (exposed.length > 0) {
    add({
      id: "public-env",
      status: "fail",
      message: `${exposed.map(([key]) => key).join(", ")} would expose a WearKit secret to the browser.`,
      fix: "Remove these variables. WearKit secrets must only be read on the server.",
    });
  }

  if (!redirectUri) {
    add({
      id: "redirect-uri",
      status: missingStatus,
      message: "WEARKIT_GOOGLE_REDIRECT_URI is not set.",
      fix: "Set it to your callback URL, for example http://localhost:3000/api/wearkit/callback.",
    });
  } else {
    let url: URL | null = null;
    try {
      url = new URL(redirectUri);
    } catch {
      add({
        id: "redirect-uri",
        status: "fail",
        message: "WEARKIT_GOOGLE_REDIRECT_URI is not a valid URL.",
      });
    }
    if (url) {
      const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      if (url.protocol !== "https:" && !local) {
        add({
          id: "redirect-uri",
          status: "fail",
          message: "WEARKIT_GOOGLE_REDIRECT_URI must use https (only localhost may use http).",
        });
      } else if (project.framework !== "node" && url.pathname !== "/api/wearkit/callback") {
        add({
          id: "redirect-uri",
          status: "warn",
          message: `WEARKIT_GOOGLE_REDIRECT_URI points to ${url.pathname}, not /api/wearkit/callback.`,
          fix: "Use the callback route's path, unless you mounted the routes elsewhere.",
        });
      } else {
        add({
          id: "redirect-uri",
          status: "pass",
          message: `Redirect URI ${redirectUri}`,
          fix: "It must also be listed under Authorized redirect URIs in Google Cloud.",
        });
      }
    }
  }

  const key = env.WEARKIT_ENCRYPTION_KEY?.trim();
  if (!key) {
    add({
      id: "encryption-key",
      status: mock ? "info" : "fail",
      message: "WEARKIT_ENCRYPTION_KEY is not set.",
      fix: "Generate one with `npx wearkit keygen`.",
    });
  } else {
    try {
      parseEncryptionKey(key);
      add({
        id: "encryption-key",
        status: "pass",
        message: "WEARKIT_ENCRYPTION_KEY is a valid 32-byte key",
      });
    } catch (error) {
      add({
        id: "encryption-key",
        status: "fail",
        message: (error as Error).message,
        fix: "Generate one with `npx wearkit keygen`.",
      });
    }
  }

  const metrics =
    env.WEARKIT_METRICS?.split(",")
      .map((metric) => metric.trim())
      .filter(Boolean) ?? [];
  const unknownMetrics = metrics.filter((metric) => !isMetricName(metric));
  if (unknownMetrics.length > 0) {
    add({
      id: "metrics",
      status: "fail",
      message: `WEARKIT_METRICS has unknown metrics: ${unknownMetrics.join(", ")}.`,
    });
  }

  for (const [path, label] of [
    [project.envFile, project.envFile],
    ...(project.envFile === ".env" ? [] : ([[".env", ".env"]] as const)),
    [".wearkit/connections/x", ".wearkit/"],
  ] as const) {
    if (path !== ".wearkit/connections/x" && !existsSync(join(project.root, path))) continue;
    const ignored = isGitIgnored(project.root, path);
    if (ignored === false) {
      add({
        id: `gitignore:${label}`,
        status: "fail",
        message: `${label} is not ignored by git and could be committed.`,
        fix: `Add ${label} to .gitignore.`,
      });
    } else if (ignored === true) {
      add({ id: `gitignore:${label}`, status: "pass", message: `${label} is ignored by git` });
    }
  }

  if (project.framework.startsWith("next")) {
    const src = project.sourceDir ? `${project.sourceDir}/` : "";
    const routeFile = ["ts", "js"]
      .map((ext) => `${src}app/api/wearkit/[...wearkit]/route.${ext}`)
      .find((file) => existsSync(join(project.root, file)));
    add(
      routeFile
        ? { id: "route", status: "pass", message: `Route handler ${routeFile}` }
        : {
            id: "route",
            status: "warn",
            message: "No WearKit route handler found at app/api/wearkit/[...wearkit]/route.",
            fix: "Run `npx wearkit init` to generate it, or mount createRouteHandlers yourself.",
          },
    );
  }

  const sourceFiles = listSourceFiles(project.root);
  const placeholder = sourceFiles.find((file) =>
    readFileSync(file, "utf8").includes('return "local-user";'),
  );
  if (placeholder) {
    add({
      id: "user-id",
      status: "warn",
      message: `${relative(project.root, placeholder)} still uses the placeholder getUserId() (every visitor is the same user).`,
      fix: "Return the signed-in user's ID from your auth library before deploying.",
    });
  }

  const clientImports = sourceFiles.filter((file) => {
    const text = readFileSync(file, "utf8");
    return (
      /^\s*["']use client["']/m.test(text) &&
      /from\s+["'](wearkit|[^"']*lib\/wearkit)["']/.test(text)
    );
  });
  for (const file of clientImports) {
    add({
      id: "client-import",
      status: "fail",
      message: `${relative(project.root, file)} is a client component that imports WearKit.`,
      fix: "Use WearKit only in server code (server components, route handlers, server actions) and pass plain data to client components.",
    });
  }

  return checks;
}

/** Source files under the project, skipping dependencies and build output. Capped for speed. */
function listSourceFiles(root: string, limit = 5000): string[] {
  const files: string[] = [];
  const skip = new Set([
    "node_modules",
    ".git",
    ".next",
    "dist",
    "build",
    "out",
    "coverage",
    ".wearkit",
    ".turbo",
    ".vercel",
  ]);
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (files.length >= limit) return;
      if (entry.name.startsWith(".") && entry.name !== ".") {
        if (entry.isDirectory()) continue;
      }
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) walk(path);
      } else if (/\.(m?[jt]sx?|cjs)$/.test(entry.name) && statSync(path).size < 512 * 1024) {
        files.push(path);
      }
    }
  };
  walk(root);
  return files;
}
