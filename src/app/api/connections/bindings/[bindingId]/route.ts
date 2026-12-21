export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import {
  clampMonthlyCapCents,
  deleteDomainBinding,
  updateDomainBinding,
} from "@/lib/connectors/store";
import type { ConnectorAutomationMode, ConnectorSyncCadence } from "@/lib/connectors/types";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ bindingId: string }> },
): Promise<NextResponse> {
  const { bindingId } = await context.params;
  if (bindingId.startsWith("builtin_")) {
    return NextResponse.json({ error: "Built-in connectors cannot be modified." }, { status: 400 });
  }

  let body: {
    isEnabled?: boolean;
    syncCadence?: ConnectorSyncCadence;
    automationMode?: ConnectorAutomationMode;
    enabledFeeds?: string[];
    monthlyCapDollars?: number;
    propertyId?: string;
    propertyLabel?: string | null;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const updated = updateDomainBinding(LOCAL_OWNER_ID, bindingId, {
    isEnabled: body.isEnabled,
    syncCadence: body.syncCadence,
    automationMode: body.automationMode,
    enabledFeeds: body.enabledFeeds,
    propertyId: body.propertyId,
    propertyLabel: body.propertyLabel,
    monthlyCapCents:
      typeof body.monthlyCapDollars === "number"
        ? clampMonthlyCapCents(Math.round(body.monthlyCapDollars * 100))
        : undefined,
  });

  if (!updated) {
    return NextResponse.json({ error: "Binding not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, binding: updated });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ bindingId: string }> },
): Promise<NextResponse> {
  const { bindingId } = await context.params;
  const removed = deleteDomainBinding(LOCAL_OWNER_ID, bindingId);
  if (!removed) {
    return NextResponse.json({ error: "Binding not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
