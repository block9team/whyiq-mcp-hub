export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { getConnectorManifest } from "@/lib/connectors/registry";
import {
  consumePendingOAuthState,
  normalizeConnectorDomain,
  upsertConnectorCredential,
  upsertDomainBinding,
} from "@/lib/connectors/store";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const domain = normalizeConnectorDomain(req.nextUrl.searchParams.get("domain"));
  const state = (req.nextUrl.searchParams.get("state") ?? "").trim();
  if (!domain || !state) {
    return NextResponse.json({ error: "Missing domain or state" }, { status: 400 });
  }

  let body: { consumer_key?: string; consumer_secret?: string; user_id?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (body.user_id !== state || !consumePendingOAuthState(state, "woocommerce", domain)) {
    return NextResponse.json({ error: "Invalid or expired WooCommerce state" }, { status: 403 });
  }

  if (!body.consumer_key || !body.consumer_secret) {
    return NextResponse.json({ error: "Missing WooCommerce keys" }, { status: 400 });
  }

  const manifest = getConnectorManifest("woocommerce")!;
  const cred = upsertConnectorCredential({
    ownerUserId: LOCAL_OWNER_ID,
    connectorId: "woocommerce",
    authTier: manifest.authTier,
    connMode: "oauth",
    secretPayload: { apiKey: `${body.consumer_key}:${body.consumer_secret}` },
    rawHintSource: body.consumer_key,
    accountLabel: `WooCommerce (${domain})`,
    grantedScopes: ["read"],
  });
  upsertDomainBinding({
    ownerUserId: LOCAL_OWNER_ID,
    domain,
    connectorId: "woocommerce",
    credentialId: cred.id,
    propertyId: domain,
    propertyLabel: domain,
    connMode: "oauth",
    isEnabled: true,
  });

  return NextResponse.json({ ok: true });
}
