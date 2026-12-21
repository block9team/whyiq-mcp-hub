export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { getConnectorManifest } from "@/lib/connectors/registry";
import {
  normalizeConnectorDomain,
  upsertConnectorCredential,
  upsertDomainBinding,
} from "@/lib/connectors/store";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const raw = req.cookies.get("hub_wp_auth_state")?.value;
  let parsed: { state: string; domain: string } | null = null;
  try {
    parsed = raw ? (JSON.parse(raw) as { state: string; domain: string }) : null;
  } catch {
    parsed = null;
  }

  const siteUrl = req.nextUrl.searchParams.get("site_url") ?? "";
  const cookieDomain = normalizeConnectorDomain(parsed?.domain);
  const siteDomain = siteUrl ? normalizeConnectorDomain(siteUrl) : "";
  const domain = cookieDomain || siteDomain || "my-site.example";
  const userLogin = req.nextUrl.searchParams.get("user_login") ?? "";
  const password = req.nextUrl.searchParams.get("password") ?? "";
  const rejected = req.nextUrl.searchParams.get("success") === "false";

  const redirectBack = (params: Record<string, string>) => {
    const dest = new URL(`${origin}/`);
    dest.searchParams.set("domain", domain);
    for (const [k, v] of Object.entries(params)) dest.searchParams.set(k, v);
    const r = NextResponse.redirect(dest);
    r.cookies.set("hub_wp_auth_state", "", { httpOnly: true, maxAge: 0, path: "/" });
    return r;
  };

  if (!parsed?.state || !cookieDomain || (siteDomain && siteDomain !== cookieDomain)) {
    return redirectBack({ oauthError: "invalid_wordpress_state" });
  }

  if (rejected || !userLogin || !password) {
    return redirectBack({ oauthError: "wordpress_approval_cancelled" });
  }

  const manifest = getConnectorManifest("wordpress")!;
  const combined = `${userLogin}:${password}`;
  const cred = upsertConnectorCredential({
    ownerUserId: LOCAL_OWNER_ID,
    connectorId: "wordpress",
    authTier: manifest.authTier,
    connMode: "oauth",
    secretPayload: { apiKey: combined },
    rawHintSource: password,
    accountLabel: `${userLogin} (${domain})`,
    grantedScopes: ["wp_application_password"],
  });
  upsertDomainBinding({
    ownerUserId: LOCAL_OWNER_ID,
    domain,
    connectorId: "wordpress",
    credentialId: cred.id,
    propertyId: domain,
    propertyLabel: `${userLogin} @ ${domain}`,
    connMode: "oauth",
    isEnabled: true,
  });

  return redirectBack({ oauthConnected: "wordpress" });
}
