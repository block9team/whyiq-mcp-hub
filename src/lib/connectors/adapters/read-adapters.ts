// Real fetch-based read and connectivity adapters for WhyIQ's Connections Hub.
// Zero external SDK dependencies; never logs secrets or fabricates metrics.

import { isSafeExternalHost } from "../detect-stack";
import { OAUTH_PROVIDER_CONFIGS } from "../oauth-providers";
import { buildOAuthTokenRequest } from "../oauth-token-exchange";
import { createComposioProxyFetch, isComposioSecret } from "../composio-broker";
import { getConnectorManifest } from "../registry";
import {
  refundConnectorSpend,
  reserveConnectorSpend,
  settleConnectorSpend,
} from "../spend-guard";
import {
  listSyncSnapshotsForDomain,
  readBindingSecretPayload,
  stampBindingTestResult,
  updateBindingProperty,
  updateCredentialSecretPayload,
  upsertSyncSnapshot,
} from "../store";
import type {
  ConnectorBindingView,
  ConnectorMetricItem,
  ConnectorSyncSnapshotView,
} from "../types";

export type FetchLike = typeof fetch;

const TIMEOUT_MS = 8000;
const CLARITY_CACHE_MS = 3 * 60 * 60 * 1000; // 3 hours to protect Clarity's 10 req/day quota

function fmtDate(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function fmtNum(n: number): string {
  return Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "0";
}

function fmtMoney(n: number): string {
  return Number.isFinite(n) ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "$0.00";
}

function sanitizeErrorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? "Unknown error");
  return msg.replace(/\u2014/g, " - ").slice(0, 240);
}

function isPlaceholderSecret(secret: Record<string, string> | null): boolean {
  if (!secret) return true;
  if (secret.oauthState === "connected_placeholder") return true;
  return false;
}

async function fetchJson(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: unknown; text: string }> {
  const res = await fetchFn(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data, text };
}

