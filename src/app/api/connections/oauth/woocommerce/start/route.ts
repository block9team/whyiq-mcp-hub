export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { isSafeExternalHost } from "@/lib/connectors/detect-stack";
import { createPendingOAuthState, normalizeConnectorDomain } from "@/lib/connectors/store";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const domain = normalizeConnectorDomain(req.nextUrl.searchParams.get("domain"));
  if (!domain || domain === "my-site.example") {
    const dest = new URL(`${origin}/`);
    dest.searchParams.set("oauthError", "enter_real_woocommerce_domain");
    return NextResponse.redirect(dest);
  }
  if (!isSafeExternalHost(domain)) {
    const dest = new URL(`${origin}/`);
    dest.searchParams.set("oauthError", "invalid_woocommerce_domain");
    return NextResponse.redirect(dest);
  }

  const state = createPendingOAuthState("woocommerce", domain);
  const returnUrl = `${origin}/?domain=${encodeURIComponent(domain)}&oauthConnected=woocommerce`;
  const callbackUrl = `${origin}/api/connections/oauth/woocommerce/callback?domain=${encodeURIComponent(domain)}&state=${encodeURIComponent(state)}`;

  const wcAuthUrl = new URL(`https://${domain}/wc-auth/v1/authorize`);
  wcAuthUrl.searchParams.set("app_name", "Visual MCP Hub");
  wcAuthUrl.searchParams.set("scope", "read");
  wcAuthUrl.searchParams.set("user_id", state);
  wcAuthUrl.searchParams.set("return_url", returnUrl);
  wcAuthUrl.searchParams.set("callback_url", callbackUrl);

  const res = NextResponse.redirect(wcAuthUrl);
  res.cookies.set("hub_wc_auth_state", JSON.stringify({ state, domain }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/",
  });
  return res;
}
