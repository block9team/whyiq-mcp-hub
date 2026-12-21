export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { getConnectorManifest } from "@/lib/connectors/registry";
import {
  clampMonthlyCapCents,
  normalizeConnectorDomain,
  upsertConnectorCredential,
  upsertDomainBinding,
} from "@/lib/connectors/store";
import type { ConnectorConnMode } from "@/lib/connectors/types";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ connectorId: string }> },
): Promise<NextResponse> {
  const { connectorId } = await context.params;
  const manifest = getConnectorManifest(connectorId);
  if (!manifest) {
    return NextResponse.json({ error: `Unknown connector "${connectorId}".` }, { status: 404 });
  }
  if (manifest.authTier === "built_in") {
    return NextResponse.json({ error: "Built-in connectors are already enabled." }, { status: 400 });
  }

  let body: {
    domain?: string;
    mode?: ConnectorConnMode;
    apiKey?: string;
    propertyId?: string;
    propertyLabel?: string;
    monthlyCapDollars?: number;
    accountLabel?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const domain = normalizeConnectorDomain(body.domain);
  if (!domain) {
    return NextResponse.json({ error: "A valid domain is required." }, { status: 400 });
  }

  if (manifest.authTier === "google_bundle" && !body.apiKey?.trim()) {
    return NextResponse.json(
      {
        error: `Use Google OAuth (/api/connections/oauth/google/start?domain=${encodeURIComponent(domain)}&scopes=${connectorId}) to connect ${manifest.name}.`,
      },
      { status: 400 },
    );
  }

  const mode: ConnectorConnMode =
    body.mode === "managed" ||
    body.mode === "mcp" ||
    body.mode === "byok" ||
    body.mode === "oauth"
      ? body.mode
      : manifest.hasFreeManagedAllowance
        ? "managed"
        : manifest.authTier === "oauth"
          ? "oauth"
          : "byok";

  if (mode === "byok" && (!body.apiKey || !body.apiKey.trim())) {
    return NextResponse.json({ error: "An API key or token is required for BYOK connections." }, { status: 400 });
  }

  const monthlyCapCents = clampMonthlyCapCents(
    typeof body.monthlyCapDollars === "number" ? Math.round(body.monthlyCapDollars * 100) : 0,
  );

  let credentialId: string | null = null;
  if (mode === "byok" || mode === "oauth") {
    const secretPayload: Record<string, string> =
      mode === "byok"
        ? { apiKey: body.apiKey!.trim() }
        : { oauthState: "connected_placeholder", provider: connectorId };
    const cred = upsertConnectorCredential({
      ownerUserId: LOCAL_OWNER_ID,
      connectorId,
      authTier: manifest.authTier,
      connMode: mode,
      secretPayload,
      rawHintSource: mode === "byok" ? body.apiKey!.trim() : null,
      accountLabel: body.accountLabel ?? (mode === "oauth" ? `Pending OAuth for ${domain}` : null),
      grantedScopes: manifest.oauthScopeSummary ? [manifest.oauthScopeSummary] : [],
    });
    credentialId = cred.id;
  }

  const binding = upsertDomainBinding({
    ownerUserId: LOCAL_OWNER_ID,
    domain,
    connectorId,
    credentialId,
    propertyId: body.propertyId || domain,
    propertyLabel: body.propertyLabel || domain,
    connMode: mode,
    isEnabled: true,
    monthlyCapCents,
  });

  return NextResponse.json({ ok: true, binding });
}