async function refreshGoogleAccessToken(
  ownerUserId: string,
  binding: ConnectorBindingView,
  secret: Record<string, string>,
  fetchFn: FetchLike,
): Promise<string | null> {
  if (secret.broker === "composio") return "__composio_proxy__";
  if (secret.access_token && secret.expires_at) {
    const exp = Number(secret.expires_at);
    if (Number.isFinite(exp) && exp > Date.now() + 60_000) {
      return secret.access_token;
    }
  }
  const refreshToken = secret.refresh_token || "";
  const clientId = process.env.GSC_OAUTH_CLIENT_ID ?? process.env.GOOGLE_CLIENT_ID ?? "";
  const clientSecret = process.env.GSC_OAUTH_CLIENT_SECRET ?? process.env.GOOGLE_CLIENT_SECRET ?? "";
  if (!refreshToken || !clientId || !clientSecret) return secret.access_token || null;

  const res = await fetchJson(fetchFn, "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });
  if (!res.ok) return null;
  const obj = res.data as { access_token?: string; expires_in?: number } | null;
  const nextAccess = obj?.access_token?.trim() || "";
  if (!nextAccess) return null;
  if (binding.credentialId) {
    updateCredentialSecretPayload(ownerUserId, binding.credentialId, {
      ...secret,
      access_token: nextAccess,
      ...(typeof obj?.expires_in === "number" && Number.isFinite(obj.expires_in)
        ? { expires_at: String(Date.now() + obj.expires_in * 1000) }
        : {}),
    });
  }
  return nextAccess;
}

export async function refreshOAuthTokenIfNeeded(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  provider: string,
  fetchFn: FetchLike,
): Promise<string | null> {
  if (!stored) return null;
  if (stored.broker === "composio") return "__composio_proxy__";
  const accessToken = stored.access_token?.trim() || "";
  const expiresAt = stored.expires_at ? Number(stored.expires_at) : NaN;
  if (accessToken && (!Number.isFinite(expiresAt) || expiresAt > Date.now() + 60_000)) {
    return accessToken;
  }

  const refreshToken = stored.refresh_token?.trim() || "";
  if (!refreshToken) return accessToken || null;

  let tokenUrl = "";
  let headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  let bodyStr = "";

  if (provider === "whyiq") {
    const base = (stored.whyiq_base ?? process.env.WHYIQ_BASE_URL ?? "https://www.whyiq.ai").replace(/\/+$/, "");
    tokenUrl = `${base}/api/oauth/token`;
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    if (stored.client_id?.trim()) body.set("client_id", stored.client_id.trim());
    bodyStr = body.toString();
  } else {
    const cfg = OAUTH_PROVIDER_CONFIGS[provider];
    if (!cfg) return accessToken || null;
    const clientId = process.env[cfg.clientIdEnv]?.trim();
    const clientSecret = process.env[cfg.clientSecretEnv]?.trim();
    if (!clientId || !clientSecret) return accessToken || null;
    tokenUrl = cfg.tokenUrl;
    const built = buildOAuthTokenRequest({
      authMethod: cfg.tokenAuthMethod,
      clientId,
      clientSecret,
      params: {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      },
    });
    headers = built.headers;
    bodyStr = built.body;
  }

  try {
    const res = await fetchJson(fetchFn, tokenUrl, {
      method: "POST",
      headers,
      body: bodyStr,
    });
    if (!res.ok) return accessToken || null;
    const obj = (res.data ?? {}) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    const nextAccess = obj.access_token?.trim() || "";
    if (!nextAccess) return accessToken || null;
    if (binding.credentialId) {
      updateCredentialSecretPayload(ownerUserId, binding.credentialId, {
        ...stored,
        access_token: nextAccess,
        refresh_token: obj.refresh_token?.trim() || refreshToken,
        ...(obj.expires_in ? { expires_at: String(Date.now() + obj.expires_in * 1000) } : {}),
      });
    }
    return nextAccess;
  } catch {
    return accessToken || null;
  }
}

function getEffectiveGoogleSecret(
  connectorId: string,
  stored: Record<string, string> | null,
): Record<string, string> | null {
  if (stored && !isPlaceholderSecret(stored) && (stored.refresh_token || stored.access_token)) {
    return stored;
  }
  if (connectorId === "gsc" && process.env.GSC_REFRESH_TOKEN) {
    return { refresh_token: process.env.GSC_REFRESH_TOKEN };
  }
  return null;
}

function parseBasicCredentials(raw: string): { user: string; pass: string } | null {
  const idx = raw.indexOf(":");
  if (idx <= 0 || idx === raw.length - 1) return null;
  return { user: raw.slice(0, idx).trim(), pass: raw.slice(idx + 1).trim() };
}

function safeRecord(
  ownerUserId: string,
  binding: ConnectorBindingView,
  status: "ok" | "error" | "not_configured",
  summary: string,
  metrics: ConnectorMetricItem[] = [],
  rawHighlights: string[] = [],
  error: string | null = null,
): ConnectorSyncSnapshotView {
  stampBindingTestResult(ownerUserId, binding.id, status === "ok" ? "ok" : error ?? status, status === "ok");
  return upsertSyncSnapshot(ownerUserId, binding.domain, binding.connectorId, {
    bindingId: binding.id,
    status,
    summary,
    metrics,
    rawHighlights,
    error,
  });
}

async function discoverGscSiteUrl(
  domain: string,
  token: string,
  fetchFn: FetchLike,
): Promise<string | null> {
  const res = await fetchFn("https://www.googleapis.com/webmasters/v3/sites", {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const data = (await res.json().catch(() => null)) as {
    siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }>;
  } | null;
  const verified = (data?.siteEntry ?? []).filter(
    (s) => s.siteUrl && s.permissionLevel !== "siteUnverifiedUser",
  );
  if (verified.length === 0) return null;
  const d = domain.toLowerCase();
  const isPlaceholder = !d || d === "my-site.example";
  if (!isPlaceholder) {
    const exactDomain = verified.find((s) => s.siteUrl!.toLowerCase() === `sc-domain:${d}`);
    if (exactDomain?.siteUrl) return exactDomain.siteUrl;
    const exactHttps = verified.find((s) => {
      const u = s.siteUrl!.toLowerCase();
      return u === `https://${d}/` || u === `https://www.${d}/` || u === `https://${d}` || u === `https://www.${d}`;
    });
    if (exactHttps?.siteUrl) return exactHttps.siteUrl;
    const contains = verified.find((s) => s.siteUrl!.toLowerCase().includes(d));
    if (contains?.siteUrl) return contains.siteUrl;
  }
  return verified[0]!.siteUrl!;
}

async function discoverGa4Property(
  domain: string,
  token: string,
  fetchFn: FetchLike,
): Promise<{ ok: true; id: string; displayName: string } | { ok: false; scopeError?: boolean }> {
  const res = await fetchFn(
    "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=50",
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  ).catch(() => null);
  if (!res) return { ok: false };
  if (!res.ok) {
    if (res.status === 403) {
      const errText = await res.text().catch(() => "");
      if (/ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(errText)) {
        return { ok: false, scopeError: true };
      }
    }
    return { ok: false };
  }
  const data = (await res.json().catch(() => null)) as {
    accountSummaries?: Array<{
      propertySummaries?: Array<{ property?: string; displayName?: string }>;
    }>;
  } | null;
  const props: Array<{ id: string; displayName: string }> = [];
  for (const acct of data?.accountSummaries ?? []) {
    for (const p of acct.propertySummaries ?? []) {
      const id = (p.property ?? "").replace(/^properties\//, "").trim();
      if (/^\d+$/.test(id)) {
        props.push({ id, displayName: p.displayName?.trim() || `properties/${id}` });
      }
    }
  }
  if (props.length === 0) return { ok: false };
  const d = domain.toLowerCase();
  const baseLabel = d.split(".")[0] ?? "";
  if (d && d !== "my-site.example") {
    const matchDomain = props.find((p) => p.displayName.toLowerCase().includes(d));
    if (matchDomain) return { ok: true, ...matchDomain };
    if (baseLabel.length >= 3) {
      const matchBase = props.find((p) => p.displayName.toLowerCase().includes(baseLabel));
      if (matchBase) return { ok: true, ...matchBase };
    }
  }
  return { ok: true, ...props[0]! };
}

async function discoverGmcAccount(
  domain: string,
  token: string,
  fetchFn: FetchLike,
): Promise<{ id: string; accountName: string } | null> {
  const res = await fetchFn(
    "https://merchantapi.googleapis.com/accounts/v1beta/accounts?pageSize=20",
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  ).catch(() => null);
  if (!res || !res.ok) return null;
  const data = (await res.json().catch(() => null)) as {
    accounts?: Array<{ name?: string; accountId?: string; accountName?: string }>;
  } | null;
  const accounts: Array<{ id: string; accountName: string }> = [];
  for (const a of data?.accounts ?? []) {
    const id = (a.accountId ?? (a.name ?? "").replace(/^accounts\//, "")).trim();
    if (/^\d+$/.test(id)) {
      accounts.push({ id, accountName: a.accountName?.trim() || `accounts/${id}` });
    }
  }
  if (accounts.length === 0) return null;
  const d = domain.toLowerCase();
  if (d && d !== "my-site.example") {
    const match = accounts.find((a) => a.accountName.toLowerCase().includes(d));
    if (match) return match;
  }
  return accounts[0]!;
}

async function syncGsc(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const effective = getEffectiveGoogleSecret("gsc", stored);
  if (!effective) {
    return safeRecord(
      ownerUserId,
      binding,
      "not_configured",
      "Authorize Google OAuth to pull live Search Console metrics.",
      [],
      [],
      "Google OAuth token not connected yet.",
    );
  }
  const token = await refreshGoogleAccessToken(ownerUserId, binding, effective, fetchFn);
  if (!token) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      "Could not refresh Google Search Console access token.",
      [],
      [],
      "Token refresh failed. Re-authorize Google OAuth.",
    );
  }
  let siteUrl = binding.propertyId.startsWith("http") || binding.propertyId.startsWith("sc-domain:")
    ? binding.propertyId
    : `sc-domain:${binding.domain}`;
  const isPlaceholderSite =
    siteUrl === "sc-domain:my-site.example" || binding.propertyId === "my-site.example";
  if (isPlaceholderSite) {
    const discovered = await discoverGscSiteUrl(binding.domain, token, fetchFn);
    if (discovered) {
      siteUrl = discovered;
      updateBindingProperty(ownerUserId, binding.id, discovered, discovered);
    }
  }

  const startDate = fmtDate(-30);
  const endDate = fmtDate(-3);

  const queryGsc = (targetSite: string, payload: Record<string, unknown>) =>
    fetchJson(
      fetchFn,
      `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(targetSite)}/searchAnalytics/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          startDate,
          endDate,
          type: "web",
          ...payload,
        }),
      },
    );

  let res = await queryGsc(siteUrl, { dimensions: [] });
  if (!res.ok && (res.status === 403 || res.status === 404)) {
    const discovered = await discoverGscSiteUrl(binding.domain, token, fetchFn);
    if (discovered && discovered !== siteUrl) {
      siteUrl = discovered;
      updateBindingProperty(ownerUserId, binding.id, discovered, discovered);
      res = await queryGsc(siteUrl, { dimensions: [] });
    }
  }
  if (!res.ok) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      `Search Console API returned HTTP ${res.status}.`,
      [],
      [],
      `GSC HTTP ${res.status}: verify property ID (${siteUrl}) and scope.`,
    );
  }
  type GscRow = { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number };
  const body = (res.data ?? {}) as { rows?: GscRow[] };
  const totalsRows = body.rows ?? [];
  const hasPropertyTotal =
    totalsRows.length > 0 && !(totalsRows[0]?.keys && totalsRows[0].keys.length > 0);

  let totalClicks = 0;
  let totalImpressions = 0;
  let avgCtr = 0;
  let avgPos = 0;
  let highlightRows: GscRow[] = [];

  if (hasPropertyTotal) {
    const totalRow = totalsRows[0]!;
    totalClicks = totalRow.clicks ?? 0;
    totalImpressions = totalRow.impressions ?? 0;
    avgCtr =
      typeof totalRow.ctr === "number"
        ? totalRow.ctr * 100
        : totalImpressions > 0
          ? (totalClicks / totalImpressions) * 100
          : 0;
    avgPos = totalRow.position ?? 0;

    try {
      const pagesRes = await queryGsc(siteUrl, { dimensions: ["page"], rowLimit: 5 });
      if (pagesRes.ok) {
        const pagesBody = (pagesRes.data ?? {}) as { rows?: GscRow[] };
        highlightRows = pagesBody.rows ?? [];
      }
    } catch {
      highlightRows = [];
    }
  } else if (totalsRows.length > 0) {
    // Fallback when a caller or mock returns keyed page/query rows on the first call.
    totalClicks = totalsRows.reduce((s, r) => s + (r.clicks ?? 0), 0);
    totalImpressions = totalsRows.reduce((s, r) => s + (r.impressions ?? 0), 0);
    avgCtr = totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0;
    const weightedPosSum = totalsRows.reduce((s, r) => s + (r.position ?? 0) * (r.impressions ?? 0), 0);
    avgPos =
      totalImpressions > 0
        ? weightedPosSum / totalImpressions
        : totalsRows.reduce((s, r) => s + (r.position ?? 0), 0) / totalsRows.length;
    highlightRows = totalsRows.slice(0, 5);
  }

  const highlights = highlightRows.slice(0, 5).map((r) => {
    const page = r.keys?.[0] ?? "/";
    return `${page}: ${fmtNum(r.clicks ?? 0)} clicks, ${fmtNum(r.impressions ?? 0)} impr, pos ${(r.position ?? 0).toFixed(1)}`;
  });

  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `Last 28d (${startDate} to ${endDate}, complete window with 2-3d lag) across ${siteUrl}: ${fmtNum(totalClicks)} clicks and ${fmtNum(totalImpressions)} impressions (${avgCtr.toFixed(1)}% CTR).`,
    [
      { key: "clicks", label: "28d clicks", value: fmtNum(totalClicks), numericValue: totalClicks },
      { key: "impressions", label: "28d impressions", value: fmtNum(totalImpressions), numericValue: totalImpressions },
      { key: "ctr", label: "Avg CTR", value: `${avgCtr.toFixed(1)}%`, numericValue: avgCtr, unit: "%" },
      { key: "position", label: "Avg position", value: avgPos.toFixed(1), numericValue: avgPos },
    ],
    highlights,
  );
}

async function syncGa4(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const effective = getEffectiveGoogleSecret("ga4", stored);
  if (!effective) {
    return safeRecord(
      ownerUserId,
      binding,
      "not_configured",
      "Authorize Google OAuth to pull live GA4 sessions and conversions.",
      [],
      [],
      "Google OAuth token not connected yet.",
    );
  }
  const token = await refreshGoogleAccessToken(ownerUserId, binding, effective, fetchFn);
  if (!token) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      "Could not refresh Google Analytics access token.",
      [],
      [],
      "Token refresh failed. Re-authorize Google OAuth.",
    );
  }
  let propertyId = binding.propertyId.replace(/^properties\//, "").trim();
  if (!/^\d+$/.test(propertyId)) {
    const discovered = await discoverGa4Property(binding.domain, token, fetchFn);
    if (discovered.ok) {
      propertyId = discovered.id;
      updateBindingProperty(ownerUserId, binding.id, discovered.id, discovered.displayName);
    } else if (discovered.scopeError) {
      return safeRecord(
        ownerUserId,
        binding,
        "error",
        "Google Analytics permission was not granted on the Google consent screen. Re-authorize and tick the Analytics checkbox.",
        [],
        [],
        "Missing Google Analytics scope. Re-authorize and allow Analytics access.",
      );
    } else {
      return safeRecord(
        ownerUserId,
        binding,
        "not_configured",
        "No GA4 property was found on this Google account. Set a numeric GA4 Property ID in the Inspector drawer to sync.",
        [],
        [],
        "Numeric GA4 Property ID required.",
      );
    }
  }

  const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`;
  const res = await fetchJson(fetchFn, endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }],
      dimensions: [{ name: "sessionSource" }],
      metrics: [{ name: "sessions" }, { name: "conversions" }],
      limit: 50,
    }),
  });
  if (!res.ok) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      `GA4 Data API returned HTTP ${res.status}.`,
      [],
      [],
      `GA4 HTTP ${res.status}: confirm Property ID (${propertyId}) and analytics.readonly scope.`,
    );
  }

  const body = (res.data ?? {}) as {
    rows?: Array<{
      dimensionValues?: Array<{ value?: string }>;
      metricValues?: Array<{ value?: string }>;
    }>;
  };
  const aiRe = /(chatgpt|openai|perplexity|claude|gemini|copilot|bard)/i;
  let sessions = 0;
  let conversions = 0;
  let aiSessions = 0;
  for (const r of body.rows ?? []) {
    const src = r.dimensionValues?.[0]?.value ?? "";
    const s = Number(r.metricValues?.[0]?.value ?? 0) || 0;
    const c = Number(r.metricValues?.[1]?.value ?? 0) || 0;
    sessions += s;
    conversions += c;
    if (aiRe.test(src)) aiSessions += s;
  }

  const metrics: ConnectorMetricItem[] = [
    { key: "sessions", label: "28d sessions", value: fmtNum(sessions), numericValue: sessions },
    { key: "conversions", label: "28d conversions", value: fmtNum(conversions), numericValue: conversions },
    {
      key: "ai_sessions",
      label: "AI referrals",
      value: `at least ${fmtNum(aiSessions)}`,
      numericValue: aiSessions,
      note: "Privacy settings and in-app browsers strip referrers.",
    },
  ];
  const highlights: string[] = [
    `AI referrals reported conservatively as at least ${fmtNum(aiSessions)} sessions over the last 28 days.`,
  ];

  if (binding.enabledFeeds.includes("ga4_ecom")) {
    const ecomRes = await fetchJson(fetchFn, endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }],
        dimensions: [{ name: "eventName" }],
        metrics: [{ name: "eventCount" }],
        dimensionFilter: {
          filter: {
            fieldName: "eventName",
            inListFilter: { values: ["view_item", "add_to_cart", "begin_checkout", "purchase"] },
          },
        },
      }),
    });
    if (ecomRes.ok) {
      const ecomRows = ((ecomRes.data ?? {}) as { rows?: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }> }).rows ?? [];
      for (const er of ecomRows) {
        const ev = er.dimensionValues?.[0]?.value ?? "";
        const count = Number(er.metricValues?.[0]?.value ?? 0) || 0;
        if (ev === "purchase") {
          metrics.push({ key: "purchases", label: "GA4 purchases", value: fmtNum(count), numericValue: count });
        }
        highlights.push(`Ecommerce event ${ev}: ${fmtNum(count)}`);
      }
    }
  }

  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `Last 28d on GA4 property ${propertyId}: ${fmtNum(sessions)} sessions, ${fmtNum(conversions)} conversions, at least ${fmtNum(aiSessions)} AI referrals.`,
    metrics,
    highlights,
  );
}

