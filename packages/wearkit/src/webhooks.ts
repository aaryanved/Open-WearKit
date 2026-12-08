/**
 * Receiving Google Health API webhook notifications.
 *
 * Google sends a POST to your endpoint when a user's data changes. A notification says *that* data
 * changed for a data type and time range, never the data itself: fetch it afterwards with the SDK.
 * Delivery is best effort: notifications can be delayed, duplicated, or dropped, so process them
 * idempotently and don't rely on them for completeness.
 *
 * Every request is authenticated twice, and WearKit checks both:
 * 1. the `Authorization` header must equal the secret you registered for the subscriber;
 * 2. the `GOOGLE-HEALTH-API-SIGNATURE` header must be a valid ECDSA P-256 signature of the raw body,
 *    made with one of Google's published keys.
 */
import { createPublicKey, verify, type JsonWebKey } from "node:crypto";
import { safeEqual } from "./crypto.js";
import { WearKitError } from "./errors.js";

export const GOOGLE_WEBHOOK_KEYSET_URL =
  "https://www.gstatic.com/googlehealthapi/webhooks/webhooks_public_keyset.json";
export const SIGNATURE_HEADER = "google-health-api-signature";

/** One change notification. */
export interface WebhookNotification {
  /** The user's Google Health user ID; match it to `Connection.healthUserId`. */
  healthUserId: string;
  /** The data type that changed, in kebab case, such as `steps` or `sleep`. */
  dataType: string;
  /** `UPSERT` for added or modified data, `DELETE` for data the user deleted. */
  operation: string;
  /** Time ranges affected. Fetch data for these ranges to catch up. */
  intervals: WebhookInterval[];
  /** Identifier of a deleted record, when Google provides one. */
  recordId?: string;
  /** The subscription that produced the notification. */
  subscriptionName?: string;
}

export interface WebhookInterval {
  /** RFC 3339 start, absent for whole-day data. */
  start?: string;
  /** RFC 3339 end, absent for whole-day data. */
  end?: string;
  /** Local start in ISO 8601 form without an offset, such as `2026-12-07T00:00:00`. */
  civilStart?: string;
  /** Local end in ISO 8601 form without an offset. */
  civilEnd?: string;
}

/** A Tink public keyset in JSON form, as published by Google. */
export interface TinkKeyset {
  primaryKeyId?: number;
  key: Array<{
    keyData: { typeUrl: string; value: string; keyMaterialType?: string };
    status: string;
    keyId: number;
    outputPrefixType: string;
  }>;
}

export interface WebhookHandlerOptions {
  /**
   * The secret registered as the subscriber's `endpointAuthorization.secret`. Google sends it as the
   * whole `Authorization` header, so register it as `Bearer <secret>`. Pass the bare secret or the
   * full header value. Pass several values while rotating secrets.
   */
  secret: string | readonly string[];
  /**
   * Called with each verified batch (1 to 99 notifications). Keep it fast: Google expects a quick
   * response, so enqueue work rather than fetching data here. If it throws, the handler responds
   * 500 and Google retries the batch later.
   */
  onNotifications: (notifications: WebhookNotification[]) => void | Promise<void>;
  /** Verify Google's signature. Default `true`. Disable only in tests. */
  verifySignature?: boolean;
  /** Supplies the public keyset, for tests or a custom cache. Defaults to fetching Google's keyset. */
  getKeyset?: () => Promise<TinkKeyset>;
  /** Custom fetch for downloading the keyset. */
  fetch?: typeof fetch;
}

/**
 * Creates a request handler for a webhook endpoint, built on the standard `Request` and `Response`
 * types so it works in Next.js route handlers and any other Fetch API server.
 *
 * It answers Google's endpoint verification, rejects unauthenticated or unsigned requests, and
 * acknowledges verified notifications with `204 No Content`.
 */
