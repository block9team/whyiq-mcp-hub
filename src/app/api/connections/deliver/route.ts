export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { deliverConnectionReport } from "@/lib/connectors/adapters/delivery-adapters";
import { buildLiveTruthSnapshot } from "@/lib/connectors/live-snapshot";
import { reconcileDomainTruth } from "@/lib/connectors/reconcile";
import { computeConnectionReport } from "@/lib/connectors/reports";
import {
  listDomainBindings,
  listSyncSnapshotsForDomain,
  normalizeConnectorDomain,
} from "@/lib/connectors/store";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: {
    domain?: string;
    deliveryConnectorId?: string;
    reportId?: string;
    title?: string;
    summaryMarkdown?: string;
    targetUrl?: string;
    dryRun?: boolean;
    resolvedPlaceholders?: Record<string, string>;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const domain = normalizeConnectorDomain(body.domain);
  const deliveryConnectorId = body.deliveryConnectorId?.trim() ?? "";
  const reportId = body.reportId?.trim() || "bluf";
  if (!domain || !deliveryConnectorId) {
    return NextResponse.json(
      { error: "Valid domain and deliveryConnectorId are required." },
      { status: 400 },
    );
  }

  let title = body.title?.trim() ?? "";
  let summaryMarkdown = body.summaryMarkdown?.trim() ?? "";
  if (!title || !summaryMarkdown) {
    const bindings = listDomainBindings(LOCAL_OWNER_ID, domain);
    const snapshot = buildLiveTruthSnapshot(LOCAL_OWNER_ID, domain);
    const syncedSnapshots = listSyncSnapshotsForDomain(LOCAL_OWNER_ID, domain);
    const conflicts = reconcileDomainTruth({ domain, snapshot, syncedSnapshots, bindings });
    const computed = computeConnectionReport({
      reportId,
      domain,
      snapshot,
      syncedSnapshots,
      bindings,
      conflicts,
    });
    title = title || computed.fullTitle;
    summaryMarkdown = summaryMarkdown || computed.markdown;
  }

  const result = await deliverConnectionReport({
    ownerUserId: LOCAL_OWNER_ID,
    domain,
    deliveryConnectorId,
    reportId,
    title,
    summaryMarkdown,
    targetUrl: body.targetUrl,
    dryRun: body.dryRun !== false,
    resolvedPlaceholders: body.resolvedPlaceholders,
  });

  if (result.unresolvedPlaceholders && result.unresolvedPlaceholders.length > 0) {
    return NextResponse.json(result, { status: 422 });
  }
  if (!result.ok) {
    return NextResponse.json(result, { status: 400 });
  }
  return NextResponse.json(result);
}