async function syncGmc(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const effective = getEffectiveGoogleSecret("gmc", stored);
  if (!effective) {
    return safeRecord(
      ownerUserId,
      binding,
      "not_configured",
      "Authorize Google OAuth (Merchant Center scope) to inspect product diagnostics.",
      [],
      [],
      "Google Merchant Center OAuth token not connected yet.",
    );
  }
  const token = await refreshGoogleAccessToken(ownerUserId, binding, effective, fetchFn);
  if (!token) {
    return safeRecord(ownerUserId, binding, "error", "Could not refresh Google OAuth token.", [], [], "Token refresh failed.");
  }
  let accountId = binding.propertyId.replace(/^accounts\//, "").trim();
  if (!/^\d+$/.test(accountId)) {
    const discovered = await discoverGmcAccount(binding.domain, token, fetchFn);
    if (discovered) {
      accountId = discovered.id;
      updateBindingProperty(ownerUserId, binding.id, discovered.id, discovered.accountName);
    } else {
      return safeRecord(
        ownerUserId,
        binding,
        "not_configured",
        "No Merchant Center account was found on this Google account. Set your numeric Merchant Center Account ID in the Inspector drawer to sync.",
        [],
        [],
        "Numeric Merchant Center Account ID required.",
      );
    }
  }
  const endpoint = `https://merchantapi.googleapis.com/products/v1beta/accounts/${encodeURIComponent(accountId)}/products?pageSize=25`;
  const res = await fetchJson(fetchFn, endpoint, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      `Merchant API returned HTTP ${res.status}.`,
      [],
      [],
      `Merchant API HTTP ${res.status}: check account ID (${accountId}) and content scope.`,
    );
  }
  const products = ((res.data ?? {}) as {
    products?: Array<{
      productStatus?: {
        destinationStatuses?: Array<{ disapprovedCountries?: string[]; approvedCountries?: string[] }>;
        itemLevelIssues?: Array<{ description?: string; severity?: string }>;
      };
    }>;
  }).products ?? [];
  let disapproved = 0;
  let approved = 0;
  const issueNotes: string[] = [];
  for (const p of products) {
    const statuses = p.productStatus?.destinationStatuses ?? [];
    const hasDis = statuses.some((d) => (d.disapprovedCountries?.length ?? 0) > 0);
    if (hasDis) disapproved += 1;
    else approved += 1;
    for (const iss of p.productStatus?.itemLevelIssues ?? []) {
      if (iss.description && issueNotes.length < 5) issueNotes.push(iss.description);
    }
  }
  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `Sampled ${products.length} Merchant Center offers: ${approved} approved, ${disapproved} disapproved.`,
    [
      { key: "offers_sampled", label: "Offers sampled", value: fmtNum(products.length), numericValue: products.length },
      { key: "approved", label: "Approved", value: fmtNum(approved), numericValue: approved },
      { key: "disapproved", label: "Disapproved", value: fmtNum(disapproved), numericValue: disapproved },
    ],
    issueNotes,
  );
}