export function createWebhookHandler(
  options: WebhookHandlerOptions,
): (request: Request) => Promise<Response> {
  const secrets = (typeof options.secret === "string" ? [options.secret] : [...options.secret])
    .map((secret) => secret.trim())
    .filter(Boolean)
    .map((secret) => (/^(Bearer|Basic) /i.test(secret) ? secret : `Bearer ${secret}`));
  if (secrets.length === 0) {
    throw new WearKitError(
      "CONFIG_INVALID",
      "A webhook secret is required. Set WEARKIT_WEBHOOK_SECRET.",
    );
  }
  const verifySignature = options.verifySignature ?? true;
  const keysets =
    options.getKeyset ?? createKeysetCache(options.fetch ?? globalThis.fetch.bind(globalThis));

  return async (request) => {
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { allow: "POST" } });

    const authorization = request.headers.get("authorization") ?? "";
    if (!secrets.some((secret) => safeEqual(authorization, secret))) {
      // Google's verification handshake requires 401/403 when credentials are wrong or missing.
      return new Response(null, { status: 401 });
    }

    const body = new Uint8Array(await request.arrayBuffer());
    if (verifySignature) {
      const signature = request.headers.get(SIGNATURE_HEADER);
      const valid =
        signature !== null && verifyWebhookSignature(body, signature, await keysets(signature));
      if (!valid) return new Response(null, { status: 401 });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return new Response(null, { status: 400 });
    }

    if (isVerificationRequest(payload)) return new Response(null, { status: 200 });

    const notifications = parseWebhookNotifications(payload);
    if (notifications.length === 0) return new Response(null, { status: 400 });

    try {
      await options.onNotifications(notifications);
    } catch {
      return new Response(null, { status: 500 });
    }
    return new Response(null, { status: 204 });
  };
}

/** Parses a notification batch. Malformed entries are skipped. */
export function parseWebhookNotifications(payload: unknown): WebhookNotification[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((entry: unknown) => {
    const data = (entry as { data?: Record<string, unknown> } | null)?.data;
    if (!data || typeof data.healthUserId !== "string" || typeof data.dataType !== "string")
      return [];
    const intervals = Array.isArray(data.intervals) ? (data.intervals as unknown[]) : [];
    const notification: WebhookNotification = {
      healthUserId: data.healthUserId,
      dataType: data.dataType,
      operation: typeof data.operation === "string" ? data.operation : "UPSERT",
      intervals: intervals.map(parseInterval),
    };
    if (typeof data.recordId === "string") notification.recordId = data.recordId;
    if (typeof data.clientProvidedSubscriptionName === "string") {
      notification.subscriptionName = data.clientProvidedSubscriptionName;
    }
    return [notification];
  });
}

function parseInterval(value: unknown): WebhookInterval {
  const interval = (value ?? {}) as {
    physicalTimeInterval?: { startTime?: string; endTime?: string };
    civilIso8601TimeInterval?: { startTime?: string; endTime?: string };
  };
  const result: WebhookInterval = {};
  if (interval.physicalTimeInterval?.startTime)
    result.start = interval.physicalTimeInterval.startTime;
  if (interval.physicalTimeInterval?.endTime) result.end = interval.physicalTimeInterval.endTime;
  if (interval.civilIso8601TimeInterval?.startTime)
    result.civilStart = interval.civilIso8601TimeInterval.startTime;
  if (interval.civilIso8601TimeInterval?.endTime)
    result.civilEnd = interval.civilIso8601TimeInterval.endTime;
  return result;
}

function isVerificationRequest(payload: unknown): boolean {
  return (
    typeof payload === "object" &&
    payload !== null &&
    !Array.isArray(payload) &&
    (payload as { type?: unknown }).type === "verification"
  );
}

/**
 * Verifies a `GOOGLE-HEALTH-API-SIGNATURE` header against the raw request body.
 *
 * The header is a base64 Tink signature: a 5-byte prefix (version byte `0x01` and the big-endian key
 * ID) followed by a DER-encoded ECDSA P-256 / SHA-256 signature of the body.
 */
export function verifyWebhookSignature(
  body: Uint8Array | string,
  signatureHeader: string,
  keyset: TinkKeyset,
): boolean {
  let signature: Buffer;
  try {
    signature = Buffer.from(signatureHeader.trim(), "base64");
  } catch {
    return false;
  }
  if (signature.length < 6 || signature[0] !== 0x01) return false;
  const keyId = signature.readUInt32BE(1);
  const entry = keyset.key.find(
    (key) => key.keyId === keyId && key.status === "ENABLED" && key.outputPrefixType === "TINK",
  );
  if (!entry || !entry.keyData.typeUrl.endsWith("google.crypto.tink.EcdsaPublicKey")) return false;

  const jwk = ecdsaP256Jwk(Buffer.from(entry.keyData.value, "base64"));
  if (!jwk) return false;
  try {
    return verify(
      "sha256",
      typeof body === "string" ? Buffer.from(body, "utf8") : body,
      { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "der" },
      signature.subarray(5),
    );
  } catch {
    return false;
  }
}

