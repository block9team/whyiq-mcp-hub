export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { getConnectorManifest } from "@/lib/connectors/registry";
import {
  normalizeConnectorDomain,
  upsertConnectorCredential,
  upsertDomainBinding,
} from "@/lib/connectors/store";
import { OAUTH_PROVIDER_CONFIGS } from "@/lib/connectors/oauth-providers";
import {
  buildOAuthTokenRequest,
  extractProviderTokenResponse,
  verifyShopifyCallbackHmac,
} from "@/lib/connectors/oauth-token-exchange";

type ProviderOAuthCookie = {
  state: string;
  provider: string;
  domain: string;
  codeVerifier?: string;
  shopHost?: string;
};

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const raw = req.cookies.get("hub_provider_oauth_state")?.value;
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const oauthErr = req.nextUrl.searchParams.get("error");

  let parsed: ProviderOAuthCookie | null = null;
  try {
    parsed = raw ? (JSON.parse(raw) as ProviderOAuthCookie) : null;
  } catch {
    parsed = null;
  }

  const redirectBack = (params: Record<string, string>) => {
    const dest = new URL(`${origin}/`);
    if (parsed?.domain) dest.searchParams.set("domain", parsed.domain);
    for (const [k, v] of Object.entries(params)) dest.searchParams.set(k, v);
    const r = NextResponse.redirect(dest);
    r.cookies.set("hub_provider_oauth_state", "", { httpOnly: true, maxAge: 0, path: "/" });
    return r;
  };

  if (oauthErr) return redirectBack({ oauthError: oauthErr.slice(0, 80) });
  if (!parsed || !code || !state || parsed.state !== state) {
    return redirectBack({ oauthError: "invalid_oauth_state" });
  }

  const cfg = OAUTH_PROVIDER_CONFIGS[parsed.provider];
  if (!cfg) return redirectBack({ oauthError: `unsupported_provider:${parsed.provider}` });

  const clientId = process.env[cfg.clientIdEnv]?.trim();
  const clientSecret = process.env[cfg.clientSecretEnv]?.trim();
  if (!clientId || !clientSecret) {
    return redirectBack({ oauthError: `missing_env:${parsed.provider}:${cfg.clientIdEnv}` });
  }

  const callbackUrl = `${origin}/api/connections/oauth/provider/callback`;
  if (cfg.verifyShopifyHmac && !verifyShopifyCallbackHmac(req.nextUrl.searchParams, clientSecret)) {
    return redirectBack({ oauthError: "shopify_invalid_hmac" });
  }
  const tokenUrl = cfg.requiresShopDomain
    ? cfg.tokenUrl.replace("{shop}", parsed.shopHost || parsed.domain)
    : cfg.tokenUrl;

  const tokenParams: Record<string, string> = {
    grant_type: "authorization_code",
    code,
    redirect_uri: callbackUrl,
  };
  if (parsed.codeVerifier) tokenParams.code_verifier = parsed.codeVerifier;

  const tokenReq = buildOAuthTokenRequest({
    authMethod: cfg.tokenAuthMethod,
    clientId,
    clientSecret,
    params: tokenParams,
  });

  let tokenJson: Record<string, unknown>;
  try {
    const res = await fetch(tokenUrl, {
      method: "POST",
      headers: tokenReq.headers,
      body: tokenReq.body,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return redirectBack({ oauthError: `${parsed.provider}_token_http_${res.status}` });
    tokenJson = (await res.json()) as Record<string, unknown>;
  } catch {
    return redirectBack({ oauthError: `${parsed.provider}_token_failed` });
  }

  const domain = normalizeConnectorDomain(parsed.domain) || "my-site.example";
  const manifest = getConnectorManifest(parsed.provider)!;
  const extracted = extractProviderTokenResponse(
    parsed.provider,
    tokenJson,
    `${manifest.name} (${domain})`,
  );
  if (!extracted.ok) return redirectBack({ oauthError: extracted.error });

  const cred = upsertConnectorCredential({
    ownerUserId: LOCAL_OWNER_ID,
    connectorId: parsed.provider,
    authTier: manifest.authTier,
    connMode: "oauth",
    secretPayload: {
      access_token: extracted.accessToken,
      ...(extracted.refreshToken ? { refresh_token: extracted.refreshToken } : {}),
      ...(extracted.expiresIn !== undefined
        ? { expires_at: String(Date.now() + extracted.expiresIn * 1000) }
        : {}),
    },
    accountLabel: extracted.accountLabel,
    grantedScopes: cfg.scopes.split(/[\s,]+/).filter(Boolean),
  });
  upsertDomainBinding({
    ownerUserId: LOCAL_OWNER_ID,
    domain,
    connectorId: parsed.provider,
    credentialId: cred.id,
    propertyId: domain,
    propertyLabel: domain,
    connMode: "oauth",
    isEnabled: true,
  });

  return redirectBack({ oauthConnected: parsed.provider });
}
