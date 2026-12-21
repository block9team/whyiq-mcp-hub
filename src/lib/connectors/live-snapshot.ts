// Builds LiveTruthSnapshot strictly from mcp-hub's own synced external snapshots
// and local hub_fix_ledger. ZERO reads from WhyIQ's web/ SQLite database.

import { listHubLedger, listSyncSnapshotsForDomain, normalizeConnectorDomain } from "./store";
import type { LiveTruthSnapshot } from "./types";

function getNum(
  snap: { status: string; metrics: Array<{ key: string; numericValue?: number | null }> } | undefined,
  key: string,
): number | null {
  if (!snap || snap.status !== "ok") return null;
  const val = snap.metrics.find((m) => m.key === key)?.numericValue;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export function buildLiveTruthSnapshot(ownerUserId: string, rawDomain: string): LiveTruthSnapshot {
  const domain = normalizeConnectorDomain(rawDomain) || "my-site.example";
  const synced = listSyncSnapshotsForDomain(ownerUserId, domain);
  const ledgerRows = listHubLedger(ownerUserId, domain).slice(0, 20);

  const radarSnap = synced.radar;
  const visPct = getNum(radarSnap, "visibility_pct");
  const totalAns = getNum(radarSnap, "total_answers") ?? 0;
  const visibleAns = getNum(radarSnap, "visible_answers") ?? 0;

  const scannerSnap = synced.scanner;
  const ctaPull = getNum(scannerSnap, "cta_pull");
  const clarity = getNum(scannerSnap, "clarity_score");

  const radar =
    radarSnap && radarSnap.status === "ok" && visPct !== null
      ? {
          tenantId: "external_mcp",
          domain,
          visibilityPct: visPct,
          totalAnswers: totalAns,
          visibleAnswers: visibleAns,
          engineBreakdown: [],
          topLoss: radarSnap.rawHighlights[0] ?? null,
          lastScanAt: radarSnap.syncedAt,
        }
      : null;

  const scanner =
    scannerSnap && scannerSnap.status === "ok" && ctaPull !== null
      ? {
          scanId: "external_mcp",
          url: `https://${domain}/`,
          ctaPull,
          clarityScore: clarity,
          topIssue: scannerSnap.rawHighlights[0] ?? null,
          completedAt: scannerSnap.syncedAt,
        }
      : null;

  return {
    domain,
    hasAnyScanData: Boolean(radar || scanner),
    radar,
    scanner,
    gscClicksLabel: null,
    ga4SignupsLabel: null,
    ga4AiReferralLabel: null,
    ledger: ledgerRows.map((row) => ({
      id: row.id,
      title: row.title,
      target: row.page_url,
      status: row.status,
      createdAt: row.staged_at,
    })),
  };
}