async function syncClarity(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
  force: boolean,
): Promise<ConnectorSyncSnapshotView> {
  const apiKey = stored?.apiKey?.trim() ?? "";
  if (!apiKey) {
    return safeRecord(ownerUserId, binding, "not_configured", "Paste a Microsoft Clarity Data Export token to sync.", [], [], "Missing API key.");
  }
  const existing = listSyncSnapshotsForDomain(ownerUserId, binding.domain)[binding.connectorId];
  if (!force && existing && existing.status === "ok" && Date.now() - existing.syncedAt < CLARITY_CACHE_MS) {
    return {
      ...existing,
      summary: `${existing.summary} (cached to preserve Clarity 10 req/day quota)`,
    };
  }
  const res = await fetchJson(
    fetchFn,
    "https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=3&dimension1=URL",
    { headers: { Authorization: `Bearer ${apiKey}` } },
  );
  if (!res.ok) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      `Clarity Data Export API returned HTTP ${res.status}.`,
      [],
      [],
      `Clarity HTTP ${res.status}: check Data Export token and 10 req/day quota.`,
    );
  }
  const items = Array.isArray(res.data) ? (res.data as Array<{ metricName?: string; information?: Array<Record<string, unknown>> }>) : [];
  let deadClicks = 0;
  let rageClicks = 0;
  let quickbacks = 0;
  let scrollDepthSum = 0;
  let scrollDepthCount = 0;
  for (const metric of items) {
    const name = (metric.metricName ?? "").toLowerCase();
    for (const row of metric.information ?? []) {
      if (name.includes("deadclick")) deadClicks += Number(row.sessionsCount ?? row.subTotal ?? 0) || 0;
      else if (name.includes("rageclick")) rageClicks += Number(row.sessionsCount ?? row.subTotal ?? 0) || 0;
      else if (name.includes("quickback")) quickbacks += Number(row.sessionsCount ?? row.subTotal ?? 0) || 0;
      else if (name.includes("scrolldepth")) {
        const val = Number(row.averageScrollDepth ?? row.subTotal ?? 0);
        if (Number.isFinite(val) && val > 0) {
          scrollDepthSum += val;
          scrollDepthCount += 1;
        }
      }
    }
  }
  const avgScroll = scrollDepthCount > 0 ? Math.round(scrollDepthSum / scrollDepthCount) : 0;
  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `Rolling 3-day Clarity window: ${fmtNum(deadClicks)} dead-click sessions, ${fmtNum(rageClicks)} rage-click sessions, ${fmtNum(quickbacks)} quickbacks.`,
    [
      { key: "dead_clicks", label: "Dead clicks", value: fmtNum(deadClicks), numericValue: deadClicks },
      { key: "rage_clicks", label: "Rage clicks", value: fmtNum(rageClicks), numericValue: rageClicks },
      { key: "quickbacks", label: "Quickbacks", value: fmtNum(quickbacks), numericValue: quickbacks },
      { key: "scroll_depth", label: "Avg scroll depth", value: `${avgScroll}%`, numericValue: avgScroll, unit: "%" },
    ],
  );
}

