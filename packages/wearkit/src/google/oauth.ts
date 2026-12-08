import { WearKitError } from "../errors.js";
import type { GoogleTokenResponse } from "./types.js";

export const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOCATION_ENDPOINT = "https://oauth2.googleapis.com/revoke";

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** Tokens as returned by a successful code exchange or refresh. */
export interface GoogleTokens {
  accessToken: string;
  /** Epoch milliseconds at which the access token expires. */
  accessTokenExpiresAt: number;
  /** Present on code exchange; Google usually omits it on refresh. */
  refreshToken?: string;
  /** Epoch milliseconds at which the refresh token expires, when Google reports it (Testing mode). */
  refreshTokenExpiresAt?: number;
  /** Scopes actually granted. Users can grant fewer scopes than were requested. */
  scopes: string[];
}

export interface AuthorizationUrlOptions {
  scopes: readonly string[];
  state: string;
  codeChallenge: string;
  /** Pre-fills the Google account chooser. */
  loginHint?: string;
}

/**
 * Builds the URL of Google's consent screen. Requests offline access (so a refresh token is
 * issued) and forces the consent prompt, which is the only way to reliably receive a refresh token
 * when a user reconnects.
 */
export function buildAuthorizationUrl(
  config: GoogleOAuthConfig,
  options: AuthorizationUrlOptions,
): string {
  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", options.scopes.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (options.loginHint) url.searchParams.set("login_hint", options.loginHint);
  return url.toString();
}

export async function exchangeAuthorizationCode(
  config: GoogleOAuthConfig,
  fetchImpl: typeof fetch,
  code: string,
  codeVerifier: string,
  now: number,
): Promise<GoogleTokens> {
  const tokens = await postToken(
    fetchImpl,
    {
      grant_type: "authorization_code",
      code,
      code_verifier: codeVerifier,
      redirect_uri: config.redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    },
    now,
  );
  if (!tokens.refreshToken) {
    throw new WearKitError(
      "PROVIDER_ERROR",
      "Google did not return a refresh token. WearKit requests offline access with a consent prompt, so this is unexpected; try connecting again.",
    );
  }
  return tokens;
}

export function refreshAccessToken(
  config: GoogleOAuthConfig,
  fetchImpl: typeof fetch,
  refreshToken: string,
  now: number,
): Promise<GoogleTokens> {
  return postToken(
    fetchImpl,
    {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    },
    now,
  );
}

/**
 * Revokes a token at Google. Revoking a refresh token also invalidates its access tokens. Returns
 * `true` if Google confirmed revocation or reported the token as already invalid.
 */
export async function revokeToken(fetchImpl: typeof fetch, token: string): Promise<boolean> {
  let response: Response;
  try {
    response = await fetchImpl(GOOGLE_REVOCATION_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
  } catch (cause) {
    throw new WearKitError("NETWORK_ERROR", "Could not reach Google to revoke access.", { cause });
  }
  if (response.ok) return true;
  // Google answers 400 invalid_token for tokens that are already revoked or expired.
  const body = (await response.json().catch(() => ({}))) as GoogleTokenResponse;
  return response.status === 400 && body.error === "invalid_token";
}

async function postToken(
  fetchImpl: typeof fetch,
  params: Record<string, string>,
  now: number,
): Promise<GoogleTokens> {
  let response: Response;
  try {
    response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams(params).toString(),
    });
  } catch (cause) {
    throw new WearKitError("NETWORK_ERROR", "Could not reach Google's OAuth token endpoint.", {
      cause,
    });
  }

  const body = (await response.json().catch(() => ({}))) as GoogleTokenResponse;

  if (!response.ok || body.error) {
    const error = body.error ?? "unknown_error";
    if (error === "invalid_grant") {
      throw new WearKitError(
        "REAUTHORIZATION_REQUIRED",
        "Google rejected the grant: the user revoked access, the refresh token expired, or the authorization code was already used. The user needs to connect again.",
        { details: { httpStatus: response.status, providerReason: error } },
      );
    }
    if (error === "invalid_client" || error === "unauthorized_client") {
      throw new WearKitError(
        "CONFIG_INVALID",
        "Google rejected the OAuth client credentials. Check WEARKIT_GOOGLE_CLIENT_ID and WEARKIT_GOOGLE_CLIENT_SECRET.",
        { details: { httpStatus: response.status, providerReason: error } },
      );
    }
    if (error === "redirect_uri_mismatch") {
      throw new WearKitError(
        "CONFIG_INVALID",
        "The redirect URI doesn't match one registered for this OAuth client in Google Cloud. Check WEARKIT_GOOGLE_REDIRECT_URI.",
        { details: { httpStatus: response.status, providerReason: error } },
      );
    }
    throw new WearKitError("PROVIDER_ERROR", `Google's token endpoint returned "${error}".`, {
      details: { httpStatus: response.status, providerReason: error },
    });
  }

  if (!body.access_token || typeof body.expires_in !== "number") {
    throw new WearKitError(
      "PROVIDER_ERROR",
      "Google's token endpoint returned an incomplete response.",
    );
  }

  const tokens: GoogleTokens = {
    accessToken: body.access_token,
    accessTokenExpiresAt: now + body.expires_in * 1000,
    scopes: (body.scope ?? "").split(" ").filter(Boolean),
  };
  if (body.refresh_token) tokens.refreshToken = body.refresh_token;
  if (typeof body.refresh_token_expires_in === "number") {
    tokens.refreshTokenExpiresAt = now + body.refresh_token_expires_in * 1000;
  }
  return tokens;
}
