import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { WearKitError } from "./errors.js";

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FORMAT_PREFIX = "wk1";

/** What a sealed value is used for. Each purpose gets its own derived key. */
export type SealPurpose = "tokens" | "oauth-state";

/**
 * Generates a new random encryption key for `WEARKIT_ENCRYPTION_KEY`: 32 random bytes, encoded as
 * base64url.
 */
export function generateEncryptionKey(): string {
  return randomBytes(KEY_BYTES).toString("base64url");
}

/**
 * Parses an encryption key. Accepts 32 bytes encoded as base64, base64url, or 64 hex characters.
 *
 * @throws {WearKitError} `CONFIG_INVALID` if the key is missing or not exactly 32 bytes.
 */
export function parseEncryptionKey(key: string | undefined): Buffer {
  const trimmed = key?.trim() ?? "";
  if (trimmed === "") {
    throw new WearKitError(
      "CONFIG_INVALID",
      "No encryption key was provided. Set WEARKIT_ENCRYPTION_KEY to the output of `npx wearkit keygen`.",
    );
  }
  let bytes: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    bytes = Buffer.from(trimmed, "hex");
  } else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) {
    bytes = Buffer.from(
      trimmed.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
      "base64url",
    );
  } else {
    throw new WearKitError(
      "CONFIG_INVALID",
      "The encryption key must be 32 bytes encoded as base64, base64url, or hex. Generate one with `npx wearkit keygen`.",
    );
  }
  if (bytes.length !== KEY_BYTES) {
    throw new WearKitError(
      "CONFIG_INVALID",
      `The encryption key must decode to exactly ${KEY_BYTES} bytes, but it decodes to ${bytes.length}. Generate one with \`npx wearkit keygen\`.`,
    );
  }
  return bytes;
}

/**
 * Authenticated encryption for WearKit's secrets (OAuth tokens and OAuth state), using AES-256-GCM
 * with a separate HKDF-derived key per purpose.
 *
 * Every sealed value is bound to a context string (for tokens, the app's user ID) through the
 * GCM associated data. A sealed value copied to a different context fails to open.
 */
export class Sealer {
  readonly #keys: Record<SealPurpose, Buffer>;

  constructor(masterKey: Buffer) {
    if (masterKey.length !== KEY_BYTES) {
      throw new WearKitError("CONFIG_INVALID", `The encryption key must be ${KEY_BYTES} bytes.`);
    }
    this.#keys = {
      tokens: derive(masterKey, "tokens"),
      "oauth-state": derive(masterKey, "oauth-state"),
    };
  }

  seal(purpose: SealPurpose, context: string, plaintext: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", this.#keys[purpose], iv);
    cipher.setAAD(aad(purpose, context));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const sealed = Buffer.concat([ciphertext, cipher.getAuthTag()]);
    return `${FORMAT_PREFIX}.${iv.toString("base64url")}.${sealed.toString("base64url")}`;
  }

  /** Returns the plaintext, or `null` if the value is malformed, tampered with, or from another context. */
  open(purpose: SealPurpose, context: string, sealedValue: string): string | null {
    const parts = sealedValue.split(".");
    if (parts.length !== 3 || parts[0] !== FORMAT_PREFIX) return null;
    const iv = Buffer.from(parts[1] ?? "", "base64url");
    const sealed = Buffer.from(parts[2] ?? "", "base64url");
    if (iv.length !== IV_BYTES || sealed.length < TAG_BYTES) return null;
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.#keys[purpose], iv);
      decipher.setAAD(aad(purpose, context));
      decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
      return Buffer.concat([
        decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      return null;
    }
  }
}

function derive(masterKey: Buffer, purpose: SealPurpose): Buffer {
  return Buffer.from(
    hkdfSync("sha256", masterKey, Buffer.alloc(0), `wearkit:${purpose}:v1`, KEY_BYTES),
  );
}

function aad(purpose: SealPurpose, context: string): Buffer {
  return Buffer.from(`wearkit:${purpose}:${context}`, "utf8");
}

/** Random URL-safe string with the given number of random bytes. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** The PKCE S256 code challenge for a code verifier (RFC 7636). */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a, "utf8").digest();
  const right = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(left, right) && a.length === b.length;
}