async function syncDataForSeo(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const estimatedCostCents = 2;
  const reservation = reserveConnectorSpend({
    ownerUserId,
    bindingId: binding.id,
    connectorId: binding.connectorId,
    estimatedCostCents,
    connMode: binding.connMode,
    operationKind: "serp_snapshot",
  });
  if (!reservation.allowed) {
    const capDollars = (binding.monthlyCapCents / 100).toFixed(0);
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      `Blocked by manual spend guard ($${capDollars}/mo hard cap reached).`,
      [],
      [],
      `Monthly hard spend cap reached ($${capDollars}/mo). Increase cap or switch to BYOK to run paid checks.`,
    );
  }

  let login = "";
  let password = "";
  if (binding.connMode === "byok" && stored?.apiKey) {
    const parsed = parseBasicCredentials(stored.apiKey);
    if (parsed) {
      login = parsed.user;
      password = parsed.pass;
    }
  } else {
    login = process.env.DATAFORSEO_LOGIN ?? "";
    password = process.env.DATAFORSEO_PASSWORD ?? "";
  }

  if (!login || !password) {
    if (reservation.ledgerId) refundConnectorSpend(reservation.ledgerId);
    return safeRecord(
      ownerUserId,
      binding,
      "not_configured",
      "Spend guard passed, but DataForSEO credentials are not configured in this environment. Refunded reserved pool credit.",
      [],
      [],
      "Set DATAFORSEO_LOGIN/DATAFORSEO_PASSWORD or connect a BYOK login:password key.",
    );
  }

  try {
    const basic = Buffer.from(`${login}:${password}`).toString("base64");
    const res = await fetchJson(fetchFn, "https://api.dataforseo.com/v3/serp/google/organic/live/regular", {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        {
          keyword: `site:${binding.domain}`,
          location_code: 2840,
          language_code: "en",
          depth: 10,
        },
      ]),
    });
    if (!res.ok) {
      if (reservation.ledgerId) refundConnectorSpend(reservation.ledgerId);
      return safeRecord(
        ownerUserId,
        binding,
        "error",
        `DataForSEO returned HTTP ${res.status}. Reserved credit refunded.`,
        [],
        [],
        `DataForSEO HTTP ${res.status}`,
      );
    }
    const payload = res.data as {
      tasks?: Array<{ cost?: number; result?: Array<{ items?: Array<{ title?: string; url?: string; rank_group?: number }> }> }>;
    } | null;
    const actualCostDollars = payload?.tasks?.[0]?.cost ?? 0;
    const actualCents = Math.max(0, Math.round(actualCostDollars * 100)) || estimatedCostCents;
    if (reservation.ledgerId) settleConnectorSpend(reservation.ledgerId, actualCents);

    const items = payload?.tasks?.[0]?.result?.[0]?.items ?? [];
    const highlights = items.slice(0, 5).map((it) => `#${it.rank_group ?? "?"} ${it.title ?? it.url ?? "Result"}`);
    return safeRecord(
      ownerUserId,
      binding,
      "ok",
      `Indexed SERP check for ${binding.domain}: ${items.length} organic results returned.`,
      [
        { key: "serp_results", label: "SERP results", value: fmtNum(items.length), numericValue: items.length },
        { key: "cost_cents", label: "Check cost", value: fmtMoney(actualCents / 100), numericValue: actualCents },
      ],
      highlights,
    );
  } catch (err) {
    if (reservation.ledgerId) refundConnectorSpend(reservation.ledgerId);
    return safeRecord(ownerUserId, binding, "error", "DataForSEO request failed. Reserved credit refunded.", [], [], sanitizeErrorText(err));
  }
}

async function syncBing(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const oauthToken = stored?.access_token
    ? await refreshOAuthTokenIfNeeded(ownerUserId, binding, stored, "bing", fetchFn)
    : null;
  const apiKey = oauthToken ? "" : stored?.apiKey?.trim() ?? "";
  if (!oauthToken && !apiKey) {
    return safeRecord(ownerUserId, binding, "not_configured", "Connect Bing OAuth or paste a Bing Webmaster API key to sync.", [], [], "Missing Bing credential.");
  }
  const siteUrl = binding.propertyId.startsWith("http") ? binding.propertyId : `https://${binding.domain}/`;
  const url = oauthToken
    ? `https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats?siteUrl=${encodeURIComponent(siteUrl)}`
    : `https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats?siteUrl=${encodeURIComponent(siteUrl)}&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetchJson(
    fetchFn,
    url,
    oauthToken ? { headers: { Authorization: `Bearer ${oauthToken}` } } : {},
  );
  if (!res.ok) {
    return safeRecord(ownerUserId, binding, "error", `Bing Webmaster API returned HTTP ${res.status}.`, [], [], `Bing HTTP ${res.status}`);
  }
  const rows = ((res.data ?? {}) as { d?: Array<{ Query?: string; Clicks?: number; Impressions?: number }> }).d ?? [];
  const clicks = rows.reduce((s, r) => s + (r.Clicks ?? 0), 0);
  const impr = rows.reduce((s, r) => s + (r.Impressions ?? 0), 0);
  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `Bing Webmaster stats for ${siteUrl}: ${fmtNum(clicks)} clicks, ${fmtNum(impr)} impressions across ${rows.length} queries.`,
    [
      { key: "clicks", label: "Bing clicks", value: fmtNum(clicks), numericValue: clicks },
      { key: "impressions", label: "Bing impressions", value: fmtNum(impr), numericValue: impr },
    ],
    rows.slice(0, 5).map((r) => `${r.Query ?? ""}: ${r.Clicks ?? 0} clicks`),
  );
}

async function syncPostHog(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const oauthToken = stored?.access_token
    ? await refreshOAuthTokenIfNeeded(ownerUserId, binding, stored, "posthog", fetchFn)
    : null;
  const token = oauthToken || stored?.apiKey?.trim() || "";
  if (!token) {
    return safeRecord(ownerUserId, binding, "not_configured", "Connect PostHog OAuth or paste a Personal API key (query:read) to sync.", [], [], "Missing PostHog credential.");
  }
  const host = binding.propertyId.trim().toLowerCase().startsWith("eu")
    ? "https://eu.posthog.com"
    : "https://us.posthog.com";
  const res = await fetchJson(fetchFn, `${host}/api/projects/@current/insights/?limit=5`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    return safeRecord(ownerUserId, binding, "error", `PostHog API returned HTTP ${res.status}.`, [], [], `PostHog HTTP ${res.status}`);
  }
  const results = ((res.data ?? {}) as { results?: Array<{ name?: string }> }).results ?? [];
  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `Connected to PostHog project. Found ${results.length} saved insights.`,
    [{ key: "insights", label: "Insights found", value: fmtNum(results.length), numericValue: results.length }],
    results.map((r) => r.name ?? "Untitled insight").slice(0, 5),
  );
}

async function syncAhrefs(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const oauthToken = stored?.access_token
    ? await refreshOAuthTokenIfNeeded(ownerUserId, binding, stored, "ahrefs", fetchFn)
    : null;
  const token = oauthToken || stored?.apiKey?.trim() || "";
  if (!token) {
    return safeRecord(ownerUserId, binding, "not_configured", "Connect Ahrefs OAuth or paste an Ahrefs API v3 key to sync.", [], [], "Missing Ahrefs credential.");
  }
  const endpoint = `https://api.ahrefs.com/v3/site-explorer/domain-rating?target=${encodeURIComponent(binding.domain)}&date=${encodeURIComponent(fmtDate(-1))}`;
  const res = await fetchJson(fetchFn, endpoint, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!res.ok) {
    return safeRecord(ownerUserId, binding, "error", `Ahrefs API returned HTTP ${res.status}.`, [], [], `Ahrefs HTTP ${res.status}`);
  }
  const drObj = ((res.data ?? {}) as { domain_rating?: { domain_rating?: number; ahrefs_rank?: number } }).domain_rating ?? {};
  const domainRating = typeof drObj.domain_rating === "number" ? drObj.domain_rating : null;
  const ahrefsRank = typeof drObj.ahrefs_rank === "number" ? drObj.ahrefs_rank : null;
  const metrics: ConnectorMetricItem[] = [];
  if (domainRating !== null) {
    metrics.push({ key: "domain_rating", label: "Domain Rating", value: String(Math.round(domainRating)), numericValue: domainRating });
  }
  if (ahrefsRank !== null) {
    metrics.push({ key: "ahrefs_rank", label: "Ahrefs Rank", value: fmtNum(ahrefsRank), numericValue: ahrefsRank });
  }
  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    domainRating !== null
      ? `Ahrefs Domain Rating for ${binding.domain}: DR ${Math.round(domainRating)}${ahrefsRank !== null ? ` (rank #${fmtNum(ahrefsRank)})` : ""}.`
      : `Connected to Ahrefs API v3 for ${binding.domain}.`,
    metrics,
  );
}

