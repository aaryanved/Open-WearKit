import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";

/**
 * Loads env files the way frameworks do: real environment variables win, then `.env.local`, then
 * `.env`. Returns the merged values without modifying `process.env`.
 */
export function loadEnv(
  root: string,
  files = [".env", ".env.local"],
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = {};
  for (const file of files) {
    const values = readEnvFile(join(root, file));
    if (values) Object.assign(merged, values);
  }
  return { ...merged, ...process.env };
}

export function readEnvFile(path: string): Record<string, string> | null {
  if (!existsSync(path)) return null;
  return parseEnv(readFileSync(path, "utf8")) as Record<string, string>;
}

export interface EnvEntry {
  key: string;
  value: string;
  comment?: string;
}

/**
 * Adds entries whose keys are missing from an env file, creating it if needed. Existing values are
 * never changed. Returns the keys that were added.
 */
export async function addMissingEnv(
  path: string,
  entries: readonly EnvEntry[],
  header: string,
): Promise<string[]> {
  const existing = readEnvFile(path) ?? {};
  const missing = entries.filter((entry) => !(entry.key in existing));
  if (missing.length === 0) return [];
  const lines = [header];
  for (const entry of missing) {
    if (entry.comment) lines.push(`# ${entry.comment}`);
    lines.push(`${entry.key}=${entry.value}`);
  }
  const block = `${lines.join("\n")}\n`;
  if (existsSync(path)) {
    const current = readFileSync(path, "utf8");
    await appendFile(path, `${current.endsWith("\n") || current === "" ? "" : "\n"}\n${block}`);
  } else {
    await writeFile(path, block, { mode: 0o600 });
  }
  return missing.map((entry) => entry.key);
}

/**
 * Whether git ignores the path. Uses `git check-ignore` inside a git repository, which applies every
 * ignore rule exactly; returns `null` when it can't tell (no git).
 */
export function isGitIgnored(root: string, relativePath: string): boolean | null {
  try {
    execFileSync("git", ["check-ignore", "-q", "--no-index", relativePath], {
      cwd: root,
      stdio: "ignore",
    });
    return true;
  } catch (error) {
    const status = (error as { status?: number }).status;
    return status === 1 ? false : null;
  }
}

/** Appends patterns to .gitignore unless git already ignores a probe path for each. */
export async function ensureGitIgnored(
  root: string,
  rules: ReadonlyArray<{ pattern: string; probe: string }>,
): Promise<string[]> {
  const toAdd = rules
    .filter((rule) => isGitIgnored(root, rule.probe) === false)
    .map((rule) => rule.pattern);
  if (toAdd.length === 0) return [];
  const path = join(root, ".gitignore");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  const block = `# WearKit: local secrets and development token storage\n${toAdd.join("\n")}\n`;
  await appendFile(
    path,
    `${current === "" || current.endsWith("\n") ? "" : "\n"}${current === "" ? "" : "\n"}${block}`,
  );
  return toAdd;
}
