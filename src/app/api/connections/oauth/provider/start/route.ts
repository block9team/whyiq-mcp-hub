export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { isSafeExternalHost } from "@/lib/connectors/detect-stack";
import { OAUTH_PROVIDER_CONFIGS } from "@/lib/connectors/oauth-providers";
import { COMPOSIO_TOOLKIT_SLUGS, isComposioFallbackAllowed } from "@/lib/connectors/composio-broker";
import { normalizeConnectorDomain } from "@/lib/connectors/store";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const provider = (req.nextUrl.searchParams.get("provider") ?? "").trim().toLowerCase();
  const domain = normalizeConnectorDomain(req.nextUrl.searchParams.get("domain")) || "my-site.example";
  const cfg = OAUTH_PROVIDER_CONFIGS[provider];

  const errorRedirect = (err: string) => {
    const dest = new URL(`${origin}/`);
    dest.searchParams.set("domain", domain);
    dest.searchParams.set("oauthError", err);
    return NextResponse.redirect(dest);
  };

  if (!cfg) return errorRedirect(`unsupported_oauth_provider:${provider}`);

  const clientId = process.env[cfg.clientIdEnv]?.trim();
  if (!clientId) {
    if (isComposioFallbackAllowed() && provider in COMPOSIO_TOOLKIT_SLUGS) {
      const comp = new URL(`${origin}/api/connections/oauth/composio/start`);
      comp.searchParams.set("connector", provider);
      comp.searchParams.set("domain", domain);
      return NextResponse.redirect(comp);
    }
    return errorRedirect(`missing_env:${provider}:${cfg.clientIdEnv}`);
  }

  const state = randomBytes(16).toString("hex");
  const codeVerifier = cfg.usePkce ? randomBytes(32).toString("base64url") : undefined;
  const codeChallenge = codeVerifier
    ? createHash("sha256").update(codeVerifier).digest("base64url")
    : undefined;

  const callbackUrl = `${origin}/api/connections/oauth/provider/callback`;
  const shopHost = domain;
  if (cfg.requiresShopDomain && !isSafeExternalHost(shopHost)) {
    return errorRedirect("enter_real_shopify_domain");
  }
  const authBase = cfg.requiresShopDomain ? cfg.authUrl.replace("{shop}", shopHost) : cfg.authUrl;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: "code",
    scope: cfg.scopes,
    state,
  });
  if (codeChallenge) {
    params.set("code_challenge", codeChallenge);
    params.set("code_challenge_method", "S256");
  }

  const res = NextResponse.redirect(`${authBase}?${params.toString()}`);
  res.cookies.set(
    "hub_provider_oauth_state",
    JSON.stringify({ state, provider, domain, codeVerifier, shopHost }),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    },
  );
  return res;
}
