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

type OAuthStateCookie = { state: string; codeVerifier?: string; domain: string; connectors: string[]; userId: string };

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const rawCookie = req.cookies.get("hub_google_oauth_state")?.value;
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const oauthErr = req.nextUrl.searchParams.get("error");

  let parsed: OAuthStateCookie | null = null;
  try {
    parsed = rawCookie ? (JSON.parse(rawCookie) as OAuthStateCookie) : null;
  } catch {
    parsed = null;
  }

  const redirectBack = (params: Record<string, string>) => {
    const dest = new URL(`${origin}/`);
    if (parsed?.domain) dest.searchParams.set("domain", parsed.domain);
    for (const [k, v] of Object.entries(params)) dest.searchParams.set(k, v);
    const r = NextResponse.redirect(dest);
    r.cookies.set("hub_google_oauth_state", "", { httpOnly: true, maxAge: 0, path: "/" });
    return r;
  };

  if (oauthErr) return redirectBack({ oauthError: oauthErr.slice(0, 80) });
  if (!parsed || !code || !state || parsed.state !== state || parsed.userId !== LOCAL_OWNER_ID) {
    return redirectBack({ oauthError: "invalid_oauth_state" });
  }

  const clientId = process.env.GSC_OAUTH_CLIENT_ID ?? process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GSC_OAUTH_CLIENT_SECRET ?? process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return redirectBack({ oauthError: "missing_google_oauth_env" });
  }

  const redirectUri = `${origin}/api/connections/oauth/google/callback`;
  const tokenBody = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });
  if (parsed.codeVerifier) tokenBody.set("code_verifier", parsed.codeVerifier);

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString(),
    signal: AbortSignal.timeout(8000),
  });

  if (!tokenRes.ok) return redirectBack({ oauthError: `token_exchange_http_${tokenRes.status}` });
  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!tokenJson.access_token) return redirectBack({ oauthError: "missing_access_token" });

  let googleEmail = "Google Account";
  try {
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { email?: string };
      if (info.email) googleEmail = info.email;
    }
  } catch {
    // Non-fatal
  }

  const domain = normalizeConnectorDomain(parsed.domain) || "my-site.example";
  const expiresAt = String(Date.now() + (tokenJson.expires_in ?? 3600) * 1000);
  const grantedScopes = (tokenJson.scope ?? "").split(" ").filter(Boolean);
  const connected: string[] = [];

  for (const connectorId of parsed.connectors) {
    if (!["gsc", "ga4", "gmc"].includes(connectorId)) continue;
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
        scope: tokenJson.scope ?? "",
      },
      accountLabel: googleEmail,
      grantedScopes,
    });
    const binding = upsertDomainBinding({
      ownerUserId: LOCAL_OWNER_ID,
      domain,
      connectorId,
      credentialId: cred.id,
      propertyId: connectorId === "gsc" ? `sc-domain:${domain}` : domain,
      propertyLabel: connectorId === "gsc" ? `sc-domain:${domain}` : googleEmail,
      connMode: "oauth",
      isEnabled: true,
    });
    try {
      await runConnectorSync(LOCAL_OWNER_ID, binding);
    } catch {
      // Initial auto-discovery and sync errors are captured in the snapshot.
    }
    connected.push(connectorId);
  }

  return redirectBack({ oauthConnected: connected.join(",") || "none" });
}
