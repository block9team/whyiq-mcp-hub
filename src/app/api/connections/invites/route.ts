export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { createConnectionInvite } from "@/lib/connectors/invites";
import { getConnectorManifest } from "@/lib/connectors/registry";
import { normalizeConnectorDomain } from "@/lib/connectors/store";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { domain?: string; connectorId?: string; recipientHint?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const domain = normalizeConnectorDomain(body.domain);
  const connectorId = body.connectorId?.trim() ?? "";
  const manifest = getConnectorManifest(connectorId);
  if (!domain || !manifest || !manifest.supportsDelegatedInvite) {
    return NextResponse.json(
      { error: "Valid domain and invite-capable connectorId are required." },
      { status: 400 },
    );
  }

  const origin = (process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "");
  const created = createConnectionInvite({
    ownerUserId: LOCAL_OWNER_ID,
    createdByUserId: LOCAL_OWNER_ID,
    domain,
    connectorId,
    recipientHint: body.recipientHint ?? null,
    publicOrigin: origin,
  });

  return NextResponse.json({
    ok: true,
    invite: created.invite,
    inviteUrl: created.inviteUrl,
  });
}
