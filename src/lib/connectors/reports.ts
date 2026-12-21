// Pure live report generator for all 9 WhyIQ Connections Hub reports.
// Uses only stored WhyIQ scans and synced external connector snapshots.
// Zero fabricated metrics; zero em dashes; Bright Line compliant.

import { getConnectorManifest, REPORT_MANIFESTS } from "./registry";
import type {
  ComputedReportAction,
  ComputedReportView,
  ConnectorBindingView,
  ConnectorSyncSnapshotView,
  CrossSourceConflict,
  LiveTruthSnapshot,
} from "./types";

export function computeConnectionReport(input: {
  reportId: string;
  domain: string;
  snapshot: LiveTruthSnapshot;
  syncedSnapshots: Record<string, ConnectorSyncSnapshotView>;
  bindings: ConnectorBindingView[];
  conflicts: CrossSourceConflict[];
}): ComputedReportView {
  const manifest =
    REPORT_MANIFESTS.find((r) => r.id === input.reportId) ?? REPORT_MANIFESTS[0];
  const { domain, snapshot, syncedSnapshots, bindings, conflicts } = input;

  const activeInputIds = new Set<string>(
    bindings
      .filter((b) => b.isEnabled && (b.authStatus === "builtin" || b.authStatus === "active"))
      .map((b) => b.connectorId),
  );
  const allRelevant = [...manifest.reqInputs, ...manifest.optInputs];
  const missingInputs = manifest.reqInputs.filter((id) => !activeInputIds.has(id));
  const sourcesUsed: string[] = [];
  const findings: string[] = [];

  // Pull built-in WhyIQ facts when relevant
  if (allRelevant.includes("radar")) {
    sourcesUsed.push("AI Radar");
    if (snapshot.radar && snapshot.radar.visibilityPct !== null) {
      findings.push(
        `AI Radar (weekly measured, never real-time): ${snapshot.radar.visibilityPct}% visibility (${snapshot.radar.visibleAnswers} of ${snapshot.radar.totalAnswers} answers across measured engines).`,
      );
      if (snapshot.radar.topLoss) {
        findings.push(`Top weekly AI gap: ${snapshot.radar.topLoss}`);
      }
    } else {
      findings.push("AI Radar: no completed weekly scan saved for this domain yet.");
    }
  }

  if (allRelevant.includes("scanner")) {
    sourcesUsed.push("Page Scanner");
    if (snapshot.scanner && snapshot.scanner.ctaPull !== null) {
      findings.push(
        `Page Scanner (50-buyer behavioral simulation prediction): CTA Pull ${snapshot.scanner.ctaPull} / 100, Clarity ${snapshot.scanner.clarityScore ?? "N/A"} on ${snapshot.scanner.url}.`,
      );
      if (snapshot.scanner.topIssue) {
        findings.push(`Top predicted friction: ${snapshot.scanner.topIssue}`);
      }
    } else {
      findings.push("Page Scanner: no completed audit saved yet. Run a scan at /analyse.");
    }
  }

  // Pull synced external connector snapshots
  for (const id of allRelevant) {
    if (id === "radar" || id === "scanner") continue;
    const snap = syncedSnapshots[id];
    if (!snap) continue;
    const name = getConnectorManifest(id)?.name ?? id;
    if (snap.status === "ok") {
      sourcesUsed.push(name);
      findings.push(`${name}: ${snap.summary}`);
      for (const h of snap.rawHighlights.slice(0, 3)) {
        findings.push(`  - ${h}`);
      }
    } else {
      findings.push(`${name} (${snap.status}): ${snap.error ?? snap.summary}`);
    }
  }

  // Include Shopify dual-role analytics when relevant for ecom or reconciliation
  if (
    (manifest.id === "ecom_pdp_truth" || manifest.id === "reconcile" || manifest.id === "bluf") &&
    syncedSnapshots.shopify?.status === "ok"
  ) {
    sourcesUsed.push("Shopify");
    findings.push(`Shopify: ${syncedSnapshots.shopify.summary}`);
  }

  const relevantConflicts = conflicts.filter(
    (c) =>
      manifest.id === "bluf" ||
      manifest.id === "reconcile" ||
      c.suggestedReportId === manifest.id,
  );

  const recommendedActions: ComputedReportAction[] = [];
  for (const c of relevantConflicts) {
    recommendedActions.push({
      id: `act_${c.id}`,
      title: c.title,
      detail: c.detail,
      targetUrl: `https://${domain}/`,
      suggestedDeliveries: manifest.deliveries.slice(0, 3),
    });
  }
  if (recommendedActions.length === 0) {
    if (missingInputs.length > 0) {
      recommendedActions.push({
        id: `act_connect_${manifest.id}`,
        title: `Connect missing input(s): ${missingInputs.map((id) => getConnectorManifest(id)?.name ?? id).join(", ")}`,
        detail: "This report will automatically replace fallback guidance with live reconciled metrics once connected and synced.",
        targetUrl: `https://${domain}/`,
        suggestedDeliveries: manifest.deliveries.slice(0, 2),
      });
    } else {
      recommendedActions.push({
        id: `act_review_${manifest.id}`,
        title: `Share ${manifest.title} summary for review`,
        detail: `Stage the latest grounded ${manifest.title} digest to your selected delivery channel.`,
        targetUrl: `https://${domain}/`,
        suggestedDeliveries: manifest.deliveries.slice(0, 2),
      });
    }
  }

  const headline =
    relevantConflicts.length > 0
      ? `${relevantConflicts.length} cross-source discrepancy alert${relevantConflicts.length === 1 ? "" : "s"} detected across ${sourcesUsed.length} source${sourcesUsed.length === 1 ? "" : "s"}.`
      : missingInputs.length > 0
        ? `Ready for partial review. Connect ${missingInputs.length} more required input${missingInputs.length === 1 ? "" : "s"} for full cross-source coverage.`
        : `All required sources active (${sourcesUsed.length} source${sourcesUsed.length === 1 ? "" : "s"} contributing).`;

  const markdownLines = [
    `## ${manifest.fullTitle} (${domain})`,
    "",
    `**Summary:** ${headline}`,
    `**Sources used:** ${sourcesUsed.join(", ") || "Built-in workspace scans"}`,
    missingInputs.length > 0
      ? `**Missing required inputs:** ${missingInputs.map((id) => getConnectorManifest(id)?.name ?? id).join(", ")}`
      : "",
    "",
    "### Findings",
    ...findings.map((f) => (f.startsWith("  -") ? f : `- ${f}`)),
    ...(relevantConflicts.length > 0
      ? ["", "### Cross-Source Conflicts", ...relevantConflicts.map((c) => `- **${c.title}** (${c.severity}): ${c.detail}`)]
      : []),
    "",
    "### Recommended Next Moves",
    ...recommendedActions.map((a) => `- **${a.title}:** ${a.detail}`),
  ].filter((l) => l !== "");

  return {
    reportId: manifest.id,
    title: manifest.title,
    fullTitle: manifest.fullTitle,
    headline,
    sourcesUsed: [...new Set(sourcesUsed)],
    missingInputs,
    findings,
    conflicts: relevantConflicts,
    recommendedActions,
    markdown: markdownLines.join("\n"),
    generatedAt: Date.now(),
  };
}

export function computeAllConnectionReports(input: {
  domain: string;
  snapshot: LiveTruthSnapshot;
  syncedSnapshots: Record<string, ConnectorSyncSnapshotView>;
  bindings: ConnectorBindingView[];
  conflicts: CrossSourceConflict[];
}): Record<string, ComputedReportView> {
  const out: Record<string, ComputedReportView> = {};
  for (const rep of REPORT_MANIFESTS) {
    out[rep.id] = computeConnectionReport({ ...input, reportId: rep.id });
  }
  return out;
}
