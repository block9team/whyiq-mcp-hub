import { createHmac, timingSafeEqual } from "node:crypto";

export interface OAuthTokenRequestInput {
  authMethod?: "body" | "basic";
  clientId: string;
  clientSecret: string;
  params: Record<string, string>;
}

export function buildOAuthTokenRequest(input: OAuthTokenRequestInput): {
  headers: Record<string, string>;
  body: string;
} {
  const form = new URLSearchParams(input.params);
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };

  if (input.authMethod === "basic") {
    const basic = Buffer.from(`${input.clientId}:${input.clientSecret}`).toString("base64");
    headers.Authorization = `Basic ${basic}`;
  } else {
    form.set("client_id", input.clientId);
    form.set("client_secret", input.clientSecret);
  }

  return { headers, body: form.toString() };
}

export function verifyShopifyCallbackHmac(
  searchParams: URLSearchParams,
  clientSecret: string,
): boolean {
  const hmac = searchParams.get("hmac")?.trim() ?? "";
  if (!hmac || !clientSecret || !/^[0-9a-f]+$/i.test(hmac)) {
    return false;
  }

  const pairs: Array<[string, string]> = [];
  searchParams.forEach((value, key) => {
    if (key === "hmac" || key === "signature") return;
    pairs.push([key, value]);
  });
  pairs.sort(([aKey, aVal], [bKey, bVal]) => {
    if (aKey < bKey) return -1;
    if (aKey > bKey) return 1;
    if (aVal < bVal) return -1;
    if (aVal > bVal) return 1;
    return 0;
  });

  const message = pairs
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const digest = createHmac("sha256", clientSecret).update(message).digest("hex");

  const providedBuf = Buffer.from(hmac.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(digest.toLowerCase(), "hex");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

export type ExtractedProviderTokenResult =
  | {
      ok: true;
      accessToken: string;
      refreshToken?: string;
      expiresIn?: number;
      accountLabel: string;
    }
  | { ok: false; error: string };

export function extractProviderTokenResponse(
  provider: string,
  raw: Record<string, unknown>,
  fallbackLabel: string,
): ExtractedProviderTokenResult {
  if (provider === "slack") {
    if (raw.ok === false) {
      return {
        ok: false,
        error: typeof raw.error === "string" && raw.error.trim() ? raw.error.trim() : "slack_oauth_error",
      };
    }
    const authedUser =
      raw.authed_user && typeof raw.authed_user === "object"
        ? (raw.authed_user as Record<string, unknown>)
        : null;
    const team =
      raw.team && typeof raw.team === "object" ? (raw.team as Record<string, unknown>) : null;
    const accessToken =
      (typeof raw.access_token === "string" && raw.access_token.trim()) ||
      (authedUser && typeof authedUser.access_token === "string" && authedUser.access_token.trim()) ||
      "";
    if (!accessToken) {
      return { ok: false, error: "slack_missing_token" };
    }
    const teamName = typeof team?.name === "string" && team.name.trim() ? team.name.trim() : "";
    const refreshToken =
      typeof raw.refresh_token === "string" && raw.refresh_token.trim()
        ? raw.refresh_token.trim()
        : undefined;
    const expiresIn =
      typeof raw.expires_in === "number" && Number.isFinite(raw.expires_in)
        ? raw.expires_in
        : undefined;
    return {
      ok: true,
      accessToken,
      ...(refreshToken ? { refreshToken } : {}),
      ...(expiresIn !== undefined ? { expiresIn } : {}),
      accountLabel: teamName || fallbackLabel,
    };
  }

  const accessToken = typeof raw.access_token === "string" ? raw.access_token.trim() : "";
  if (!accessToken) {
    return { ok: false, error: `${provider}_missing_token` };
  }
  const refreshToken =
    typeof raw.refresh_token === "string" && raw.refresh_token.trim()
      ? raw.refresh_token.trim()
      : undefined;
  const expiresIn =
    typeof raw.expires_in === "number" && Number.isFinite(raw.expires_in)
      ? raw.expires_in
      : undefined;

  return {
    ok: true,
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    ...(expiresIn !== undefined ? { expiresIn } : {}),
    accountLabel: fallbackLabel,
  };
}