async function syncPlausible(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const apiKey = stored?.apiKey?.trim() ?? "";
  if (!apiKey) {
    return safeRecord(ownerUserId, binding, "not_configured", "Paste a Plausible Stats API v2 key to sync.", [], [], "Missing API key.");
  }
  const res = await fetchJson(fetchFn, "https://plausible.io/api/v2/query", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      site_id: binding.propertyId || binding.domain,
      metrics: ["visitors", "pageviews", "bounce_rate"],
      date_range: "30d",
    }),
  });
  if (!res.ok) {
    return safeRecord(ownerUserId, binding, "error", `Plausible API returned HTTP ${res.status}.`, [], [], `Plausible HTTP ${res.status}`);
  }
  const metricsArr = (((res.data ?? {}) as { results?: Array<{ metrics?: number[] }> }).results?.[0]?.metrics) ?? [];
  const visitors = Number(metricsArr[0] ?? 0) || 0;
  const pageviews = Number(metricsArr[1] ?? 0) || 0;
  const bounce = Number(metricsArr[2] ?? 0) || 0;
  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `Plausible 30d: ${fmtNum(visitors)} visitors, ${fmtNum(pageviews)} pageviews (${bounce.toFixed(1)}% bounce).`,
    [
      { key: "visitors", label: "30d visitors", value: fmtNum(visitors), numericValue: visitors },
      { key: "pageviews", label: "30d pageviews", value: fmtNum(pageviews), numericValue: pageviews },
      { key: "bounce_rate", label: "Bounce rate", value: `${bounce.toFixed(1)}%`, numericValue: bounce, unit: "%" },
    ],
  );
}

async function syncWooCommerce(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const apiKey = stored?.apiKey?.trim() ?? "";
  const creds = parseBasicCredentials(apiKey);
  if (!creds) {
    return safeRecord(
      ownerUserId,
      binding,
      "not_configured",
      "Provide WooCommerce REST keys formatted as consumer_key:consumer_secret.",
      [],
      [],
      "Expected consumer_key:consumer_secret format.",
    );
  }
  const host = binding.propertyId.replace(/^https?:\/\//, "").split("/")[0] || binding.domain;
  if (!isSafeExternalHost(host)) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      "Blocked unsafe or placeholder WooCommerce host.",
      [],
      [],
      "Invalid WooCommerce host.",
    );
  }
  const auth = Buffer.from(`${creds.user}:${creds.pass}`).toString("base64");
  const salesRes = await fetchJson(
    fetchFn,
    `https://${host}/wp-json/wc/v3/reports/sales?date_min=${fmtDate(-28)}&date_max=${fmtDate(-1)}`,
    { headers: { Authorization: `Basic ${auth}` } },
  );
  if (!salesRes.ok) {
    return safeRecord(ownerUserId, binding, "error", `WooCommerce API returned HTTP ${salesRes.status}.`, [], [], `WooCommerce HTTP ${salesRes.status}`);
  }
  const row = (Array.isArray(salesRes.data) ? salesRes.data[0] : salesRes.data) as {
    net_sales?: string;
    total_orders?: number;
    average_sales?: string;
  } | null;
  const netSales = Number(row?.net_sales ?? 0) || 0;
  const orders = Number(row?.total_orders ?? 0) || 0;
  const aov = orders > 0 ? netSales / orders : 0;

  let outOfStock = 0;
  if (binding.enabledFeeds.includes("wc_stock")) {
    const oosRes = await fetchJson(
      fetchFn,
      `https://${host}/wp-json/wc/v3/products?stock_status=outofstock&per_page=25`,
      { headers: { Authorization: `Basic ${auth}` } },
    );
    if (oosRes.ok && Array.isArray(oosRes.data)) {
      outOfStock = oosRes.data.length;
    }
  }

  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `WooCommerce 28d: ${fmtMoney(netSales)} net sales across ${fmtNum(orders)} orders (${outOfStock} out-of-stock SKUs sampled).`,
    [
      { key: "net_sales", label: "28d net sales", value: fmtMoney(netSales), numericValue: netSales },
      { key: "orders", label: "28d orders", value: fmtNum(orders), numericValue: orders },
      { key: "aov", label: "AOV", value: fmtMoney(aov), numericValue: aov },
      { key: "out_of_stock", label: "Out-of-stock SKUs", value: fmtNum(outOfStock), numericValue: outOfStock },
    ],
  );
}

