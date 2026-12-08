import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  createWebhookHandler,
  parseWebhookNotifications,
  verifyWebhookSignature,
  type TinkKeyset,
} from "../src/webhooks.js";

/** Builds a Tink keyset and a signer for a fresh P-256 key, in the format Google publishes. */
function testKey(keyId = 123456789) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const coordinate = (value: string) =>
    Buffer.concat([Buffer.from([0]), Buffer.from(value, "base64url")]);
  const field = (number: number, bytes: Buffer) =>
    Buffer.concat([Buffer.from([(number << 3) | 2, bytes.length]), bytes]);
  // EcdsaParams { hash_type: SHA256 (3), curve: NIST_P256 (2), encoding: DER (2) }
  const params = Buffer.from([0x08, 0x03, 0x10, 0x02, 0x18, 0x02]);
  const serialized = Buffer.concat([
    field(2, params),
    field(3, coordinate(jwk.x ?? "")),
    field(4, coordinate(jwk.y ?? "")),
  ]);
  const keyset: TinkKeyset = {
    primaryKeyId: keyId,
    key: [
      {
        keyData: {
          typeUrl: "type.googleapis.com/google.crypto.tink.EcdsaPublicKey",
          value: serialized.toString("base64"),
          keyMaterialType: "ASYMMETRIC_PUBLIC",
        },
        status: "ENABLED",
        keyId,
        outputPrefixType: "TINK",
      },
    ],
  };
  const signBody = (body: string) => {
    const prefix = Buffer.alloc(5);
    prefix[0] = 1;
    prefix.writeUInt32BE(keyId, 1);
    return Buffer.concat([
      prefix,
      sign("sha256", Buffer.from(body), { key: privateKey, dsaEncoding: "der" }),
    ]).toString("base64");
  };
  return { keyset, signBody };
}

const notificationBody = JSON.stringify([
  {
    data: {
      version: "1",
      clientProvidedSubscriptionName: "WEBHOOK_DATA_TYPE_STEPS",
      healthUserId: "111111256096816351",
      operation: "UPSERT",
      dataType: "steps",
      intervals: [
        {
          physicalTimeInterval: {
            startTime: "2026-12-07T10:00:00Z",
            endTime: "2026-12-07T11:00:00Z",
          },
          civilIso8601TimeInterval: {
            startTime: "2026-12-07T05:00:00",
            endTime: "2026-12-07T06:00:00",
          },
        },
      ],
    },
  },
]);

describe("verifyWebhookSignature", () => {
  const { keyset, signBody } = testKey();

  it("accepts a valid signature and rejects anything else", () => {
    const signature = signBody(notificationBody);
    expect(verifyWebhookSignature(notificationBody, signature, keyset)).toBe(true);
    expect(verifyWebhookSignature(`${notificationBody} `, signature, keyset)).toBe(false);
    expect(
      verifyWebhookSignature(notificationBody, testKey().signBody(notificationBody), keyset),
    ).toBe(false);
    expect(
      verifyWebhookSignature(notificationBody, testKey(42).signBody(notificationBody), keyset),
    ).toBe(false);
    expect(verifyWebhookSignature(notificationBody, "", keyset)).toBe(false);
    expect(verifyWebhookSignature(notificationBody, "not base64 at all!!", keyset)).toBe(false);
  });

  it("ignores disabled keys", () => {
    const disabled: TinkKeyset = { key: keyset.key.map((key) => ({ ...key, status: "DISABLED" })) };
    expect(verifyWebhookSignature(notificationBody, signBody(notificationBody), disabled)).toBe(
      false,
    );
  });

  it("decodes every key in Google's published keyset", () => {
    const google = JSON.parse(
      readFileSync(new URL("./fixtures/google-webhook-keyset.json", import.meta.url), "utf8"),
    ) as TinkKeyset;
    expect(google.key.length).toBeGreaterThan(0);
    for (const key of google.key) {
      // A signature with the right prefix but wrong bytes must be rejected without throwing; this
      // exercises decoding the real key material into a usable public key.
      const prefix = Buffer.alloc(5);
      prefix[0] = 1;
      prefix.writeUInt32BE(key.keyId, 1);
      const bogus = Buffer.concat([prefix, Buffer.from("3006020101020101", "hex")]).toString(
        "base64",
      );
      expect(verifyWebhookSignature("{}", bogus, google)).toBe(false);
    }
  });
});

