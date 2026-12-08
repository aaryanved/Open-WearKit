import type { IncomingMessage, ServerResponse } from "node:http";
import type { RouteHandlers } from "./routes.js";

const NODE_REQUESTS = new WeakMap<Request, IncomingMessage>();

/**
 * The original Node.js request behind a `Request` created by {@link toNodeHandler}, so `getUserId`
 * can read what your middleware attached, such as Express's `req.user` or `req.session`:
 *
 * ```ts
 * getUserId: (request) => (getNodeRequest(request) as express.Request | undefined)?.user?.id ?? null
 * ```
 *
 * Returns `undefined` for requests that didn't come through `toNodeHandler`.
 */
export function getNodeRequest(request: Request): IncomingMessage | undefined {
  return NODE_REQUESTS.get(request);
}

export interface NodeHandlerOptions {
  /**
   * Trust `X-Forwarded-Proto` and `X-Forwarded-Host` when building the request URL. Enable only
   * behind a reverse proxy that sets them, such as most hosting platforms.
   */
  trustProxy?: boolean;
}

/**
 * Adapts WearKit's Fetch API route handlers to Node's `(req, res)` signature, for Express, Fastify
 * (`reply.raw`), and `node:http`:
 *
 * ```ts
 * app.use("/api/wearkit", toNodeHandler(createRouteHandlers(getWearKit, { getUserId })));
 * ```
 *
 * Express's `req.originalUrl` is used when present, so the handler works under `app.use` mounts.
 */
export function toNodeHandler(
  handlers: RouteHandlers,
  options: NodeHandlerOptions = {},
): (
  request: IncomingMessage & { originalUrl?: string },
  response: ServerResponse,
) => Promise<void> {
  return async (request, response) => {
    const method = (request.method ?? "GET").toUpperCase();
    const handler =
      method === "GET" || method === "HEAD"
        ? handlers.GET
        : method === "POST"
          ? handlers.POST
          : null;
    if (!handler) {
      response.writeHead(405, { allow: "GET, POST" }).end();
      return;
    }

    const encrypted = "encrypted" in request.socket && Boolean(request.socket.encrypted);
    const forwardedProto = options.trustProxy
      ? firstHeader(request.headers["x-forwarded-proto"])
      : undefined;
    const forwardedHost = options.trustProxy
      ? firstHeader(request.headers["x-forwarded-host"])
      : undefined;
    const protocol = forwardedProto ?? (encrypted ? "https" : "http");
    const host = forwardedHost ?? request.headers.host ?? "localhost";
    const url = new URL(request.originalUrl ?? request.url ?? "/", `${protocol}://${host}`);

    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) {
      if (Array.isArray(value)) for (const item of value) headers.append(key, item);
      else if (value !== undefined) headers.set(key, value);
    }

    const init: RequestInit = { method, headers };
    if (method === "POST") {
      const body = await readBody(request);
      if (body === null) {
        response.writeHead(413).end();
        return;
      }
      init.body = body;
    }
    const fetchRequest = new Request(url, init);
    NODE_REQUESTS.set(fetchRequest, request);
    const result = await handler(fetchRequest);

    const outgoing: Record<string, string | string[]> = {};
    result.headers.forEach((value, key) => {
      if (key !== "set-cookie") outgoing[key] = value;
    });
    const cookies = result.headers.getSetCookie();
    if (cookies.length > 0) outgoing["set-cookie"] = cookies;
    response.writeHead(result.status, outgoing);
    response.end(method === "HEAD" ? undefined : Buffer.from(await result.arrayBuffer()));
  };
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return first?.split(",")[0]?.trim() || undefined;
}

/** Reads the body, or returns `null` if it exceeds 1 MiB (webhook batches are far smaller). */
async function readBody(request: IncomingMessage): Promise<Uint8Array | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    size += buffer.length;
    if (size > 1024 * 1024) {
      request.resume();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}
