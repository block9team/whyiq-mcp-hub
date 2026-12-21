export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import {
  COMPOSIO_TOOLKIT_SLUGS,
  createComposioConnectLinkResult,
  isComposioBrokerConfigured,
} from "@/lib/connectors/composio-broker";
import { normalizeConnectorDomain } from "@/lib/connectors/store";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const connectorId = (req.nextUrl.searchParams.get("connector") ?? "").trim().toLowerCase();
  const domain = normalizeConnectorDomain(req.nextUrl.searchParams.get("domain")) || "my-site.example";

  const errorRedirect = (err: string) => {
    const dest = new URL(`${origin}/`);
    dest.searchParams.set("domain", domain);
    dest.searchParams.set("oauthError", err);
    return NextResponse.redirect(dest);
  };

  const toolkitSlug = COMPOSIO_TOOLKIT_SLUGS[connectorId];
  if (!toolkitSlug) {
    return errorRedirect(`composio_unsupported_connector:${connectorId}`);
  }
  if (!isComposioBrokerConfigured()) {
    return errorRedirect("missing_composio_env");
  }

  const state = randomBytes(16).toString("hex");
  const userId = `${LOCAL_OWNER_ID}:${domain}`;
  const callbackUrl = `${origin}/api/connections/oauth/composio/callback?state=${encodeURIComponent(state)}`;

  const created = await createComposioConnectLinkResult({
    userId,
    toolkitSlug,
    callbackUrl,
  });
  if (!created.ok) {
    return errorRedirect(created.error);
  }

  const res = NextResponse.redirect(created.redirectUrl);
  res.cookies.set(
    "hub_composio_oauth_state",
    JSON.stringify({
      state,
      connectorId,
      domain,
      userId,
      toolkitSlug,
      connectedAccountId: created.connectedAccountId,
    }),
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
