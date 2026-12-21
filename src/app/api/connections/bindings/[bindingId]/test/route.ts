export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { runConnectorTest } from "@/lib/connectors/adapters/read-adapters";
import { getConnectorManifest } from "@/lib/connectors/registry";
import { getBindingByIdForUser } from "@/lib/connectors/store";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ bindingId: string }> },
): Promise<NextResponse> {
  const { bindingId } = await context.params;
  if (bindingId.startsWith("builtin_")) {
    return NextResponse.json({
      ok: true,
      message: "Built-in manual workflow is active.",
      latencyMs: 4,
    });
  }

  const binding = getBindingByIdForUser(LOCAL_OWNER_ID, bindingId);
  if (!binding) {
    return NextResponse.json({ error: "Binding not found." }, { status: 404 });
  }

  const manifest = getConnectorManifest(binding.connectorId);
  const probe = await runConnectorTest(LOCAL_OWNER_ID, binding);
  const updated = getBindingByIdForUser(LOCAL_OWNER_ID, bindingId);
  return NextResponse.json({
    ok: probe.ok,
    status: probe.status,
    binding: updated,
    message: probe.message,
    guardrail: manifest?.guardrail ?? null,
    latencyMs: probe.latencyMs,
  });
}
