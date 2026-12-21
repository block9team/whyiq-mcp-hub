export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { normalizeConnectorDomain } from "@/lib/connectors/store";

function base64Url(buf: Buffer): string {
  return buf.toString("base64url");
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const whyiqBase = (process.env.WHYIQ_BASE_URL ?? "https://www.whyiq.ai").replace(/\/+$/, "");
  const domain = normalizeConnectorDomain(req.nextUrl.searchParams.get("domain")) || "my-site.example";
  const callbackUrl = `${origin}/api/connections/oauth/whyiq/callback`;

  const errorRedirect = (msg: string) => {
    const dest = new URL(`${origin}/`);
    dest.searchParams.set("domain", domain);
    dest.searchParams.set("oauthError", msg);
    return NextResponse.redirect(dest);
  };

  let clientId = "";
  try {
    const regRes = await fetch(`${whyiqBase}/api/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Visual MCP Hub",
        redirect_uris: [callbackUrl],
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!regRes.ok) {
      return errorRedirect(`whyiq_dcr_http_${regRes.status}`);
    }
    const regJson = (await regRes.json()) as { client_id?: string };
    clientId = regJson.client_id ?? "";
    if (!clientId) return errorRedirect("whyiq_dcr_missing_client_id");
  } catch {
    return errorRedirect("whyiq_unreachable");
  }

  const state = randomBytes(16).toString("hex");
  const codeVerifier = base64Url(randomBytes(32));
  const codeChallenge = base64Url(createHash("sha256").update(codeVerifier).digest());

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: "code",
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    state,
    scope: "whyiq:read",
    domain,
  });

  const res = NextResponse.redirect(`${whyiqBase}/oauth/authorize?${params.toString()}`);
  res.cookies.set(
    "hub_whyiq_oauth_state",
    JSON.stringify({ state, codeVerifier, clientId, domain, whyiqBase }),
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
