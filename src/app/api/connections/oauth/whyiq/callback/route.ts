export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { runConnectorSync } from "@/lib/connectors/adapters/read-adapters";
import { getConnectorManifest } from "@/lib/connectors/registry";
import {
  normalizeConnectorDomain,
  upsertConnectorCredential,
  upsertDomainBinding,
} from "@/lib/connectors/store";

type WhyIqOAuthCookie = {
  state: string;
  codeVerifier: string;
  clientId: string;
  domain: string;
  whyiqBase: string;
};

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const raw = req.cookies.get("hub_whyiq_oauth_state")?.value;
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const oauthErr = req.nextUrl.searchParams.get("error");

  let parsed: WhyIqOAuthCookie | null = null;
  try {
    parsed = raw ? (JSON.parse(raw) as WhyIqOAuthCookie) : null;
  } catch {
    parsed = null;
  }

  const redirectBack = (params: Record<string, string>, overrideDomain?: string) => {
    const dest = new URL(`${origin}/`);
    const targetDomain = overrideDomain || parsed?.domain;
    if (targetDomain) dest.searchParams.set("domain", targetDomain);
    for (const [k, v] of Object.entries(params)) dest.searchParams.set(k, v);
    const r = NextResponse.redirect(dest);
    r.cookies.set("hub_whyiq_oauth_state", "", { httpOnly: true, maxAge: 0, path: "/" });
    return r;
  };

  if (oauthErr) return redirectBack({ oauthError: oauthErr.slice(0, 80) });
  if (!parsed || !code || !state || parsed.state !== state) {
    return redirectBack({ oauthError: "invalid_whyiq_oauth_state" });
  }

  const callbackUrl = `${origin}/api/connections/oauth/whyiq/callback`;
  let tokenJson: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
  try {
    const tokenRes = await fetch(`${parsed.whyiqBase}/api/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: callbackUrl,
        client_id: parsed.clientId,
        code_verifier: parsed.codeVerifier,
      }).toString(),
      signal: AbortSignal.timeout(8000),
    });
    if (!tokenRes.ok) return redirectBack({ oauthError: `whyiq_token_http_${tokenRes.status}` });
    tokenJson = (await tokenRes.json()) as typeof tokenJson;
  } catch {
    return redirectBack({ oauthError: "whyiq_token_exchange_failed" });
  }

  if (!tokenJson.access_token) return redirectBack({ oauthError: "whyiq_missing_access_token" });

  let discoveredDomain = "";
  try {
    const probeRes = await fetch(`${parsed.whyiqBase}/api/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "whyiq_get_site_overview",
          arguments: {},
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (probeRes.ok) {
      const probeJson = (await probeRes.json()) as {
        result?: { structuredContent?: { domain?: unknown } };
      };
      if (typeof probeJson.result?.structuredContent?.domain === "string") {
        discoveredDomain = probeJson.result.structuredContent.domain.trim();
      }
    }
  } catch {
    // Fall back to the requested domain when discovery times out or fails.
  }

  const domain =
    normalizeConnectorDomain(discoveredDomain) ||
    normalizeConnectorDomain(parsed.domain) ||
    "my-site.example";
  const expiresAt = String(Date.now() + (tokenJson.expires_in ?? 3600) * 1000);
  const scopes = (tokenJson.scope ?? "whyiq:read").split(" ").filter(Boolean);

  for (const connectorId of ["radar", "scanner"] as const) {
    const manifest = getConnectorManifest(connectorId);
    if (!manifest) continue;
    const cred = upsertConnectorCredential({
      ownerUserId: LOCAL_OWNER_ID,
      connectorId,
      authTier: manifest.authTier,
      connMode: "oauth",
      secretPayload: {
        access_token: tokenJson.access_token,
        ...(tokenJson.refresh_token ? { refresh_token: tokenJson.refresh_token } : {}),
        expires_at: expiresAt,
        client_id: parsed.clientId,
        whyiq_base: parsed.whyiqBase,
      },
      accountLabel: `WhyIQ OAuth (${domain})`,
      grantedScopes: scopes,
    });
    const binding = upsertDomainBinding({
      ownerUserId: LOCAL_OWNER_ID,
      domain,
      connectorId,
      credentialId: cred.id,
      propertyId: domain,
      propertyLabel: `WhyIQ (${domain})`,
      connMode: "oauth",
      isEnabled: true,
    });
    try {
      await runConnectorSync(LOCAL_OWNER_ID, binding);
    } catch {
      // Initial sync failure is recorded inside the snapshot; still complete OAuth redirect.
    }
  }

  return redirectBack({ oauthConnected: "radar,scanner" }, domain);
}
