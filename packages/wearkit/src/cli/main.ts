import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { generateEncryptionKey } from "../crypto.js";
import { isWearKitError } from "../errors.js";
import { ALL_METRICS, isMetricName, type MetricName } from "../metrics.js";
import { VERSION } from "../version.js";
import { runDoctor, type Check } from "./doctor.js";
import { runInit, UsageError } from "./init.js";
import { runConnect, runDisconnect, runStatus, runSummary } from "./local.js";
import { CancelledError, createUi } from "./ui.js";

const HELP = `WearKit ${VERSION}: wearable health data for your app.

Usage: npx wearkit <command> [options]

Commands
  init          Add WearKit to the current project: install, configure, and generate code
  doctor        Check the project's WearKit configuration
  connect       Connect a Google account from the terminal (stored in .wearkit/)
  status        Show the terminal user's connection
  summary       Print a daily summary as JSON
  disconnect    Revoke access and delete the terminal user's stored tokens
  keygen        Print a new WEARKIT_ENCRYPTION_KEY

Options for init
  -y, --yes             Accept defaults; never prompt (implied when not in a terminal)
      --metrics <list>  Comma-separated metrics to request (default: all)
                        ${ALL_METRICS.join(", ")}
      --mock            Start with synthetic data (default when no credentials are set)
      --no-mock         Use real Google data
      --no-install      Don't install the wearkit package
      --no-agents       Don't add a WearKit section to AGENTS.md or CLAUDE.md
      --force           Overwrite generated files that already exist
      --json            Print the result as JSON

Options for doctor
      --json            Print checks as JSON

Options for connect, status, summary, disconnect
      --user <id>       User ID to store the connection under (default: local-user)
      --mock            Use synthetic data
      --port <port>     Loopback port for connect (default: 8787)
      --no-open         Don't open a browser for connect
      --date <date>     Day for summary, YYYY-MM-DD (default: today)
      --start <date>    First day of a summary range
      --end <date>      Last day of a summary range

Global options
      --cwd <path>      Run as if started in this folder
  -h, --help            Show this help
  -v, --version         Show the version

Docs: https://github.com/aaryanved/Open-WearKit#readme`;

/** Runs the CLI and returns the process exit code. */
export async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      allowNegative: true,
      strict: true,
      options: {
        yes: { type: "boolean", short: "y" },
        metrics: { type: "string" },
        mock: { type: "boolean" },
        install: { type: "boolean", default: true },
        agents: { type: "boolean", default: true },
        force: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        user: { type: "string", default: "local-user" },
        port: { type: "string", default: "8787" },
        open: { type: "boolean", default: true },
        date: { type: "string" },
        start: { type: "string" },
        end: { type: "string" },
        cwd: { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\nRun \`npx wearkit --help\` for usage.\n`);
    return 2;
  }

  const { values, positionals } = parsed;
  const command = positionals[0];
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (values.help || !command || command === "help") {
    process.stdout.write(`${HELP}\n`);
    return command || values.help ? 0 : 2;
  }

  const cwd = resolve(values.cwd ?? process.cwd());
  const interactive =
    process.stdin.isTTY && process.stdout.isTTY && !values.yes && !values.json && !process.env.CI;
  const ui = createUi({ interactive, quiet: values.json });
  const local = {
    cwd,
    userId: values.user,
    ...(values.mock === undefined ? {} : { mock: values.mock }),
  };

  try {
    switch (command) {
      case "init": {
        const result = await runInit(
          {
            cwd,
            ...(values.metrics ? { metrics: parseMetrics(values.metrics) } : {}),
            ...(values.mock === undefined ? {} : { mock: values.mock }),
            install: values.install,
            force: values.force,
            agentDocs: values.agents,
          },
          ui,
        );
        if (values.json) printJson(result);
        return 0;
      }
      case "doctor": {
        const checks = runDoctor(cwd);
        const failed = checks.some((check) => check.status === "fail");
        if (values.json) printJson({ ok: !failed, checks });
        else printChecks(checks);
        return failed ? 1 : 0;
      }
      case "connect": {
        const port = Number(values.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535)
          throw new UsageError("--port must be a port number.");
        await runConnect({ ...local, port, open: values.open }, ui);
        return 0;
      }
      case "status":
        printJson(await runStatus(local));
        return 0;
      case "summary":
        printJson(
          await runSummary({
            ...local,
            ...(values.date ? { date: values.date } : {}),
            ...(values.start ? { start: values.start } : {}),
            ...(values.end ? { end: values.end } : {}),
          }),
        );
        return 0;
      case "disconnect":
        printJson(await runDisconnect(local));
        return 0;
      case "keygen":
        process.stdout.write(`${generateEncryptionKey()}\n`);
        return 0;
      default:
        throw new UsageError(`Unknown command "${command}". Run \`npx wearkit --help\` for usage.`);
    }
  } catch (error) {
    if (error instanceof CancelledError) return 130;
    if (values.json) {
      const payload = isWearKitError(error)
        ? error.toJSON()
        : {
            name: "Error",
            code: error instanceof UsageError ? "USAGE" : "INTERNAL",
            message: (error as Error).message,
          };
      process.stderr.write(`${JSON.stringify({ error: payload })}\n`);
    } else if (isWearKitError(error)) {
      ui.error(`${error.code}: ${error.message}`);
      if (error.details.signupUrl)
        ui.info(`Link a Google Health account: ${error.details.signupUrl}`);
    } else {
      ui.error((error as Error).message);
    }
    return error instanceof UsageError ? 2 : 1;
  }
}

function parseMetrics(value: string): MetricName[] {
  const metrics = value
    .split(",")
    .map((metric) => metric.trim())
    .filter(Boolean);
  const unknown = metrics.filter((metric) => !isMetricName(metric));
  if (unknown.length > 0 || metrics.length === 0) {
    throw new UsageError(
      `Unknown metrics: ${unknown.join(", ") || "(none given)"}. Choose from: ${ALL_METRICS.join(", ")}.`,
    );
  }
  return metrics as MetricName[];
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

const SYMBOLS: Record<Check["status"], string> = { pass: "✓", warn: "!", fail: "✗", info: "·" };

function printChecks(checks: Check[]): void {
  process.stdout.write("WearKit doctor\n\n");
  for (const check of checks) {
    process.stdout.write(`${SYMBOLS[check.status]} ${check.message}\n`);
    if (check.fix && check.status !== "pass" && check.status !== "info")
      process.stdout.write(`    ${check.fix}\n`);
  }
  const failures = checks.filter((check) => check.status === "fail").length;
  const warnings = checks.filter((check) => check.status === "warn").length;
  process.stdout.write(
    `\n${failures === 0 ? "No problems found" : `${failures} problem${failures === 1 ? "" : "s"}`}${warnings ? `, ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}.\n`,
  );
}
