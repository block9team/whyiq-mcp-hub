export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { runConnectorSync } from "@/lib/connectors/adapters/read-adapters";
import { buildLiveTruthSnapshot } from "@/lib/connectors/live-snapshot";
import { reconcileDomainTruth } from "@/lib/connectors/reconcile";
import { computeAllConnectionReports } from "@/lib/connectors/reports";
import {
  getBindingByIdForUser,
  listDomainBindings,
  listSyncSnapshotsForDomain,
  normalizeConnectorDomain,
} from "@/lib/connectors/store";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { domain?: string; bindingId?: string; force?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const domain = normalizeConnectorDomain(body.domain);
  if (!domain) {
    return NextResponse.json({ error: "A valid domain is required." }, { status: 400 });
  }

  const targets = body.bindingId
    ? (() => {
        const b = getBindingByIdForUser(LOCAL_OWNER_ID, body.bindingId!);
        return b ? [b] : [];
      })()
    : listDomainBindings(LOCAL_OWNER_ID, domain).filter(
        (b) => b.isEnabled && b.authStatus !== "builtin",
      );

  const results = await Promise.all(
    targets.map((b) => runConnectorSync(LOCAL_OWNER_ID, b, { force: Boolean(body.force) })),
  );

  const bindings = listDomainBindings(LOCAL_OWNER_ID, domain);
  const snapshot = buildLiveTruthSnapshot(LOCAL_OWNER_ID, domain);
  const snapshots = listSyncSnapshotsForDomain(LOCAL_OWNER_ID, domain);
  const conflicts = reconcileDomainTruth({
    domain,
    snapshot,
    syncedSnapshots: snapshots,
    bindings,
  });
  const computedReports = computeAllConnectionReports({
    domain,
    snapshot,
    syncedSnapshots: snapshots,
    bindings,
    conflicts,
  });

  return NextResponse.json({
    ok: true,
    syncedCount: results.length,
    results,
    bindings,
    snapshots,
    conflicts,
    computedReports,
  });
}
