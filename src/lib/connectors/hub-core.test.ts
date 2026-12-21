import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHmac, randomUUID } from "crypto";
import {
  deliverConnectionReport,
  rollbackConnectionDelivery,
} from "./adapters/delivery-adapters";
import { runConnectorSync } from "./adapters/read-adapters";
import { isSafeExternalHost } from "./detect-stack";
import {
  clearComposioCacheForTest,
  createComposioConnectLink,
  isComposioFallbackAllowed,
} from "./composio-broker";
import {
  buildClaudeCodeCommand,
  buildCursorDeepLink,
  buildVsCodeDeepLink,
} from "./connect-links";
import { getDirectOAuthStatusReport } from "./oauth-status";
import {
  buildOAuthTokenRequest,
  extractProviderTokenResponse,
  verifyShopifyCallbackHmac,
} from "./oauth-token-exchange";
import { createOnboardingPack, lookupOnboardingPack } from "./packs";
import {
  consumePendingOAuthState,
  createPendingOAuthState,
  eraseConnectorsForUser,
  listDomainBindings,
  readBindingSecretPayload,
  upsertConnectorCredential,
  upsertDomainBinding,
} from "./store";

const prevSecret = process.env.HUB_SECRET;
beforeAll(() => {
  process.env.HUB_SECRET = "vitest-mcp-hub-secret";
});
afterAll(() => {
  if (prevSecret === undefined) delete process.env.HUB_SECRET;
  else process.env.HUB_SECRET = prevSecret;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("mcp-hub connector read & delivery adapters", () => {
  it("syncs external WhyIQ AI Radar via JSON-RPC /api/mcp bearer token", async () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `rad-${randomUUID().slice(0, 6)}.example`;
    try {
      const cred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "radar",
        authTier: "byok_free",
        connMode: "byok",
        secretPayload: { apiKey: "wiq_tok_test_9999" },
        rawHintSource: "wiq_tok_test_9999",
      });
      const binding = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "radar",
        credentialId: cred.id,
        propertyId: domain,
        connMode: "byok",
      });
      const mockFetch = vi.fn().mockResolvedValue(
        jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          result: {
            structuredContent: {
              radar: { visibilityPct: 42, visibleAnswers: 10, totalAnswers: 24, topLoss: "Missing vs rival" },
            },
          },
        }),
      );
      const snap = await runConnectorSync(userId, binding, { fetchFn: mockFetch, force: true });
      expect(snap.status).toBe("ok");
      expect(snap.metrics.find((m) => m.key === "visibility_pct")?.numericValue).toBe(42);
    } finally {
      eraseConnectorsForUser(userId);
    }
  });

  it("parses real WhyIQ formatSiteOverview payload and retries locked domains with empty arguments", async () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `locked-${randomUUID().slice(0, 6)}.example`;
    try {
      const radarCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "radar",
        authTier: "byok_free",
        connMode: "oauth",
        secretPayload: { access_token: "wiq_oauth_test_1111" },
      });
      const radarBinding = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "radar",
        credentialId: radarCred.id,
        propertyId: domain,
        connMode: "oauth",
      });
      const scannerCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "scanner",
        authTier: "byok_free",
        connMode: "oauth",
        secretPayload: { access_token: "wiq_oauth_test_2222" },
      });
      const scannerBinding = upsertDomainBinding({
        ownerUserId: userId,
        domain: "my-site.example",
        connectorId: "scanner",
        credentialId: scannerCred.id,
        propertyId: "my-site.example",
        connMode: "oauth",
      });

      const realOverview = {
        jsonrpc: "2.0",
        id: 1,
        result: {
          structuredContent: {
            domain: "whyiq.ai",
            radar: {
              aiVisibilityPct: 67,
              counts: { visible: 16, cited: 9, mentioned: 7, answers: 24 },
              topRivals: [{ rival: "rival.example", lostQuestions: 5 }],
            },
            scanner: {
              ctaPullValue: 54,
              ctaPull: "54 / 100",
              clarityScore: 78,
              bounceRatePct: 41,
              aiRecommendationReadiness: { score: 82, grade: "B" },
            },
          },
        },
      };

      const radarFetch = vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse({
            jsonrpc: "2.0",
            id: 1,
            error: {
              message: `This MCP workspace is locked to whyiq.ai and cannot access or modify ${domain}.`,
            },
          }),
        )
        .mockResolvedValueOnce(jsonResponse(realOverview));

      const radarSnap = await runConnectorSync(userId, radarBinding, { fetchFn: radarFetch, force: true });
      expect(radarFetch).toHaveBeenCalledTimes(2);
      expect(JSON.parse(String(radarFetch.mock.calls[1][1].body)).params.arguments).toEqual({});
      expect(radarSnap.status).toBe("ok");
      expect(radarSnap.metrics.find((m) => m.key === "visibility_pct")?.numericValue).toBe(67);
      expect(radarSnap.metrics.find((m) => m.key === "visible_answers")?.numericValue).toBe(16);
      expect(radarSnap.metrics.find((m) => m.key === "total_answers")?.numericValue).toBe(24);
      expect(radarSnap.metrics.find((m) => m.key === "cited_answers")?.numericValue).toBe(9);
      expect(radarSnap.metrics.find((m) => m.key === "mentioned_answers")?.numericValue).toBe(7);
      expect(radarSnap.rawHighlights[0]).toContain("rival.example");

      const scanFetch = vi.fn().mockResolvedValueOnce(jsonResponse(realOverview));
      const scanSnap = await runConnectorSync(userId, scannerBinding, { fetchFn: scanFetch, force: true });
      expect(JSON.parse(String(scanFetch.mock.calls[0][1].body)).params.arguments).toEqual({});
      expect(scanSnap.status).toBe("ok");
      expect(scanSnap.metrics.find((m) => m.key === "cta_pull")?.value).toBe("54 / 100");
      expect(scanSnap.metrics.find((m) => m.key === "clarity_score")?.numericValue).toBe(78);
      expect(scanSnap.metrics.find((m) => m.key === "bounce_rate")?.numericValue).toBe(41);
      expect(scanSnap.metrics.find((m) => m.key === "ai_readiness_predicted")?.numericValue).toBe(82);
    } finally {
      eraseConnectorsForUser(userId);
    }
  });

  it("syncs Microsoft Clarity metrics cleanly with injected fetch", async () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `clr-${randomUUID().slice(0, 6)}.example`;
    try {
      const cred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "clarity",
        authTier: "byok_free",
        connMode: "byok",
        secretPayload: { apiKey: "clr_test_token_1234" },
      });
      const binding = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "clarity",
        credentialId: cred.id,
        propertyId: domain,
        connMode: "byok",
      });
      const mockFetch = vi.fn().mockResolvedValue(
        jsonResponse([
          { metricName: "DeadClickCount", information: [{ sessionsCount: 11 }] },
          { metricName: "ScrollDepth", information: [{ averageScrollDepth: 70 }] },
        ]),
      );
      const snap = await runConnectorSync(userId, binding, { fetchFn: mockFetch, force: true });
      expect(snap.status).toBe("ok");
      expect(snap.metrics.find((m) => m.key === "dead_clicks")?.numericValue).toBe(11);
    } finally {
      eraseConnectorsForUser(userId);
    }
  });

  it("blocks DataForSEO sync when manual hard cap is $0", async () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `dfs-${randomUUID().slice(0, 6)}.example`;
    try {
      const binding = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "dataforseo",
        propertyId: domain,
        connMode: "byok",
        monthlyCapCents: 0,
      });
      const mockFetch = vi.fn();
      const snap = await runConnectorSync(userId, binding, { fetchFn: mockFetch, force: true });
      expect(snap.status).toBe("error");
      expect(mockFetch).not.toHaveBeenCalled();
    } finally {
      eraseConnectorsForUser(userId);
    }
  });

  it("enforces Honesty Gate and supports local staging + Slack live rollback", async () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `slk-${randomUUID().slice(0, 6)}.example`;
    try {
      const blocked = await deliverConnectionReport({
        ownerUserId: userId,
        domain,
        deliveryConnectorId: "slack",
        reportId: "bluf",
        title: "Brief for [fill in: customer name]",
        summaryMarkdown: "Summary",
        dryRun: false,
      });
      expect(blocked.ok).toBe(false);
      expect(blocked.unresolvedPlaceholders).toContain("[fill in: customer name]");

      const staged = await deliverConnectionReport({
        ownerUserId: userId,
        domain,
        deliveryConnectorId: "webflow",
        reportId: "cro_queue",
        title: "Clean draft",
        summaryMarkdown: "Clean body",
        dryRun: false,
      });
      expect(staged.ok).toBe(true);
      expect(staged.ledgerId).toMatch(/^hfix_/);

      const undone = await rollbackConnectionDelivery(userId, staged.ledgerId!);
      expect(undone.ok).toBe(true);
      expect(undone.status).toBe("rolled_back");
    } finally {
      eraseConnectorsForUser(userId);
    }
  });

  it("enforces SSRF host checks and single-use OAuth pending states", () => {
    expect(isSafeExternalHost("localhost")).toBe(false);
    expect(isSafeExternalHost("127.0.0.1")).toBe(false);
    expect(isSafeExternalHost("169.254.169.254")).toBe(false);
    expect(isSafeExternalHost("my-site.example")).toBe(false);
    expect(isSafeExternalHost("evil.com@localhost")).toBe(false);
    expect(isSafeExternalHost("shop.example.com")).toBe(true);

    const state = createPendingOAuthState("woocommerce", "shop.example.com");
    expect(consumePendingOAuthState(state, "woocommerce", "other.example.com")).toBe(false);
    expect(consumePendingOAuthState(state, "woocommerce", "shop.example.com")).toBe(true);
    expect(consumePendingOAuthState(state, "woocommerce", "shop.example.com")).toBe(false);
  });

  it("uses proper auth headers for Klaviyo, Bing, and Ahrefs and blocks SSRF WooCommerce hosts", async () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `bp-${randomUUID().slice(0, 6)}.example`;
    try {
      // Klaviyo OAuth vs BYOK
      const klOauthCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "klaviyo",
        authTier: "byok_free",
        connMode: "oauth",
        secretPayload: { access_token: "kl_oauth_tok" },
      });
      const klOauthBind = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "klaviyo",
        credentialId: klOauthCred.id,
        propertyId: domain,
        connMode: "oauth",
      });
      const klFetch = vi.fn().mockImplementation(async () => jsonResponse({ data: [] }));
      await runConnectorSync(userId, klOauthBind, { fetchFn: klFetch, force: true });
      const klOauthHeaders = klFetch.mock.calls[0][1].headers as Record<string, string>;
      expect(klOauthHeaders.Authorization).toBe("Bearer kl_oauth_tok");
      expect(klOauthHeaders.revision).toBe("2025-01-15");

      const klKeyCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "klaviyo",
        authTier: "byok_free",
        connMode: "byok",
        secretPayload: { apiKey: "pk_test_1234" },
      });
      const klKeyBind = upsertDomainBinding({
        ownerUserId: userId,
        domain: `k2-${domain}`,
        connectorId: "klaviyo",
        credentialId: klKeyCred.id,
        propertyId: `k2-${domain}`,
        connMode: "byok",
      });
      await runConnectorSync(userId, klKeyBind, { fetchFn: klFetch, force: true });
      const klKeyHeaders = klFetch.mock.calls[1][1].headers as Record<string, string>;
      expect(klKeyHeaders.Authorization).toBe("Klaviyo-API-Key pk_test_1234");

      // Bing OAuth vs BYOK
      const bingOauthCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "bing",
        authTier: "byok_free",
        connMode: "oauth",
        secretPayload: { access_token: "bing_oauth_tok" },
      });
      const bingOauthBind = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "bing",
        credentialId: bingOauthCred.id,
        propertyId: `https://${domain}/`,
        connMode: "oauth",
      });
      const bingFetch = vi.fn().mockImplementation(async () => jsonResponse({ d: [] }));
      await runConnectorSync(userId, bingOauthBind, { fetchFn: bingFetch, force: true });
      expect(String(bingFetch.mock.calls[0][0])).not.toContain("apikey=");
      expect((bingFetch.mock.calls[0][1].headers as Record<string, string>).Authorization).toBe("Bearer bing_oauth_tok");

      const bingKeyCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "bing",
        authTier: "byok_free",
        connMode: "byok",
        secretPayload: { apiKey: "bing_key_5678" },
      });
      const bingKeyBind = upsertDomainBinding({
        ownerUserId: userId,
        domain: `b2-${domain}`,
        connectorId: "bing",
        credentialId: bingKeyCred.id,
        propertyId: `https://b2-${domain}/`,
        connMode: "byok",
      });
      await runConnectorSync(userId, bingKeyBind, { fetchFn: bingFetch, force: true });
      expect(String(bingFetch.mock.calls[1][0])).toContain("apikey=bing_key_5678");

      // Ahrefs API v3
      const ahCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "ahrefs",
        authTier: "byok_free",
        connMode: "oauth",
        secretPayload: { access_token: "ah_tok_999" },
      });
      const ahBind = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "ahrefs",
        credentialId: ahCred.id,
        propertyId: domain,
        connMode: "oauth",
      });
      const ahFetch = vi.fn().mockResolvedValueOnce(
        jsonResponse({ domain_rating: { domain_rating: 62, ahrefs_rank: 14200 } }),
      );
      const ahSnap = await runConnectorSync(userId, ahBind, { fetchFn: ahFetch, force: true });
      expect(ahSnap.status).toBe("ok");
      expect(ahSnap.metrics.find((m) => m.key === "domain_rating")?.numericValue).toBe(62);
      expect(ahSnap.metrics.find((m) => m.key === "ahrefs_rank")?.numericValue).toBe(14200);

      // WooCommerce SSRF block
      const wcCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "woocommerce",
        authTier: "byok_free",
        connMode: "byok",
        secretPayload: { apiKey: "ck_test:cs_test" },
      });
      const wcBind = upsertDomainBinding({
        ownerUserId: userId,
        domain: "127.0.0.1",
        connectorId: "woocommerce",
        credentialId: wcCred.id,
        propertyId: "127.0.0.1",
        connMode: "byok",
      });
      const wcFetch = vi.fn();
      const wcSnap = await runConnectorSync(userId, wcBind, { fetchFn: wcFetch, force: true });
      expect(wcSnap.status).toBe("error");
      expect(wcFetch).not.toHaveBeenCalled();
    } finally {
      eraseConnectorsForUser(userId);
    }
  });

  it("creates Composio managed auth links and proxies GSC sync with auth stripping", async () => {
    const prevKey = process.env.COMPOSIO_API_KEY;
    process.env.COMPOSIO_API_KEY = "comp_test_key_123";
    clearComposioCacheForTest();

    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `cp-${randomUUID().slice(0, 6)}.example`;
    try {
      const linkFetch = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ items: [] }))
        .mockResolvedValueOnce(jsonResponse({ auth_config: { id: "ac_gsc_123" } }))
        .mockResolvedValueOnce(
          jsonResponse({
            connected_account_id: "ca_test_999",
            redirect_url: "https://connect.composio.dev/link/ln_abc123",
          }),
        );
      const link = await createComposioConnectLink({
        userId: `${userId}:${domain}`,
        toolkitSlug: "google_search_console",
        callbackUrl: "http://localhost:3010/api/connections/oauth/composio/callback?state=s1",
        fetchFn: linkFetch,
      });
      expect(link?.connectedAccountId).toBe("ca_test_999");
      expect(link?.redirectUrl).toBe("https://connect.composio.dev/link/ln_abc123");
      const createCfgBody = JSON.parse(String(linkFetch.mock.calls[1][1].body)) as {
        toolkit: { slug: string };
        auth_config: { type: string };
      };
      expect(createCfgBody.toolkit.slug).toBe("google_search_console");
      expect(createCfgBody.auth_config.type).toBe("use_composio_managed_auth");

      const cred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "gsc",
        authTier: "google_bundle",
        connMode: "oauth",
        secretPayload: {
          broker: "composio",
          composio_account_id: "ca_test_999",
          composio_user_id: `${userId}:${domain}`,
          composio_toolkit: "google_search_console",
          access_token: "__composio_proxy__",
        },
      });
      const binding = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "gsc",
        credentialId: cred.id,
        propertyId: `sc-domain:${domain}`,
        connMode: "oauth",
      });
      const proxyFetch = vi.fn().mockResolvedValueOnce(
        jsonResponse({
          status: 200,
          data: { rows: [{ keys: ["example query"], clicks: 42, impressions: 500, ctr: 0.084, position: 3.2 }] },
        }),
      );
      const snap = await runConnectorSync(userId, binding, { fetchFn: proxyFetch, force: true });
      expect(snap.status).toBe("ok");
      expect(snap.metrics.find((m) => m.key === "clicks")?.numericValue).toBe(42);
      expect(snap.metrics.find((m) => m.key === "impressions")?.numericValue).toBe(500);
      expect(String(proxyFetch.mock.calls[0][0])).toBe("https://backend.composio.dev/api/v3/tools/execute/proxy");
      const reqHeaders = proxyFetch.mock.calls[0][1].headers as Record<string, string>;
      expect(reqHeaders["x-api-key"]).toBe("comp_test_key_123");
      const reqBody = JSON.parse(String(proxyFetch.mock.calls[0][1].body)) as {
        connected_account_id: string;
        user_id?: string;
        parameters?: Array<{ name: string; value: string; type: string }>;
      };
      expect(reqBody.connected_account_id).toBe("ca_test_999");
      expect(reqBody.user_id).toBe(`${userId}:${domain}`);
      expect((reqBody.parameters ?? []).every((p) => p.type === "header")).toBe(true);
      expect((reqBody.parameters ?? []).some((p) => p.name.toLowerCase() === "authorization")).toBe(false);
    } finally {
      eraseConnectorsForUser(userId);
      clearComposioCacheForTest();
      if (prevKey === undefined) delete process.env.COMPOSIO_API_KEY;
      else process.env.COMPOSIO_API_KEY = prevKey;
    }
  });

  it("auto-discovers GSC siteUrl, GA4 propertyId, and GMC accountId in one sync", async () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `shop.example`;
    try {
      // GSC placeholder auto-discovery
      const gscCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "gsc",
        authTier: "google_bundle",
        connMode: "oauth",
        secretPayload: { access_token: "g_tok_gsc" },
      });
      const gscBind = upsertDomainBinding({
        ownerUserId: userId,
        domain: "my-site.example",
        connectorId: "gsc",
        credentialId: gscCred.id,
        propertyId: "sc-domain:my-site.example",
        connMode: "oauth",
      });
      const gscFetch = vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse({
            siteEntry: [
              { siteUrl: "https://unverified.example/", permissionLevel: "siteUnverifiedUser" },
              { siteUrl: "https://www.shop.example/", permissionLevel: "siteOwner" },
            ],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({ rows: [{ keys: ["https://www.shop.example/"], clicks: 88, impressions: 1200, ctr: 0.073, position: 4.1 }] }),
        );
      const gscSnap = await runConnectorSync(userId, gscBind, { fetchFn: gscFetch, force: true });
      expect(gscSnap.status).toBe("ok");
      expect(gscSnap.metrics.find((m) => m.key === "clicks")?.numericValue).toBe(88);
      expect(listDomainBindings(userId, "my-site.example").find((b) => b.id === gscBind.id)?.propertyId).toBe(
        "https://www.shop.example/",
      );

      // GA4 numeric property auto-discovery
      const ga4Cred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "ga4",
        authTier: "google_bundle",
        connMode: "oauth",
        secretPayload: { access_token: "g_tok_ga4" },
      });
      const ga4Bind = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "ga4",
        credentialId: ga4Cred.id,
        propertyId: domain,
        connMode: "oauth",
      });
      const ga4Fetch = vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse({
            accountSummaries: [
              {
                propertySummaries: [
                  { property: "properties/111222333", displayName: "Other Site" },
                  { property: "properties/987654321", displayName: "Shop Example Store" },
                ],
              },
            ],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            rows: [
              { dimensionValues: [{ value: "google" }], metricValues: [{ value: "240" }, { value: "12" }] },
              { dimensionValues: [{ value: "chatgpt.com" }], metricValues: [{ value: "15" }, { value: "3" }] },
            ],
          }),
        );
      const ga4Snap = await runConnectorSync(userId, ga4Bind, { fetchFn: ga4Fetch, force: true });
      expect(ga4Snap.status).toBe("ok");
      expect(ga4Snap.metrics.find((m) => m.key === "sessions")?.numericValue).toBe(255);
      expect(ga4Snap.metrics.find((m) => m.key === "ai_sessions")?.numericValue).toBe(15);
      expect(listDomainBindings(userId, domain).find((b) => b.id === ga4Bind.id)?.propertyId).toBe("987654321");

      // GMC numeric account auto-discovery
      const gmcCred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "gmc",
        authTier: "google_bundle",
        connMode: "oauth",
        secretPayload: { access_token: "g_tok_gmc" },
      });
      const gmcBind = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "gmc",
        credentialId: gmcCred.id,
        propertyId: domain,
        connMode: "oauth",
      });
      const gmcFetch = vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse({
            accounts: [{ name: "accounts/555123", accountName: "shop.example Merchant" }],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({ products: [{ name: "p1" }, { name: "p2" }, { name: "p3" }] }),
        );
      const gmcSnap = await runConnectorSync(userId, gmcBind, { fetchFn: gmcFetch, force: true });
      expect(gmcSnap.status).toBe("ok");
      expect(gmcSnap.metrics.find((m) => m.key === "offers_sampled")?.numericValue).toBe(3);
      expect(listDomainBindings(userId, domain).find((b) => b.id === gmcBind.id)?.propertyId).toBe("555123");
    } finally {
      eraseConnectorsForUser(userId);
    }
  });

  it("creates and validates 72h Agency Client Onboarding Packs", () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const valid = createOnboardingPack({
      ownerUserId: userId,
      domain: "client-site.example",
      agencyName: "Northstar SEO",
      connectorIds: ["gsc", "ga4", "radar", "nonexistent_id"],
    });
    const found = lookupOnboardingPack(valid.token);
    expect(found.status).toBe("valid");
    expect(found.pack?.agencyName).toBe("Northstar SEO");
    expect(found.pack?.domain).toBe("client-site.example");
    expect(found.pack?.connectorIds).toEqual(["gsc", "ga4", "radar"]);

    expect(lookupOnboardingPack("does_not_exist").status).toBe("not_found");

    const expired = createOnboardingPack({
      ownerUserId: userId,
      domain: "expired.example",
      agencyName: "Northstar SEO",
      connectorIds: ["gsc"],
      ttlMs: -1000,
    });
    expect(lookupOnboardingPack(expired.token).status).toBe("expired");
  });

  it("queries GSC property-level totals (dimensions: []) over a complete 28d window with 2-3d lag", async () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `tot-${randomUUID().slice(0, 6)}.example`;
    try {
      const cred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "gsc",
        authTier: "google_bundle",
        connMode: "oauth",
        secretPayload: { access_token: "g_tok_totals" },
      });
      const binding = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "gsc",
        credentialId: cred.id,
        propertyId: `sc-domain:${domain}`,
        connMode: "oauth",
      });
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse({
            rows: [{ clicks: 312, impressions: 14500, ctr: 0.021517, position: 11.4 }],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            rows: [
              { keys: [`https://${domain}/`], clicks: 180, impressions: 4200, ctr: 0.0428, position: 6.2 },
            ],
          }),
        );

      const snap = await runConnectorSync(userId, binding, { fetchFn: mockFetch, force: true });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const totalsBody = JSON.parse(String(mockFetch.mock.calls[0][1].body)) as {
        dimensions: string[];
        type: string;
        startDate: string;
        endDate: string;
      };
      const pagesBody = JSON.parse(String(mockFetch.mock.calls[1][1].body)) as {
        dimensions: string[];
        rowLimit: number;
      };
      expect(totalsBody.dimensions).toEqual([]);
      expect(totalsBody.type).toBe("web");
      const daySpan =
        Math.round(
          (new Date(`${totalsBody.endDate}T00:00:00Z`).getTime() -
            new Date(`${totalsBody.startDate}T00:00:00Z`).getTime()) /
            86_400_000,
        ) + 1;
      expect(daySpan).toBe(28);
      expect(pagesBody.dimensions).toEqual(["page"]);
      expect(pagesBody.rowLimit).toBe(5);

      expect(snap.status).toBe("ok");
      expect(snap.metrics.find((m) => m.key === "clicks")?.numericValue).toBe(312);
      expect(snap.metrics.find((m) => m.key === "impressions")?.numericValue).toBe(14500);
      expect(snap.metrics.find((m) => m.key === "ctr")?.value).toBe("2.2%");
      expect(snap.metrics.find((m) => m.key === "position")?.value).toBe("11.4");
      expect(snap.rawHighlights[0]).toContain(`https://${domain}/`);
    } finally {
      eraseConnectorsForUser(userId);
    }
  });

  it("gates Composio fallback strictly behind ALLOW_COMPOSIO_FALLBACK=true", () => {
    const prevKey = process.env.COMPOSIO_API_KEY;
    const prevFlag = process.env.ALLOW_COMPOSIO_FALLBACK;
    try {
      process.env.COMPOSIO_API_KEY = "comp_test_key";
      delete process.env.ALLOW_COMPOSIO_FALLBACK;
      expect(isComposioFallbackAllowed()).toBe(false);

      process.env.ALLOW_COMPOSIO_FALLBACK = "false";
      expect(isComposioFallbackAllowed()).toBe(false);

      process.env.ALLOW_COMPOSIO_FALLBACK = "true";
      expect(isComposioFallbackAllowed()).toBe(true);

      delete process.env.COMPOSIO_API_KEY;
      expect(isComposioFallbackAllowed()).toBe(false);
    } finally {
      if (prevKey === undefined) delete process.env.COMPOSIO_API_KEY;
      else process.env.COMPOSIO_API_KEY = prevKey;
      if (prevFlag === undefined) delete process.env.ALLOW_COMPOSIO_FALLBACK;
      else process.env.ALLOW_COMPOSIO_FALLBACK = prevFlag;
    }
  });

  it("builds Basic Auth token exchange requests for Klaviyo and body auth otherwise", () => {
    const basicReq = buildOAuthTokenRequest({
      authMethod: "basic",
      clientId: "kl_id_123",
      clientSecret: "kl_sec_456",
      params: { grant_type: "authorization_code", code: "abc" },
    });
    expect(basicReq.headers.Authorization).toBe(
      `Basic ${Buffer.from("kl_id_123:kl_sec_456").toString("base64")}`,
    );
    expect(basicReq.body).not.toContain("client_id=");
    expect(basicReq.body).not.toContain("client_secret=");

    const bodyReq = buildOAuthTokenRequest({
      authMethod: "body",
      clientId: "gh_id_123",
      clientSecret: "gh_sec_456",
      params: { grant_type: "authorization_code", code: "xyz" },
    });
    expect(bodyReq.headers.Authorization).toBeUndefined();
    expect(bodyReq.body).toContain("client_id=gh_id_123");
    expect(bodyReq.body).toContain("client_secret=gh_sec_456");
  });

  it("verifies Shopify callback HMAC-SHA256 and rejects tampered queries or wrong secrets", () => {
    const secret = "shpss_test_secret";
    const basePairs = [
      ["code", "abc123"],
      ["shop", "acme.myshopify.com"],
      ["state", "deadbeef"],
      ["timestamp", "1700000000"],
    ];
    const msg = basePairs.map(([k, v]) => `${k}=${v}`).join("&");
    const validHmac = createHmac("sha256", secret).update(msg).digest("hex");

    const goodParams = new URLSearchParams([...basePairs, ["hmac", validHmac], ["signature", "ignored"]]);
    expect(verifyShopifyCallbackHmac(goodParams, secret)).toBe(true);

    const tamperedParams = new URLSearchParams([
      ["code", "tampered"],
      ["shop", "acme.myshopify.com"],
      ["state", "deadbeef"],
      ["timestamp", "1700000000"],
      ["hmac", validHmac],
    ]);
    expect(verifyShopifyCallbackHmac(tamperedParams, secret)).toBe(false);
    expect(verifyShopifyCallbackHmac(goodParams, "wrong_secret")).toBe(false);
    expect(verifyShopifyCallbackHmac(new URLSearchParams({ code: "abc" }), secret)).toBe(false);
  });

  it("extracts Slack v2 token responses with team.name and handles ok: false errors", () => {
    const okRes = extractProviderTokenResponse(
      "slack",
      {
        ok: true,
        access_token: "xoxb-test-token",
        team: { name: "WhyIQ Team" },
      },
      "Slack (example.com)",
    );
    expect(okRes).toEqual({
      ok: true,
      accessToken: "xoxb-test-token",
      accountLabel: "WhyIQ Team",
    });

    const errRes = extractProviderTokenResponse(
      "slack",
      { ok: false, error: "invalid_code" },
      "Slack (example.com)",
    );
    expect(errRes).toEqual({ ok: false, error: "invalid_code" });
  });

  it("persists refreshed Google access_token and expires_at into SQLite during sync", async () => {
    const userId = `u_${randomUUID().slice(0, 8)}`;
    const domain = `gref-${randomUUID().slice(0, 6)}.example`;
    const prevId = process.env.GSC_OAUTH_CLIENT_ID;
    const prevSec = process.env.GSC_OAUTH_CLIENT_SECRET;
    try {
      process.env.GSC_OAUTH_CLIENT_ID = "g_client_id_test";
      process.env.GSC_OAUTH_CLIENT_SECRET = "g_client_sec_test";
      const cred = upsertConnectorCredential({
        ownerUserId: userId,
        connectorId: "gsc",
        authTier: "google_bundle",
        connMode: "oauth",
        secretPayload: {
          access_token: "stale_token",
          refresh_token: "valid_refresh_token",
          expires_at: String(Date.now() - 10_000),
        },
      });
      const binding = upsertDomainBinding({
        ownerUserId: userId,
        domain,
        connectorId: "gsc",
        credentialId: cred.id,
        propertyId: `sc-domain:${domain}`,
        connMode: "oauth",
      });
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ access_token: "fresh_google_token", expires_in: 3600 }))
        .mockResolvedValueOnce(jsonResponse({ rows: [{ clicks: 12, impressions: 100, ctr: 0.12, position: 4.5 }] }))
        .mockResolvedValueOnce(jsonResponse({ rows: [] }));

      const snap = await runConnectorSync(userId, binding, { fetchFn: mockFetch, force: true });
      expect(snap.status).toBe("ok");
      const saved = readBindingSecretPayload(userId, binding.id);
      expect(saved?.access_token).toBe("fresh_google_token");
      expect(saved?.refresh_token).toBe("valid_refresh_token");
      expect(Number(saved?.expires_at)).toBeGreaterThan(Date.now() + 3_000_000);
    } finally {
      eraseConnectorsForUser(userId);
      if (prevId === undefined) delete process.env.GSC_OAUTH_CLIENT_ID;
      else process.env.GSC_OAUTH_CLIENT_ID = prevId;
      if (prevSec === undefined) delete process.env.GSC_OAUTH_CLIENT_SECRET;
      else process.env.GSC_OAUTH_CLIENT_SECRET = prevSec;
    }
  });

  it("reports direct OAuth readiness without leaking secret values", () => {
    const prevGhId = process.env.GITHUB_CLIENT_ID;
    const prevGhSec = process.env.GITHUB_CLIENT_SECRET;
    const prevCompKey = process.env.COMPOSIO_API_KEY;
    const prevCompFlag = process.env.ALLOW_COMPOSIO_FALLBACK;
    try {
      process.env.GITHUB_CLIENT_ID = "gh_id_super_secret";
      process.env.GITHUB_CLIENT_SECRET = "gh_sec_super_secret";
      process.env.COMPOSIO_API_KEY = "comp_key_super_secret";
      delete process.env.ALLOW_COMPOSIO_FALLBACK;
      delete process.env.KLAVIYO_CLIENT_ID;
      delete process.env.KLAVIYO_CLIENT_SECRET;

      const reportNoFallback = getDirectOAuthStatusReport("https://www.whyiq.ai");
      const serialized = JSON.stringify(reportNoFallback);
      expect(serialized).not.toContain("gh_sec_super_secret");
      expect(serialized).not.toContain("comp_key_super_secret");
      expect(reportNoFallback.providers.find((p) => p.provider === "github")?.mode).toBe("direct_whyiq");
      expect(reportNoFallback.providers.find((p) => p.provider === "klaviyo")?.mode).toBe("needs_credentials");

      process.env.ALLOW_COMPOSIO_FALLBACK = "true";
      const reportWithFallback = getDirectOAuthStatusReport("https://www.whyiq.ai");
      expect(reportWithFallback.providers.find((p) => p.provider === "klaviyo")?.mode).toBe("composio_fallback");
    } finally {
      if (prevGhId === undefined) delete process.env.GITHUB_CLIENT_ID;
      else process.env.GITHUB_CLIENT_ID = prevGhId;
      if (prevGhSec === undefined) delete process.env.GITHUB_CLIENT_SECRET;
      else process.env.GITHUB_CLIENT_SECRET = prevGhSec;
      if (prevCompKey === undefined) delete process.env.COMPOSIO_API_KEY;
      else process.env.COMPOSIO_API_KEY = prevCompKey;
      if (prevCompFlag === undefined) delete process.env.ALLOW_COMPOSIO_FALLBACK;
      else process.env.ALLOW_COMPOSIO_FALLBACK = prevCompFlag;
    }
  });

  it("builds valid Cursor, VS Code, and Claude Code MCP connect links", () => {
    const mcpUrl = "https://hub.whyiq.ai/api/mcp";

    const cursorHref = buildCursorDeepLink(mcpUrl);
    expect(cursorHref.startsWith("cursor://anysphere.cursor-deeplink/mcp/install?")).toBe(true);
    const cursorParams = new URL(cursorHref.replace("cursor://", "https://")).searchParams;
    expect(cursorParams.get("name")).toBe("whyiq-hub");
    const decodedCursor = JSON.parse(
      Buffer.from(cursorParams.get("config") ?? "", "base64").toString("utf8"),
    ) as { url: string };
    expect(decodedCursor).toEqual({ url: mcpUrl });

    const vscodeHref = buildVsCodeDeepLink(mcpUrl);
    expect(vscodeHref.startsWith("vscode:mcp/install?")).toBe(true);
    const vscodePayload = JSON.parse(
      decodeURIComponent(vscodeHref.slice("vscode:mcp/install?".length)),
    ) as { name: string; type: string; url: string };
    expect(vscodePayload).toEqual({ name: "whyiq-hub", type: "http", url: mcpUrl });

    expect(buildClaudeCodeCommand(mcpUrl)).toBe(
      "claude mcp add --transport http whyiq-hub https://hub.whyiq.ai/api/mcp",
    );
  });
});
