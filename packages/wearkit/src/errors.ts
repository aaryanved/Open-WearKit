/**
 * Stable machine-readable error codes. Branch on `error.code`, never on `error.message`:
 * messages may change between releases, codes will not (outside a major version).
 */
export type WearKitErrorCode =
  /** WearKit was configured incorrectly, for example with a missing client ID or a malformed key. */
  | "CONFIG_INVALID"
  /** The user has never connected an account, or has disconnected it. Send them through `connect`. */
  | "NOT_CONNECTED"
  /**
   * The stored connection can no longer be used: the user revoked access, the refresh token
   * expired (refresh tokens of apps in Google's "Testing" mode expire after 7 days), or the
   * stored token could not be decrypted. Send the user through `connect` again.
   */
  | "REAUTHORIZATION_REQUIRED"
  /**
   * The Google account has no linked Google Health profile. The user must sign in to the
   * Google Health mobile app first. `details.signupUrl` holds Google's link-up URL, if provided.
   */
  | "ACCOUNT_NOT_LINKED"
  /** The user did not grant a permission that this request needs. */
  | "INSUFFICIENT_SCOPE"
  /** The OAuth `state` was missing, expired, tampered with, or did not match the browser. */
  | "OAUTH_STATE_INVALID"
  /** The user declined consent on Google's screen, or Google returned another OAuth error. */
  | "OAUTH_DENIED"
  /** Google rate-limited the request and retries were exhausted. `details.retryAfterSeconds` may be set. */
  | "RATE_LIMITED"
  /** A request argument was invalid, such as a malformed date or a range that is too long. */
  | "INVALID_ARGUMENT"
  /** A webhook request failed authorization or signature verification. */
  | "WEBHOOK_VERIFICATION_FAILED"
  /** The Google Health API returned an error that WearKit does not map to a more specific code. */
  | "PROVIDER_ERROR"
  /** The request could not reach Google, or timed out. */
  | "NETWORK_ERROR";

export interface WearKitErrorDetails {
  /** HTTP status returned by the provider, when there was one. */
  httpStatus?: number;
  /** The provider's canonical status string, such as `PERMISSION_DENIED`. */
  providerStatus?: string;
  /** The provider's machine-readable reason, such as `ACCOUNT_NOT_LINKED`. */
  providerReason?: string;
  /** Seconds to wait before retrying, for `RATE_LIMITED`. */
  retryAfterSeconds?: number;
  /** URL where the user can link a Google Health account, for `ACCOUNT_NOT_LINKED`. */
  signupUrl?: string;
  /** OAuth scopes involved, for `INSUFFICIENT_SCOPE`. */
  scopes?: readonly string[];
}

/**
 * Marks WearKit errors so they are recognized across copies of the package. Bundlers can load
 * WearKit more than once (Next.js does for route handlers and server components), and a plain
 * `instanceof` check fails for an error created by the other copy.
 */
const BRAND = Symbol.for("wearkit.WearKitError");

/**
 * The only error type WearKit throws on purpose. Messages never contain tokens, secrets, or health
 * values, so it is safe to log them. `instanceof WearKitError` also matches errors from another copy
 * of the package.
 */
export class WearKitError extends Error {
  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this !== WearKitError) return Function.prototype[Symbol.hasInstance].call(this, value);
    return (
      typeof value === "object" &&
      value !== null &&
      (value as { [BRAND]?: unknown })[BRAND] === true
    );
  }

  override readonly name = "WearKitError";
  readonly code: WearKitErrorCode;
  readonly details: WearKitErrorDetails;

  constructor(
    code: WearKitErrorCode,
    message: string,
    options: { details?: WearKitErrorDetails; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.details = options.details ?? {};
    Object.defineProperty(this, BRAND, { value: true });
  }

  /** A JSON-safe representation, suitable for API responses and logs. */
  toJSON(): {
    name: string;
    code: WearKitErrorCode;
    message: string;
    details: WearKitErrorDetails;
  } {
    return { name: this.name, code: this.code, message: this.message, details: this.details };
  }
}

/** Type guard for WearKit errors, optionally narrowed to one or more codes. */
export function isWearKitError(
  error: unknown,
  ...codes: WearKitErrorCode[]
): error is WearKitError {
  return error instanceof WearKitError && (codes.length === 0 || codes.includes(error.code));
}
