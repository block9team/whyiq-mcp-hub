export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { isComposioFallbackAllowed } from "@/lib/connectors/composio-broker";
import { normalizeConnectorDomain } from "@/lib/connectors/store";

const GOOGLE_SCOPE_MAP: Record<string, string> = {
  gsc: "https://www.googleapis.com/auth/webmasters.readonly",
  ga4: "https://www.googleapis.com/auth/analytics.readonly",
  gmc: "https://www.googleapis.com/auth/content",
};

export async function GET(req: NextRequest): Promise<NextResponse> {
  const domain = normalizeConnectorDomain(req.nextUrl.searchParams.get("domain")) || "my-site.example";
  const requestedRaw = (req.nextUrl.searchParams.get("scopes") ?? "gsc")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s in GOOGLE_SCOPE_MAP);
  const selectedIds = requestedRaw.length > 0 ? [...new Set(requestedRaw)] : ["gsc"];

  const clientId = process.env.GSC_OAUTH_CLIENT_ID ?? process.env.GOOGLE_CLIENT_ID;
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");

  if (!clientId) {
    if (isComposioFallbackAllowed()) {
      const comp = new URL(`${origin}/api/connections/oauth/composio/start`);
      comp.searchParams.set("connector", selectedIds[0]!);
      comp.searchParams.set("domain", domain);
      return NextResponse.redirect(comp);
    }
    const fallback = new URL(`${origin}/`);
    fallback.searchParams.set("domain", domain);
    fallback.searchParams.set("oauthError", "missing_google_oauth_env");
    return NextResponse.redirect(fallback);
  }

  const redirectUri = `${origin}/api/connections/oauth/google/callback`;
  const state = randomBytes(16).toString("hex");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const scopes = ["openid", "email", ...selectedIds.map((id) => GOOGLE_SCOPE_MAP[id]!)].join(" ");

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
  });

  const res = NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  res.cookies.set(
    "hub_google_oauth_state",
    JSON.stringify({ state, codeVerifier, domain, connectors: selectedIds, userId: LOCAL_OWNER_ID }),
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
