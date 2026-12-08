import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  createRouteHandlers,
  createWearKit,
  getNodeRequest,
  MemoryTokenStore,
  toNodeHandler,
} from "../src/index.js";

let server: Server | undefined;

afterEach(() => {
  server?.close();
});

async function listen(): Promise<string> {
  const wearkit = createWearKit({ mock: true, tokenStore: new MemoryTokenStore() });
  const handler = toNodeHandler(createRouteHandlers(wearkit, { getUserId: () => "user-1" }));
  const instance = createServer((request, response) => {
    void handler(request, response);
  });
  server = instance;
  await new Promise<void>((resolve) => instance.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(instance.address() as AddressInfo).port}`;
}

describe("toNodeHandler", () => {
  it("runs the connect flow over a real HTTP server", async () => {
    const base = await listen();
    const start = await fetch(`${base}/api/wearkit/connect`, { redirect: "manual" });
    expect(start.status).toBe(302);
    const cookie = start.headers.getSetCookie()[0]?.split(";")[0] ?? "";
    const location = new URL(start.headers.get("location") ?? "");

    const callback = await fetch(`${base}${location.pathname}${location.search}`, {
      redirect: "manual",
      headers: { cookie },
    });
    expect(callback.headers.get("location")).toBe("/?wearkit=connected");

    const status = await fetch(`${base}/api/wearkit/status`);
    expect(await status.json()).toMatchObject({ connected: true });

    const disconnect = await fetch(`${base}/api/wearkit/disconnect`, {
      method: "POST",
      headers: { origin: base, "content-type": "application/json" },
      body: "{}",
    });
    expect(await disconnect.json()).toEqual({ revoked: true });
  });

  it("rejects unsupported methods", async () => {
    const base = await listen();
    expect((await fetch(`${base}/api/wearkit/status`, { method: "DELETE" })).status).toBe(405);
  });
});

describe("getNodeRequest", () => {
  it("exposes the Node request to getUserId", async () => {
    const wearkit = createWearKit({ mock: true, tokenStore: new MemoryTokenStore() });
    const seen: Array<string | undefined> = [];
    const handler = toNodeHandler(
      createRouteHandlers(wearkit, {
        getUserId: (request) => {
          seen.push(getNodeRequest(request)?.headers["x-user"] as string | undefined);
          return "u";
        },
      }),
    );
    const instance = createServer((request, response) => {
      void handler(request, response);
    });
    server = instance;
    await new Promise<void>((resolve) => instance.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(instance.address() as AddressInfo).port}`;
    await fetch(`${base}/api/wearkit/status`, { headers: { "x-user": "alice" } });
    expect(seen).toEqual(["alice"]);
    expect(getNodeRequest(new Request("http://x/"))).toBeUndefined();
  });
});
