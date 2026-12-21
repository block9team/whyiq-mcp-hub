export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { listActiveInvites } from "@/lib/connectors/invites";
import { buildLiveTruthSnapshot } from "@/lib/connectors/live-snapshot";
import { reconcileDomainTruth } from "@/lib/connectors/reconcile";
import { CONNECTOR_MANIFESTS, REPORT_MANIFESTS } from "@/lib/connectors/registry";
import { computeAllConnectionReports } from "@/lib/connectors/reports";
import { getMonthlySpendSummary } from "@/lib/connectors/spend-guard";
import {
  listDomainBindings,
  listKnownDomains,
  listSyncSnapshotsForDomain,
  normalizeConnectorDomain,
} from "@/lib/connectors/store";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const queryDomain = normalizeConnectorDomain(req.nextUrl.searchParams.get("domain"));
  const known = listKnownDomains(LOCAL_OWNER_ID);
  const domain = queryDomain || known[0] || "my-site.example";

  const bindings = listDomainBindings(LOCAL_OWNER_ID, domain);
  const spendSummary = getMonthlySpendSummary(LOCAL_OWNER_ID, domain);
  const invites = listActiveInvites(LOCAL_OWNER_ID, domain);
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
    domain,
    knownDomains: known.includes(domain) ? known : [domain, ...known],
    registry: CONNECTOR_MANIFESTS,
    reports: REPORT_MANIFESTS,
    bindings,
    spendSummary,
    invites,
    snapshot,
    snapshots,
    conflicts,
    computedReports,
  });
}
