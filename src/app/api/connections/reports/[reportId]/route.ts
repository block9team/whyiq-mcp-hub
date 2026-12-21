export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { buildLiveTruthSnapshot } from "@/lib/connectors/live-snapshot";
import { reconcileDomainTruth } from "@/lib/connectors/reconcile";
import { computeConnectionReport } from "@/lib/connectors/reports";
import {
  listDomainBindings,
  listSyncSnapshotsForDomain,
  normalizeConnectorDomain,
} from "@/lib/connectors/store";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ reportId: string }> },
): Promise<NextResponse> {
  const { reportId } = await context.params;
  const domain = normalizeConnectorDomain(req.nextUrl.searchParams.get("domain")) || "my-site.example";
  const bindings = listDomainBindings(LOCAL_OWNER_ID, domain);
  const snapshot = buildLiveTruthSnapshot(LOCAL_OWNER_ID, domain);
  const syncedSnapshots = listSyncSnapshotsForDomain(LOCAL_OWNER_ID, domain);
  const conflicts = reconcileDomainTruth({ domain, snapshot, syncedSnapshots, bindings });
  const report = computeConnectionReport({
    reportId,
    domain,
    snapshot,
    syncedSnapshots,
    bindings,
    conflicts,
  });
  return NextResponse.json({ ok: true, report });
}
