export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { runConnectorSync } from "@/lib/connectors/adapters/read-adapters";
import { getComposioConnectedAccount } from "@/lib/connectors/composio-broker";
import { getConnectorManifest } from "@/lib/connectors/registry";
import {
  normalizeConnectorDomain,
  upsertConnectorCredential,
  upsertDomainBinding,
} from "@/lib/connectors/store";

type ComposioStateCookie = {
  state: string;
  connectorId: string;
  domain: string;
  userId: string;
  toolkitSlug: string;
  connectedAccountId?: string;
};

export async function GET(req: NextRequest): Promise<NextResponse> {
  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const raw = req.cookies.get("hub_composio_oauth_state")?.value;
  const state = (req.nextUrl.searchParams.get("state") ?? "").trim();
  const queryAccountId = (req.nextUrl.searchParams.get("connected_account_id") ?? "").trim();

  let parsed: ComposioStateCookie | null = null;
  try {
    parsed = raw ? (JSON.parse(raw) as ComposioStateCookie) : null;
  } catch {
    parsed = null;
  }

  const redirectBack = (params: Record<string, string>) => {
    const dest = new URL(`${origin}/`);
    if (parsed?.domain) dest.searchParams.set("domain", parsed.domain);
    for (const [k, v] of Object.entries(params)) dest.searchParams.set(k, v);
    const r = NextResponse.redirect(dest);
    r.cookies.set("hub_composio_oauth_state", "", { httpOnly: true, maxAge: 0, path: "/" });
    return r;
  };

  if (!parsed || !state || parsed.state !== state) {
    return redirectBack({ oauthError: "invalid_composio_state" });
  }

  const manifest = getConnectorManifest(parsed.connectorId);
  if (!manifest) {
    return redirectBack({ oauthError: `unknown_connector:${parsed.connectorId}` });
  }

  const acctId = queryAccountId || parsed.connectedAccountId?.trim() || "";
  if (!acctId) {
    return redirectBack({ oauthError: "composio_account_not_found" });
  }

  const acct = await getComposioConnectedAccount(acctId);
  if (!acct || (acct.status && acct.status.toUpperCase() === "FAILED")) {
    return redirectBack({ oauthError: "composio_account_not_active" });
  }

  const domain = normalizeConnectorDomain(parsed.domain) || "my-site.example";
  const cred = upsertConnectorCredential({
    ownerUserId: LOCAL_OWNER_ID,
    connectorId: parsed.connectorId,
    authTier: manifest.authTier,
    connMode: "oauth",
    secretPayload: {
      broker: "composio",
      composio_account_id: acct.id,
      composio_user_id: parsed.userId,
      composio_toolkit: parsed.toolkitSlug,
      access_token: "__composio_proxy__",
    },
    accountLabel: acct.label || `${manifest.name} via Composio`,
    grantedScopes: ["composio_managed_oauth"],
  });
  const binding = upsertDomainBinding({
    ownerUserId: LOCAL_OWNER_ID,
    domain,
    connectorId: parsed.connectorId,
    credentialId: cred.id,
    propertyId: parsed.connectorId === "gsc" ? `sc-domain:${domain}` : domain,
    propertyLabel: acct.label || `${manifest.name} (${domain})`,
    connMode: "oauth",
    isEnabled: true,
  });

  if (manifest.stackRole === "input") {
    try {
      await runConnectorSync(LOCAL_OWNER_ID, binding);
    } catch {
      // Initial auto-discovery and sync errors are captured in the snapshot.
    }
  }

  return redirectBack({ oauthConnected: parsed.connectorId });
}
