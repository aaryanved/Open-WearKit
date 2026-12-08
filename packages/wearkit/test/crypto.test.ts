import { describe, expect, it } from "vitest";
import {
  generateEncryptionKey,
  parseEncryptionKey,
  pkceChallenge,
  safeEqual,
  Sealer,
} from "../src/crypto.js";
import { isWearKitError } from "../src/errors.js";

describe("encryption keys", () => {
  it("generates 32-byte base64url keys", () => {
    const key = generateEncryptionKey();
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(parseEncryptionKey(key)).toHaveLength(32);
  });

  it("accepts hex and padded base64", () => {
    const bytes = Buffer.alloc(32, 7);
    expect(parseEncryptionKey(bytes.toString("hex"))).toEqual(bytes);
    expect(parseEncryptionKey(bytes.toString("base64"))).toEqual(bytes);
  });

  it.each([undefined, "", "too-short", "x".repeat(80), "not base64!"])("rejects %s", (key) => {
    expect(() => parseEncryptionKey(key)).toThrow(
      expect.objectContaining({ code: "CONFIG_INVALID" }) as Error,
    );
  });
});

describe("Sealer", () => {
  const sealer = new Sealer(Buffer.alloc(32, 1));

  it("round-trips a value", () => {
    const sealed = sealer.seal("tokens", "user-1", "secret value");
    expect(sealed.startsWith("wk1.")).toBe(true);
    expect(sealed).not.toContain("secret");
    expect(sealer.open("tokens", "user-1", sealed)).toBe("secret value");
  });

  it("uses a fresh IV every time", () => {
    expect(sealer.seal("tokens", "u", "same")).not.toBe(sealer.seal("tokens", "u", "same"));
  });

  it("refuses values sealed for another user", () => {
    const sealed = sealer.seal("tokens", "user-1", "secret");
    expect(sealer.open("tokens", "user-2", sealed)).toBeNull();
  });

  it("refuses values sealed for another purpose", () => {
    const sealed = sealer.seal("oauth-state", "", "state");
    expect(sealer.open("tokens", "", sealed)).toBeNull();
  });

  it("refuses values sealed with another key", () => {
    const other = new Sealer(Buffer.alloc(32, 2));
    expect(other.open("tokens", "u", sealer.seal("tokens", "u", "secret"))).toBeNull();
  });

  it("refuses tampered and malformed values", () => {
    const sealed = sealer.seal("tokens", "u", "secret");
    // Flip one byte of the ciphertext. (Editing the final base64url character could change only
    // unused padding bits.)
    const [prefix, iv, body] = sealed.split(".") as [string, string, string];
    const bytes = Buffer.from(body, "base64url");
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    expect(sealer.open("tokens", "u", `${prefix}.${iv}.${bytes.toString("base64url")}`)).toBeNull();
    expect(sealer.open("tokens", "u", "wk1.abc")).toBeNull();
    expect(sealer.open("tokens", "u", "nonsense")).toBeNull();
  });

  it("rejects keys of the wrong length", () => {
    expect(() => new Sealer(Buffer.alloc(16))).toThrow();
    try {
      new Sealer(Buffer.alloc(16));
    } catch (error) {
      expect(isWearKitError(error, "CONFIG_INVALID")).toBe(true);
    }
  });
});

describe("helpers", () => {
  it("computes the RFC 7636 S256 challenge", () => {
    // Test vector from RFC 7636, appendix B.
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("compares strings safely", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});
