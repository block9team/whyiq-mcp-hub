// Pure cross-source conflict detector for WhyIQ's Connections Hub.
// Compares real DB snapshots (AI Radar, Page Scanner) with synced external sources.
// Zero fabricated metrics; zero em dashes; Bright Line compliant.

import type {
  ConnectorBindingView,
  ConnectorSyncSnapshotView,
  CrossSourceConflict,
  LiveTruthSnapshot,
} from "./types";

function getNumericMetric(
  snap: ConnectorSyncSnapshotView | undefined,
  key: string,
): number | null {
  if (!snap || snap.status !== "ok") return null;
  const m = snap.metrics.find((item) => item.key === key);
  return typeof m?.numericValue === "number" && Number.isFinite(m.numericValue)
    ? m.numericValue
    : null;
}

export function reconcileDomainTruth(input: {
  domain: string;
  snapshot: LiveTruthSnapshot;
  syncedSnapshots: Record<string, ConnectorSyncSnapshotView>;
  bindings: ConnectorBindingView[];
}): CrossSourceConflict[] {
  const { snapshot, syncedSnapshots } = input;
  const conflicts: CrossSourceConflict[] = [];

  const gscClicks = getNumericMetric(syncedSnapshots.gsc, "clicks");
  const ga4Conversions = getNumericMetric(syncedSnapshots.ga4, "conversions");
  const ga4Purchases = getNumericMetric(syncedSnapshots.ga4, "purchases");
  const shopifyOrders = getNumericMetric(syncedSnapshots.shopify, "orders");
  const wooOrders = getNumericMetric(syncedSnapshots.woocommerce, "orders");
  const wooOos = getNumericMetric(syncedSnapshots.woocommerce, "out_of_stock");
  const gmcDisapproved = getNumericMetric(syncedSnapshots.gmc, "disapproved");
  const deadClicks = getNumericMetric(syncedSnapshots.clarity, "dead_clicks");
  const rageClicks = getNumericMetric(syncedSnapshots.clarity, "rage_clicks");

  // 1. Search Console clicks vs. Page Scanner CTA Pull prediction
  if (
    gscClicks !== null &&
    gscClicks > 0 &&
    snapshot.scanner &&
    snapshot.scanner.ctaPull !== null &&
    snapshot.scanner.ctaPull < 55
  ) {
    conflicts.push({
      id: "gsc_vs_cta_pull",
      severity: "high",
      title: "Organic clicks landing on low-persuasion page",
      detail: `Search Console recorded ${Math.round(gscClicks)} clicks (28d) while Page Scanner predicts CTA Pull at ${snapshot.scanner.ctaPull} / 100 on ${snapshot.scanner.url}.`,
      sources: ["Search Console", "Page Scanner"],
      suggestedReportId: "cro_queue",
    });
  }

  // 2. Organic Search Console vs. weekly AI Radar visibility
  if (
    gscClicks !== null &&
    gscClicks > 0 &&
    snapshot.radar &&
    snapshot.radar.visibilityPct !== null &&
    snapshot.radar.visibilityPct < 25
  ) {
    conflicts.push({
      id: "gsc_vs_radar",
      severity: "medium",
      title: "Visible in organic search, low in weekly AI answers",
      detail: `Search Console recorded ${Math.round(gscClicks)} clicks (28d), but WhyIQ AI Radar measures ${snapshot.radar.visibilityPct}% weekly AI visibility (${snapshot.radar.visibleAnswers} of ${snapshot.radar.totalAnswers} answers).`,
      sources: ["Search Console", "AI Radar"],
      suggestedReportId: "citation_queue",
    });
  }

  // 3. GA4 vs. Store ground-truth orders (Shopify or WooCommerce)
  const storeOrders = shopifyOrders ?? wooOrders;
  const storeName = shopifyOrders !== null ? "Shopify" : "WooCommerce";
  const ga4OrderBaseline = ga4Purchases ?? ga4Conversions;
  if (storeOrders !== null && ga4OrderBaseline !== null && storeOrders > 0) {
    const gapPct = Math.abs(storeOrders - ga4OrderBaseline) / storeOrders;
    if (gapPct >= 0.2) {
      conflicts.push({
        id: "ga4_vs_store_orders",
        severity: "high",
        title: `GA4 under/over-counts ${storeName} orders by ${Math.round(gapPct * 100)}%`,
        detail: `${storeName} recorded ${Math.round(storeOrders)} orders (28d) vs. ${Math.round(ga4OrderBaseline)} in GA4. Cookie consent, ad blockers, or checkout redirects commonly create this gap.`,
        sources: ["Analytics (GA4)", storeName],
        suggestedReportId: "reconcile",
      });
    }
  }

  // 4. Clarity friction vs. Page Scanner behavioral simulation
  const frictionTotal = (deadClicks ?? 0) + (rageClicks ?? 0);
  if (frictionTotal > 0 && snapshot.scanner) {
    conflicts.push({
      id: "clarity_friction_detected",
      severity: frictionTotal >= 10 ? "high" : "medium",
      title: "Real interaction friction paired with page audit",
      detail: `Microsoft Clarity logged ${Math.round(deadClicks ?? 0)} dead-click and ${Math.round(rageClicks ?? 0)} rage-click sessions (3d). Review alongside Page Scanner clarity findings.`,
      sources: ["Microsoft Clarity", "Page Scanner"],
      suggestedReportId: "cro_queue",
    });
  }

  // 5. Merchant Center disapproved offers
  if (gmcDisapproved !== null && gmcDisapproved > 0) {
    conflicts.push({
      id: "gmc_disapproved_offers",
      severity: "high",
      title: `${Math.round(gmcDisapproved)} Merchant Center offers disapproved`,
      detail: "Disapproved offers can stall Shopping Graph visibility and Free Listings. Audit the Three-Way Match across feed, live PDP HTML, and JSON-LD Product/Offer schema.",
      sources: ["Google Merchant Center"],
      suggestedReportId: "ecom_pdp_truth",
    });
  }

  // 6. WooCommerce out-of-stock PDPs
  if (wooOos !== null && wooOos > 0) {
    conflicts.push({
      id: "woo_out_of_stock",
      severity: "medium",
      title: `${Math.round(wooOos)} out-of-stock WooCommerce SKUs sampled`,
      detail: "Check whether high-ranking or AI-cited product URLs are pointing shoppers to unavailable stock.",
      sources: ["WooCommerce"],
      suggestedReportId: "ecom_pdp_truth",
    });
  }

  return conflicts;
}
