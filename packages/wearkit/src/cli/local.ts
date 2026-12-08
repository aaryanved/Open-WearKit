import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";
import { isWearKitError } from "../errors.js";
import { FileTokenStore } from "../token-store.js";
import { createWearKitFromEnv, type WearKit } from "../wearkit.js";
import { loadEnv } from "./env.js";
import type { Ui } from "./ui.js";

export interface LocalOptions {
  cwd: string;
  userId: string;
  mock?: boolean;
}

/**
 * A WearKit client for terminal use. It reads the project's env files, stores connections in the
 * project's `.wearkit/` folder (shared with a locally running app that uses the default store), and
 * uses a loopback redirect URI for `connect`.
 */
export function localWearKit(options: LocalOptions & { redirectUri?: string }): WearKit {
  const env = loadEnv(options.cwd);
  const mock = options.mock ?? /^(1|true|yes)$/i.test(env.WEARKIT_MOCK ?? "");
  const directory = join(options.cwd, ".wearkit", mock ? "mock-connections" : "connections");
  return createWearKitFromEnv(
    { mock, tokenStore: new FileTokenStore(directory) },
    options.redirectUri ? { ...env, WEARKIT_GOOGLE_REDIRECT_URI: options.redirectUri } : env,
  );
}

export async function runConnect(
  options: LocalOptions & { port: number; open: boolean },
  ui: Ui,
): Promise<void> {
  const redirectUri = `http://localhost:${options.port}/callback`;
  const wearkit = localWearKit({ ...options, redirectUri });
  const authorization = wearkit.createAuthorization({ userId: options.userId });

  if (wearkit.isMock) {
    const callback = new URL(authorization.url);
    const connection = await wearkit.completeAuthorization({
      code: callback.searchParams.get("code") ?? "",
      state: callback.searchParams.get("state") ?? "",
      expectedState: authorization.state,
      userId: options.userId,
    });
    ui.success(
      `Connected "${options.userId}" in mock mode (synthetic data). Metrics: ${connection.metrics.join(", ")}`,
    );
    return;
  }

  ui.info(
    `This needs ${redirectUri} registered as an Authorized redirect URI of your OAuth client.`,
  );
  const result = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => {
        server.close();
        reject(
          new Error(
            "Timed out after 10 minutes waiting for Google's redirect. Run `npx wearkit connect` again.",
          ),
        );
      },
      // Matches how long the OAuth state stays valid, so slower, agent-assisted consent still fits.
      10 * 60 * 1000,
    );

    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", redirectUri);
      if (url.pathname !== "/callback") {
        response.writeHead(404).end();
        return;
      }
      const finish = (status: number, message: string, error?: Error) => {
        response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
        response.end(
          `<!doctype html><title>WearKit</title><p style="font-family:system-ui;margin:3rem">${message}</p>`,
        );
        clearTimeout(timeout);
        server.close();
        if (error) reject(error);
        else resolve();
      };
      const denied = url.searchParams.get("error");
      if (denied) {
        finish(
          400,
          "Access was not granted. You can close this tab.",
          new Error(`Google returned "${denied}".`),
        );
        return;
      }
      wearkit
        .completeAuthorization({
          code: url.searchParams.get("code") ?? "",
          state: url.searchParams.get("state") ?? "",
          expectedState: authorization.state,
          userId: options.userId,
        })
        .then((connection) => {
          ui.success(`Connected "${options.userId}". Metrics: ${connection.metrics.join(", ")}`);
          finish(200, "Connected to WearKit. You can close this tab and return to the terminal.");
        })
        .catch((error: unknown) => {
          finish(500, "Connecting failed. Check the terminal for details.", error as Error);
        });
    });
    server.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    server.listen(options.port, "127.0.0.1");
  });

  ui.step("Open this URL to grant access:");
  process.stdout.write(`\n${authorization.url}\n\n`);
  if (options.open) openBrowser(authorization.url);
  await result;
}

export async function runSummary(
  options: LocalOptions & { date?: string; start?: string; end?: string },
): Promise<unknown> {
  const user = localWearKit(options).user(options.userId);
  if (options.start || options.end) {
    return user.getDailySummaries({
      start: options.start ?? options.end ?? "",
      end: options.end ?? options.start ?? "",
    });
  }
  return user.getDailySummary(options.date);
}

export async function runDisconnect(options: LocalOptions): Promise<{ revoked: boolean }> {
  return localWearKit(options).disconnect(options.userId);
}

export async function runStatus(options: LocalOptions): Promise<unknown> {
  const wearkit = localWearKit(options);
  try {
    const connection = await wearkit.getConnection(options.userId);
    return { mock: wearkit.isMock, connected: connection !== null, connection };
  } catch (error) {
    if (isWearKitError(error))
      return { mock: wearkit.isMock, connected: false, error: error.toJSON() };
    throw error;
  }
}

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    spawn(command, args, { stdio: "ignore", detached: true })
      .on("error", () => undefined)
      .unref();
  } catch {
    // Opening a browser is a convenience; the URL is printed either way.
  }
}