async function syncKlaviyo(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const oauthToken = stored?.access_token
    ? await refreshOAuthTokenIfNeeded(ownerUserId, binding, stored, "klaviyo", fetchFn)
    : null;
  const apiKey = oauthToken ? "" : stored?.apiKey?.trim() ?? "";
  if (!oauthToken && !apiKey) {
    return safeRecord(ownerUserId, binding, "not_configured", "Connect Klaviyo OAuth or paste a read-only Private Key to sync.", [], [], "Missing Klaviyo credential.");
  }
  const authHeader = oauthToken ? `Bearer ${oauthToken}` : `Klaviyo-API-Key ${apiKey}`;
  const res = await fetchJson(fetchFn, "https://a.klaviyo.com/api/flows/", {
    headers: {
      Authorization: authHeader,
      revision: "2025-01-15",
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    return safeRecord(ownerUserId, binding, "error", `Klaviyo API returned HTTP ${res.status}.`, [], [], `Klaviyo HTTP ${res.status}`);
  }
  const flows = ((res.data ?? {}) as { data?: Array<{ attributes?: { name?: string; status?: string } }> }).data ?? [];
  const liveCount = flows.filter((f) => f.attributes?.status === "live").length;
  const abandonFlows = flows.filter((f) => /abandon|browse|cart/i.test(f.attributes?.name ?? ""));
  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `Klaviyo: ${liveCount} live flows (${abandonFlows.length} browse/cart abandonment flows detected).`,
    [
      { key: "live_flows", label: "Live flows", value: fmtNum(liveCount), numericValue: liveCount },
      { key: "abandon_flows", label: "Abandonment flows", value: fmtNum(abandonFlows.length), numericValue: abandonFlows.length },
    ],
    abandonFlows.slice(0, 5).map((f) => f.attributes?.name ?? "Flow"),
  );
}

async function syncShopify(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const token = stored?.access_token?.trim() || stored?.apiKey?.trim() || "";
  if (!token || isPlaceholderSecret(stored)) {
    return safeRecord(
      ownerUserId,
      binding,
      "not_configured",
      "Connect a Shopify Admin access token to pull aggregate ShopifyQL sales and orders.",
      [],
      [],
      "Shopify Admin access token not connected yet.",
    );
  }
  const shop = binding.propertyId.includes(".myshopify.com")
    ? binding.propertyId
    : `${binding.domain}`;
  if (!isSafeExternalHost(shop)) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      "Blocked unsafe or placeholder Shopify shop host.",
      [],
      [],
      "Invalid Shopify shop host.",
    );
  }
  const res = await fetchJson(fetchFn, `https://${shop}/admin/api/2025-10/graphql.json`, {
    method: "POST",
    headers: {
      "X-Shopify-Access-Token": token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: `{ shopifyqlQuery(query: "FROM sales SHOW total_sales, orders, average_order_value SINCE -28d") { tableData { rows } parseErrors { message } } }`,
    }),
  });
  if (!res.ok) {
    return safeRecord(ownerUserId, binding, "error", `Shopify GraphQL returned HTTP ${res.status}.`, [], [], `Shopify HTTP ${res.status}`);
  }
  const row = (((res.data ?? {}) as { data?: { shopifyqlQuery?: { tableData?: { rows?: unknown[][] } } } }).data?.shopifyqlQuery?.tableData?.rows?.[0]) ?? [];
  const totalSales = Number(row[0] ?? 0) || 0;
  const orders = Number(row[1] ?? 0) || 0;
  const aov = Number(row[2] ?? (orders > 0 ? totalSales / orders : 0)) || 0;
  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `ShopifyQL 28d: ${fmtMoney(totalSales)} sales across ${fmtNum(orders)} orders (${fmtMoney(aov)} AOV).`,
    [
      { key: "total_sales", label: "28d sales", value: fmtMoney(totalSales), numericValue: totalSales },
      { key: "orders", label: "28d orders", value: fmtNum(orders), numericValue: orders },
      { key: "aov", label: "AOV", value: fmtMoney(aov), numericValue: aov },
    ],
  );
}

async function callWhyIqOverview(
  mcpUrl: string,
  token: string,
  args: Record<string, unknown>,
  fetchFn: FetchLike,
): Promise<{
  httpStatus: number;
  structured: Record<string, unknown>;
  rpcError: string | null;
}> {
  const res = await fetchFn(mcpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "whyiq_get_site_overview",
        arguments: args,
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    return { httpStatus: res.status, structured: {}, rpcError: null };
  }
  const rpc = (await res.json()) as {
    result?: { structuredContent?: Record<string, unknown>; content?: Array<{ text?: string }> };
    error?: { message?: string };
  };
  return {
    httpStatus: res.status,
    structured: rpc.result?.structuredContent ?? {},
    rpcError: rpc.error?.message ?? null,
  };
}

function parseLeadingInt(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return Math.round(val);
  if (typeof val === "string") {
    const m = val.trim().match(/^(-?\d+(?:\.\d+)?)/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) return Math.round(n);
    }
  }
  return null;
}

async function syncWhyIqExternal(
  ownerUserId: string,
  binding: ConnectorBindingView,
  stored: Record<string, string> | null,
  fetchFn: FetchLike,
): Promise<ConnectorSyncSnapshotView> {
  const oauthToken = stored?.access_token
    ? await refreshOAuthTokenIfNeeded(ownerUserId, binding, stored, "whyiq", fetchFn)
    : null;
  const token = oauthToken || stored?.apiKey?.trim() || "";
  if (!token) {
    return safeRecord(
      ownerUserId,
      binding,
      "not_configured",
      `Paste a WhyIQ Personal MCP Token to pull ${binding.connectorId === "radar" ? "weekly AI visibility" : "Page Scanner CTA Pull"} from WhyIQ.`,
      [],
      [],
      "WhyIQ MCP token not configured yet.",
    );
  }
  const mcpUrl = (process.env.WHYIQ_MCP_URL ?? "https://www.whyiq.ai/api/mcp").trim();
  const useEmptyArgs = !binding.domain || binding.domain === "my-site.example";
  let call = await callWhyIqOverview(
    mcpUrl,
    token,
    useEmptyArgs ? {} : { domain: binding.domain },
    fetchFn,
  );
  if (!useEmptyArgs && call.httpStatus >= 200 && call.httpStatus < 300 && call.rpcError && /locked to|cannot access/i.test(call.rpcError)) {
    call = await callWhyIqOverview(mcpUrl, token, {}, fetchFn);
  }
  if (call.httpStatus < 200 || call.httpStatus >= 300) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      `WhyIQ MCP endpoint returned HTTP ${call.httpStatus}.`,
      [],
      [],
      `WhyIQ MCP HTTP ${call.httpStatus}: check token and domain access.`,
    );
  }
  if (call.rpcError) {
    return safeRecord(ownerUserId, binding, "error", "WhyIQ MCP returned an error.", [], [], sanitizeErrorText(call.rpcError));
  }
  const structured = call.structured;
  const effectiveDomain =
    typeof structured.domain === "string" && structured.domain.trim()
      ? structured.domain.trim()
      : binding.domain;

  if (binding.connectorId === "radar") {
    const radar = (structured.radar ?? {}) as {
      aiVisibilityPct?: number | null;
      visibilityPct?: number | null;
      counts?: { visible?: number; cited?: number; mentioned?: number; answers?: number };
      visibleAnswers?: number;
      totalAnswers?: number;
      topRivals?: Array<{ rival?: string; lostQuestions?: number }>;
      topLoss?: string;
    };
    const pct =
      typeof radar.aiVisibilityPct === "number"
        ? Math.round(radar.aiVisibilityPct)
        : typeof radar.visibilityPct === "number"
          ? Math.round(radar.visibilityPct)
          : null;
    if (pct === null) {
      return safeRecord(ownerUserId, binding, "ok", `Connected to WhyIQ MCP for ${effectiveDomain}. No weekly AI Radar scan found yet.`);
    }
    const vis = Number(radar.counts?.visible ?? radar.visibleAnswers ?? 0) || 0;
    const tot = Number(radar.counts?.answers ?? radar.totalAnswers ?? 0) || 0;
    const cited = typeof radar.counts?.cited === "number" ? radar.counts.cited : null;
    const mentioned = typeof radar.counts?.mentioned === "number" ? radar.counts.mentioned : null;
    const firstRival = radar.topRivals?.[0];
    const highlights: string[] = [];
    if (firstRival?.rival) {
      const lostCount = Number(firstRival.lostQuestions ?? 0) || 0;
      highlights.push(`Top rival: ${firstRival.rival}${lostCount > 0 ? ` (${lostCount} missed questions)` : ""}`);
    } else if (radar.topLoss) {
      highlights.push(radar.topLoss);
    }
    const metrics: ConnectorMetricItem[] = [
      { key: "visibility_pct", label: "Weekly AI visibility", value: `${pct}%`, numericValue: pct, unit: "%" },
      { key: "visible_answers", label: "Visible answers", value: String(vis), numericValue: vis },
      { key: "total_answers", label: "Total answers", value: String(tot), numericValue: tot },
    ];
    if (cited !== null) {
      metrics.push({ key: "cited_answers", label: "Cited (linked)", value: String(cited), numericValue: cited });
    }
    if (mentioned !== null) {
      metrics.push({ key: "mentioned_answers", label: "Mentioned (named)", value: String(mentioned), numericValue: mentioned });
    }
    return safeRecord(
      ownerUserId,
      binding,
      "ok",
      `WhyIQ AI Radar (weekly measured, never real-time): ${pct}% visibility (${vis} of ${tot} answers).`,
      metrics,
      highlights,
    );
  }

  const scan = (structured.scanner ?? structured.scan ?? {}) as {
    ctaPullValue?: number | null;
    ctaPull?: number | string | null;
    clarityScore?: number | null;
    score?: number | null;
    bounceRatePct?: number | null;
    aiRecommendationReadiness?: { score?: number | null; grade?: string | null } | null;
    topIssue?: string;
  };
  const ctaPull =
    typeof scan.ctaPullValue === "number" && Number.isFinite(scan.ctaPullValue)
      ? Math.round(scan.ctaPullValue)
      : parseLeadingInt(scan.ctaPull);
  const clarity =
    typeof scan.clarityScore === "number" && Number.isFinite(scan.clarityScore)
      ? Math.round(scan.clarityScore)
      : typeof scan.score === "number" && Number.isFinite(scan.score)
        ? Math.round(scan.score)
        : null;
  const bounce =
    typeof scan.bounceRatePct === "number" && Number.isFinite(scan.bounceRatePct)
      ? Math.round(scan.bounceRatePct)
      : null;
  const readiness =
    typeof scan.aiRecommendationReadiness?.score === "number" && Number.isFinite(scan.aiRecommendationReadiness.score)
      ? Math.round(scan.aiRecommendationReadiness.score)
      : null;
  if (ctaPull === null) {
    return safeRecord(ownerUserId, binding, "ok", `Connected to WhyIQ MCP for ${effectiveDomain}. No completed Page Scanner audit found yet.`);
  }
  const metrics: ConnectorMetricItem[] = [
    { key: "cta_pull", label: "CTA Pull", value: `${ctaPull} / 100`, numericValue: ctaPull },
  ];
  if (clarity !== null) {
    metrics.push({ key: "clarity_score", label: "Clarity", value: String(clarity), numericValue: clarity });
  }
  if (bounce !== null) {
    metrics.push({ key: "bounce_rate", label: "Simulated bounce", value: `${bounce}%`, numericValue: bounce, unit: "%" });
  }
  if (readiness !== null) {
    metrics.push({ key: "ai_readiness_predicted", label: "On-page AI readiness", value: `${readiness} / 100`, numericValue: readiness });
  }
  return safeRecord(
    ownerUserId,
    binding,
    "ok",
    `WhyIQ Page Scanner (50-buyer behavioral simulation prediction): CTA Pull ${ctaPull} / 100${clarity !== null ? `, Clarity ${clarity}` : ""}.`,
    metrics,
    scan.topIssue ? [scan.topIssue] : [],
  );
}

