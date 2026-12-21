export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { consumeConnectionInvite, lookupConnectionInvite } from "@/lib/connectors/invites";
import { getConnectorManifest } from "@/lib/connectors/registry";
import {
  deleteDomainBinding,
  upsertConnectorCredential,
  upsertDomainBinding,
} from "@/lib/connectors/store";
import type { ConnectorConnMode } from "@/lib/connectors/types";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await context.params;
  const result = lookupConnectionInvite(token);
  if (result.status !== "valid" || !result.invite) {
    return NextResponse.json(
      { ok: false, status: result.status },
      { status: result.status === "not_found" ? 404 : 410 },
    );
  }
  const manifest = getConnectorManifest(result.invite.connectorId);
  return NextResponse.json({
    ok: true,
    status: "valid",
    invite: result.invite,
    scopeText: manifest?.oauthScopeSummary ?? manifest?.guardrail.body ?? "",
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await context.params;
  const lookup = lookupConnectionInvite(token);
  if (lookup.status !== "valid" || !lookup.invite || !lookup.ownerUserId) {
    return NextResponse.json(
      { ok: false, status: lookup.status, error: `Invite link is ${lookup.status}.` },
      { status: lookup.status === "not_found" ? 404 : 410 },
    );
  }

  let body: { mode?: ConnectorConnMode; apiKey?: string; accountLabel?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const manifest = getConnectorManifest(lookup.invite.connectorId);
  if (!manifest) {
    return NextResponse.json({ error: "Connector not found." }, { status: 400 });
  }

  const connMode: ConnectorConnMode = body.mode === "byok" ? "byok" : "oauth";
  const secretPayload: Record<string, string> =
    connMode === "byok" && body.apiKey?.trim()
      ? { apiKey: body.apiKey.trim() }
      : { oauthState: "connected_placeholder", provider: lookup.invite.connectorId };

  const cred = upsertConnectorCredential({
    ownerUserId: lookup.ownerUserId,
    connectorId: lookup.invite.connectorId,
    authTier: manifest.authTier,
    connMode,
    secretPayload,
    rawHintSource: connMode === "byok" ? body.apiKey?.trim() ?? null : null,
    accountLabel: body.accountLabel ?? "Teammate handoff",
    grantedScopes: manifest.oauthScopeSummary ? [manifest.oauthScopeSummary] : [],
  });

  const binding = upsertDomainBinding({
    ownerUserId: lookup.ownerUserId,
    domain: lookup.invite.domain,
    connectorId: lookup.invite.connectorId,
    credentialId: cred.id,
    propertyId: lookup.invite.domain,
    propertyLabel: lookup.invite.domain,
    connMode,
    isEnabled: true,
  });

  const consumed = consumeConnectionInvite(token, binding.id);
  if (!consumed.ok) {
    deleteDomainBinding(lookup.ownerUserId, binding.id);
    return NextResponse.json(
      { ok: false, status: consumed.status, error: `Invite link is ${consumed.status}.` },
      { status: consumed.status === "not_found" ? 404 : 410 },
    );
  }

  return NextResponse.json({ ok: true, binding });
}