describe("parseWebhookNotifications", () => {
  it("normalizes notifications and skips malformed entries", () => {
    expect(parseWebhookNotifications(JSON.parse(notificationBody))).toEqual([
      {
        healthUserId: "111111256096816351",
        dataType: "steps",
        operation: "UPSERT",
        subscriptionName: "WEBHOOK_DATA_TYPE_STEPS",
        intervals: [
          {
            start: "2026-12-07T10:00:00Z",
            end: "2026-12-07T11:00:00Z",
            civilStart: "2026-12-07T05:00:00",
            civilEnd: "2026-12-07T06:00:00",
          },
        ],
      },
    ]);
    expect(parseWebhookNotifications([{ data: {} }, null, "x"])).toEqual([]);
    expect(parseWebhookNotifications({ not: "an array" })).toEqual([]);
  });
});

describe("createWebhookHandler", () => {
  const { keyset, signBody } = testKey();
  const post = (body: string, headers: Record<string, string>) =>
    new Request("https://app.example/api/wearkit/webhook", { method: "POST", body, headers });

  function handler(onNotifications = vi.fn()) {
    return {
      onNotifications,
      handle: createWebhookHandler({
        secret: "s3cret",
        onNotifications,
        getKeyset: () => Promise.resolve(keyset),
      }),
    };
  }

  it("answers Google's endpoint verification", async () => {
    const body = JSON.stringify({ type: "verification" });
    const { handle } = handler();
    expect(
      (
        await handle(
          post(body, {
            authorization: "Bearer s3cret",
            "google-health-api-signature": signBody(body),
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (await handle(post(body, { "google-health-api-signature": signBody(body) }))).status,
    ).toBe(401);
    expect(
      (
        await handle(
          post(body, {
            authorization: "Bearer wrong",
            "google-health-api-signature": signBody(body),
          }),
        )
      ).status,
    ).toBe(401);
  });

  it("acknowledges verified notifications with 204", async () => {
    const { handle, onNotifications } = handler();
    const response = await handle(
      post(notificationBody, {
        authorization: "Bearer s3cret",
        "google-health-api-signature": signBody(notificationBody),
      }),
    );
    expect(response.status).toBe(204);
    expect(onNotifications).toHaveBeenCalledWith([expect.objectContaining({ dataType: "steps" })]);
  });

  it("rejects unsigned or forged notifications without calling the callback", async () => {
    const { handle, onNotifications } = handler();
    expect((await handle(post(notificationBody, { authorization: "Bearer s3cret" }))).status).toBe(
      401,
    );
    const forged = notificationBody.replace("steps", "sleep");
    expect(
      (
        await handle(
          post(forged, {
            authorization: "Bearer s3cret",
            "google-health-api-signature": signBody(notificationBody),
          }),
        )
      ).status,
    ).toBe(401);
    expect(onNotifications).not.toHaveBeenCalled();
  });

  it("asks Google to retry when processing fails", async () => {
    const { handle } = handler(vi.fn(() => Promise.reject(new Error("queue down"))));
    const response = await handle(
      post(notificationBody, {
        authorization: "Bearer s3cret",
        "google-health-api-signature": signBody(notificationBody),
      }),
    );
    expect(response.status).toBe(500);
  });

  it("accepts any of several secrets during rotation", async () => {
    const handle = createWebhookHandler({
      secret: ["old", "Bearer new"],
      onNotifications: () => undefined,
      verifySignature: false,
    });
    const body = JSON.stringify({ type: "verification" });
    expect((await handle(post(body, { authorization: "Bearer old" }))).status).toBe(200);
    expect((await handle(post(body, { authorization: "Bearer new" }))).status).toBe(200);
  });

  it("requires a secret", () => {
    expect(() => createWebhookHandler({ secret: " ", onNotifications: () => undefined })).toThrow(
      /secret is required/,
    );
  });
});