export async function runConnectorSync(
  ownerUserId: string,
  binding: ConnectorBindingView,
  opts: { fetchFn?: FetchLike; force?: boolean } = {},
): Promise<ConnectorSyncSnapshotView> {
  const fetchFn = opts.fetchFn ?? fetch;
  const manifest = getConnectorManifest(binding.connectorId);
  if (!manifest) {
    return safeRecord(ownerUserId, binding, "error", "Unknown connector.", [], [], "Unknown connector.");
  }
  if (manifest.authTier === "built_in") {
    return upsertSyncSnapshot(ownerUserId, binding.domain, binding.connectorId, {
      bindingId: binding.id,
      status: "ok",
      summary: "Built-in manual draft workflow (no external API calls).",
    });
  }

  const stored = readBindingSecretPayload(ownerUserId, binding.id);
  const effectiveFetch: FetchLike = isComposioSecret(stored)
    ? createComposioProxyFetch({
        connectedAccountId: stored!.composio_account_id!,
        userId: stored!.composio_user_id,
        baseFetch: fetchFn,
      })
    : fetchFn;
  try {
    switch (binding.connectorId) {
      case "radar":
      case "scanner":
        return await syncWhyIqExternal(ownerUserId, binding, stored, effectiveFetch);
      case "gsc":
        return await syncGsc(ownerUserId, binding, stored, effectiveFetch);
      case "ga4":
        return await syncGa4(ownerUserId, binding, stored, effectiveFetch);
      case "gmc":
        return await syncGmc(ownerUserId, binding, stored, effectiveFetch);
      case "clarity":
        return await syncClarity(ownerUserId, binding, stored, effectiveFetch, Boolean(opts.force));
      case "dataforseo":
        return await syncDataForSeo(ownerUserId, binding, stored, effectiveFetch);
      case "bing":
        return await syncBing(ownerUserId, binding, stored, effectiveFetch);
      case "ahrefs":
        return await syncAhrefs(ownerUserId, binding, stored, effectiveFetch);
      case "posthog":
        return await syncPostHog(ownerUserId, binding, stored, effectiveFetch);
      case "plausible":
        return await syncPlausible(ownerUserId, binding, stored, effectiveFetch);
      case "woocommerce":
        return await syncWooCommerce(ownerUserId, binding, stored, effectiveFetch);
      case "klaviyo":
        return await syncKlaviyo(ownerUserId, binding, stored, effectiveFetch);
      case "shopify":
        return await syncShopify(ownerUserId, binding, stored, effectiveFetch);
      default: {
        const hasRealSecret = Boolean(stored && !isPlaceholderSecret(stored));
        return safeRecord(
          ownerUserId,
          binding,
          hasRealSecret ? "ok" : "not_configured",
          hasRealSecret
            ? `${manifest.name} credential stored encrypted and ready for draft-only staging.`
            : `${manifest.name} uses staged sandbox mode until a live provider token is connected.`,
        );
      }
    }
  } catch (err) {
    return safeRecord(
      ownerUserId,
      binding,
      "error",
      `Failed to sync ${manifest.name}.`,
      [],
      [],
      sanitizeErrorText(err),
    );
  }
}

export async function runConnectorTest(
  ownerUserId: string,
  binding: ConnectorBindingView,
  fetchFn: FetchLike = fetch,
): Promise<{ ok: boolean; status: string; message: string; latencyMs: number }> {
  const started = Date.now();
  const snap = await runConnectorSync(ownerUserId, binding, { fetchFn, force: true });
  return {
    ok: snap.status === "ok",
    status: snap.status,
    message: snap.error ? `${snap.summary} (${snap.error})` : snap.summary,
    latencyMs: Math.max(8, Date.now() - started),
  };
}
