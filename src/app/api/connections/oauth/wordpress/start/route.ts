export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { isSafeExternalHost } from "@/lib/connectors/detect-stack";
import { normalizeConnectorDomain } from "@/lib/connectors/store";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const domain = normalizeConnectorDomain(req.nextUrl.searchParams.get("domain"));
  if (!domain || domain === "my-site.example") {
    const dest = new URL(`${origin}/`);
    dest.searchParams.set("oauthError", "enter_real_wordpress_domain");
    return NextResponse.redirect(dest);
  }
  if (!isSafeExternalHost(domain)) {
    const dest = new URL(`${origin}/`);
    dest.searchParams.set("oauthError", "invalid_wordpress_domain");
    return NextResponse.redirect(dest);
  }

  const state = randomBytes(16).toString("hex");
  const callbackUrl = `${origin}/api/connections/oauth/wordpress/callback`;
  const wpAuthUrl = new URL(`https://${domain}/wp-admin/authorize-application.php`);
  wpAuthUrl.searchParams.set("app_name", "Visual MCP Hub");
  wpAuthUrl.searchParams.set("success_url", callbackUrl);

  const res = NextResponse.redirect(wpAuthUrl);
  res.cookies.set("hub_wp_auth_state", JSON.stringify({ state, domain }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/",
  });
  return res;
}