/**
 * Decodes a serialized Tink `EcdsaPublicKey` protobuf into a JWK, accepting only NIST P-256 with
 * SHA-256 and DER signatures.
 */
function ecdsaP256Jwk(serialized: Buffer): JsonWebKey | null {
  const fields = readProtobuf(serialized);
  const params = fields.get(2);
  const x = fields.get(3);
  const y = fields.get(4);
  if (!params || !x || !y) return null;
  const paramFields = readProtobufVarints(params);
  const SHA256 = 3;
  const NIST_P256 = 2;
  const DER = 2;
  if (
    paramFields.get(1) !== SHA256 ||
    paramFields.get(2) !== NIST_P256 ||
    paramFields.get(3) !== DER
  ) {
    return null;
  }
  const coordinate = (value: Buffer) => {
    const stripped = value.subarray(Math.max(0, value.length - 32));
    return Buffer.concat([Buffer.alloc(32 - stripped.length), stripped]).toString("base64url");
  };
  return { kty: "EC", crv: "P-256", x: coordinate(x), y: coordinate(y) };
}

/** Reads length-delimited fields (wire type 2) of a protobuf message, skipping varints. */
function readProtobuf(buffer: Buffer): Map<number, Buffer> {
  const fields = new Map<number, Buffer>();
  let offset = 0;
  while (offset < buffer.length) {
    const [tag, afterTag] = readVarint(buffer, offset);
    offset = afterTag;
    const field = tag >>> 3;
    const wireType = tag & 7;
    if (wireType === 0) {
      offset = readVarint(buffer, offset)[1];
    } else if (wireType === 2) {
      const [length, afterLength] = readVarint(buffer, offset);
      fields.set(field, buffer.subarray(afterLength, afterLength + length));
      offset = afterLength + length;
    } else {
      break;
    }
  }
  return fields;
}

/** Reads varint fields (wire type 0) of a protobuf message. */
function readProtobufVarints(buffer: Buffer): Map<number, number> {
  const fields = new Map<number, number>();
  let offset = 0;
  while (offset < buffer.length) {
    const [tag, afterTag] = readVarint(buffer, offset);
    if ((tag & 7) !== 0) break;
    const [value, afterValue] = readVarint(buffer, afterTag);
    fields.set(tag >>> 3, value);
    offset = afterValue;
  }
  return fields;
}

function readVarint(buffer: Buffer, start: number): [number, number] {
  let result = 0;
  let shift = 0;
  let offset = start;
  while (offset < buffer.length) {
    const byte = buffer[offset++] as number;
    result += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return [result, offset];
    shift += 7;
  }
  return [result, offset];
}

/**
 * Downloads Google's keyset and caches it for an hour. Keys rotate every 30 days; when a signature
 * names an unknown key, the keyset is refreshed (at most once every five minutes).
 */
function createKeysetCache(
  fetchImpl: typeof fetch,
): (signatureHeader: string) => Promise<TinkKeyset> {
  let cached: { keyset: TinkKeyset; fetchedAt: number } | null = null;
  const load = async (): Promise<TinkKeyset> => {
    const response = await fetchImpl(GOOGLE_WEBHOOK_KEYSET_URL, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new WearKitError(
        "PROVIDER_ERROR",
        `Could not download Google's webhook keyset (HTTP ${response.status}).`,
      );
    }
    const keyset = (await response.json()) as TinkKeyset;
    cached = { keyset, fetchedAt: Date.now() };
    return keyset;
  };
  return async (signatureHeader) => {
    const age = cached ? Date.now() - cached.fetchedAt : Infinity;
    if (!cached || age > 60 * 60 * 1000) return load();
    const signature = Buffer.from(signatureHeader, "base64");
    const keyId = signature.length >= 5 ? signature.readUInt32BE(1) : -1;
    const known = cached.keyset.key.some((key) => key.keyId === keyId);
    return !known && age > 5 * 60 * 1000 ? load() : cached.keyset;
  };
}
