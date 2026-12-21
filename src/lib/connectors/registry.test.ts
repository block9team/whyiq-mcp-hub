import { describe, expect, it } from "vitest";
import { CONNECTOR_MANIFESTS, REPORT_MANIFESTS } from "./registry";
import { fingerprintHtmlAndHeaders, isBlockedHostname, isPrivateOrReservedIp } from "./detect-stack";
import { reconcileDomainTruth } from "./reconcile";
import { computeAllConnectionReports } from "./reports";

describe("mcp-hub registry, detection, and reports", () => {
  it("contains 24 connectors (14 inputs including external WhyIQ MCP + 10 delivery) and 9 reports", () => {
    expect(CONNECTOR_MANIFESTS).toHaveLength(24);
    expect(CONNECTOR_MANIFESTS.filter((c) => c.stackRole === "input")).toHaveLength(14);
    expect(CONNECTOR_MANIFESTS.filter((c) => c.stackRole === "delivery")).toHaveLength(10);
    expect(REPORT_MANIFESTS).toHaveLength(9);

    const radar = CONNECTOR_MANIFESTS.find((c) => c.id === "radar")!;
    const scanner = CONNECTOR_MANIFESTS.find((c) => c.id === "scanner")!;
    expect(radar.authTier).toBe("byok_free");
    expect(scanner.authTier).toBe("byok_free");
    expect(radar.subGroup).toBe("AI Visibility & Page CRO");
    expect(radar.primaryAuthKind).toBe("oauth_1click");
    expect(radar.oneClickStartPath).toBe("/api/connections/oauth/whyiq/start");

    expect(CONNECTOR_MANIFESTS.filter((c) => c.primaryAuthKind === "oauth_1click")).toHaveLength(16);
    expect(CONNECTOR_MANIFESTS.filter((c) => c.primaryAuthKind === "browser_approve_1click")).toHaveLength(2);
    expect(CONNECTOR_MANIFESTS.filter((c) => c.primaryAuthKind === "managed_1click")).toHaveLength(2);
    expect(CONNECTOR_MANIFESTS.filter((c) => c.primaryAuthKind === "key_only")).toHaveLength(3);
    expect(CONNECTOR_MANIFESTS.filter((c) => c.primaryAuthKind === "built_in")).toHaveLength(1);

    const validTiers = new Set(["free", "free_tier", "paid_vendor", "starter_pool", "built_in"]);
    for (const c of CONNECTOR_MANIFESTS) {
      expect(c.costLabel).not.toContain("$0");
      expect(validTiers.has(c.vendorPricingTier)).toBe(true);
    }
  });

  it("blocks private hosts and fingerprints ecommerce/analytics tags", () => {
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isBlockedHostname("localhost")).toBe(true);
    const ids = fingerprintHtmlAndHeaders(
      `<link href="/wp-content/plugins/woocommerce/a.css"/><script src="https://static.klaviyo.com/onsite/js/klaviyo.js"></script>`,
      {},
    ).map((s) => s.connectorId);
    expect(ids).toEqual(expect.arrayContaining(["woocommerce", "klaviyo"]));
  });

  it("reconciles conflicts and generates all 9 reports with zero em dashes", () => {
    const conflicts = reconcileDomainTruth({
      domain: "shop.example",
      snapshot: {
        domain: "shop.example",
        hasAnyScanData: true,
        radar: { tenantId: "external_mcp", domain: "shop.example", visibilityPct: 15, totalAnswers: 20, visibleAnswers: 3, engineBreakdown: [], topLoss: null, lastScanAt: Date.now() },
        scanner: { scanId: "external_mcp", url: "https://shop.example/", ctaPull: 40, clarityScore: 60, topIssue: null, completedAt: Date.now() },
        gscClicksLabel: null,
        ga4SignupsLabel: null,
        ga4AiReferralLabel: null,
        ledger: [],
      },
      syncedSnapshots: {
        gsc: { bindingId: "b1", connectorId: "gsc", domain: "shop.example", status: "ok", summary: "100 clicks", metrics: [{ key: "clicks", label: "28d clicks", value: "100", numericValue: 100 }], rawHighlights: [], syncedAt: Date.now(), error: null },
      },
      bindings: [],
    });
    expect(conflicts.map((c) => c.id)).toEqual(expect.arrayContaining(["gsc_vs_cta_pull", "gsc_vs_radar"]));
    const reports = computeAllConnectionReports({
      domain: "shop.example",
      snapshot: { domain: "shop.example", hasAnyScanData: false, radar: null, scanner: null, gscClicksLabel: null, ga4SignupsLabel: null, ga4AiReferralLabel: null, ledger: [] },
      syncedSnapshots: {},
      bindings: [],
      conflicts,
    });
    expect(Object.keys(reports)).toHaveLength(9);
    expect(JSON.stringify(reports)).not.toContain("\u2014");
  });
});
