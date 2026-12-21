"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Unplug,
  X,
} from "lucide-react";
import { CONNECTOR_LOGOS, HOST_LOGOS } from "./connector-logos";
import { ConnectAiModal, type AiClientTab } from "./connect-ai-modal";
import { ClientPackModal } from "./client-pack-modal";
import { HubSidebar, type HubViewId } from "./hub-sidebar";
import { CommandSearchModal } from "./command-search-modal";
import { ConnectionsCatalogView } from "./connections-catalog-view";
import type {
  ComputedReportView,
  ConnectionInviteView,
  ConnectorBindingView,
  ConnectorConnMode,
  ConnectorManifest,
  ConnectorSyncSnapshotView,
  CrossSourceConflict,
  DeliveryDryRunResult,
  LiveTruthSnapshot,
  MonthlySpendSummary,
  ReportManifest,
} from "@/lib/connectors/types";

type HostKey = "claude" | "chatgpt" | "antigravity" | "cursor" | "chrome";

interface ConnectionsHubPayload {
  domain: string;
  registry: readonly ConnectorManifest[];
  reports: readonly ReportManifest[];
  bindings: ConnectorBindingView[];
  spendSummary: MonthlySpendSummary;
  invites: ConnectionInviteView[];
  snapshot: LiveTruthSnapshot;
  snapshots?: Record<string, ConnectorSyncSnapshotView>;
  conflicts?: CrossSourceConflict[];
  computedReports?: Record<string, ComputedReportView>;
}

interface AskResponse {
  mode: "llm" | "grounded_fallback";
  modelLabel: string;
  sourcesFused: string[];
  answer: string;
  handoffPrompt: string;
  host: string;
}

const HOST_META: Record<HostKey, { name: string; label: string }> = {
  claude: { name: "Claude", label: "Open in Claude" },
  chatgpt: { name: "ChatGPT", label: "Open in ChatGPT" },
  antigravity: { name: "Antigravity", label: "Open in Antigravity" },
  cursor: { name: "Cursor", label: "Open in Cursor" },
  chrome: { name: "Chrome", label: "Open in Chrome" },
};

const SOURCE_CAVEATS: Record<string, string> = {
  gsc: "Search Console data typically lags 2 to 3 days and retains 16 months of history.",
  ga4: "AI referral counts are conservative because privacy browsers strip referrers.",
  clarity: "Refreshes every 3 hours to protect Clarity's 10 requests/day API quota.",
  radar: "Weekly measured AI visibility across real engines (never real-time).",
  scanner: "50-buyer behavioral simulation prediction (not live analytics).",
  dataforseo: "Instant $2/mo starter pool with hard spend cap enforced per request.",
  semrush: "Instant $2/mo starter pool with hard spend cap enforced per request.",
  gmc: "Product diagnostics sample active Merchant Center offers for feed parity.",
};

const PLAYBOOKS: ReadonlyArray<{ id: string; label: string; reportId: string; prompt: string }> = [
  {
    id: "monday_brief",
    label: "Monday Client Exec Brief",
    reportId: "bluf",
    prompt: "Write a crisp Monday executive brief across all connected sources: wins, losses, conflicts, and top 3 actions this week.",
  },
  {
    id: "ai_vs_traffic",
    label: "AI Visibility Loss vs. Traffic Drop",
    reportId: "bluf",
    prompt: "Compare weekly AI Radar visibility against Search Console clicks and GA4 sessions. Where are rivals winning missed buyer questions?",
  },
  {
    id: "pdp_leak",
    label: "PDP Revenue & Funnel Leak Audit",
    reportId: "ecom_pdp_truth",
    prompt: "Identify the highest-impact product page revenue or checkout funnel leaks across analytics, store, and CRO evidence.",
  },
  {
    id: "safe_tech_batch",
    label: "Safe Technical Fix Batch",
    reportId: "cro_queue",
    prompt: "List the safest technical, schema, and crawler fixes we can stage first with draft-only rollback protection.",
  },
];

function ConnectorIcon({ id, name }: { id: string; name: string }) {
  const src = CONNECTOR_LOGOS[id];
  if (src) {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--paper-line)] bg-white p-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={name}
          width={20}
          height={20}
          className="h-5 w-5 object-contain"
        />
      </span>
    );
  }
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--paper-line)] bg-[#092B36] text-xs font-semibold text-white">
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

function money(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

export function ConnectionsHubClient({
  initialData,
  availableDomains,
  oauthBanner,
}: {
  initialData: ConnectionsHubPayload;
  availableDomains: string[];
  oauthBanner?: { tone: "ok" | "error"; text: string } | null;
}) {
  const [data, setData] = useState<ConnectionsHubPayload>(initialData);
  const [domainDraft, setDomainDraft] = useState(initialData.domain);
  const [view, setView] = useState<HubViewId>("truth");
  const [host, setHost] = useState<HostKey>("claude");
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(oauthBanner ?? null);

  // Sync, Dry-Run Delivery & Google OAuth quick-connect state
  const [syncing, setSyncing] = useState(false);
  const [deliveryPreview, setDeliveryPreview] = useState<DeliveryDryRunResult | null>(null);
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const [googleScopeChoice, setGoogleScopeChoice] = useState<Record<string, boolean>>({
    gsc: false,
    ga4: false,
    gmc: false,
  });
  const [propertyIdInput, setPropertyIdInput] = useState("");

  // Ask Across Truth state
  const [question, setQuestion] = useState("");
  const [askLoading, setAskLoading] = useState(false);
  const [askResult, setAskResult] = useState<AskResponse | null>(null);
  const [activeReportId, setActiveReportId] = useState<string>("bluf");
  const [selectedDeliveryId, setSelectedDeliveryId] = useState<string>("webflow");

  // Connections Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"conn" | "catalog">("conn");
  const [activeConnectorId, setActiveConnectorId] = useState<string>("radar");
  const [catFilter, setCatFilter] = useState<"all" | "input" | "delivery">("all");
  const [catSearch, setCatSearch] = useState("");

  // Form states inside Inspector/Setup drawer
  const [setupMode, setSetupMode] = useState<ConnectorConnMode>("managed");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [capInput, setCapInput] = useState("2");
  const [inviteHint, setInviteHint] = useState("");
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const [detectMsg, setDetectMsg] = useState<string | null>(null);
  const [connectAiOpen, setConnectAiOpen] = useState(false);
  const [connectAiTab, setConnectAiTab] = useState<AiClientTab>("antigravity");
  const [clientPackOpen, setClientPackOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [urlCopied, setUrlCopied] = useState(false);
  const [mcpOrigin, setMcpOrigin] = useState("http://localhost:3010");

  useEffect(() => {
    setMcpOrigin(window.location.origin);
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  const refreshData = useCallback(async (targetDomain?: string) => {
    const dom = targetDomain ?? data.domain;
    const res = await fetch(`/api/connections?domain=${encodeURIComponent(dom)}`, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const next = (await res.json()) as ConnectionsHubPayload;
    setData(next);
    setDomainDraft(next.domain);
  }, [data.domain]);

  const bindingByConnector = useMemo(() => {
    const map = new Map<string, ConnectorBindingView>();
    for (const b of data.bindings) {
      map.set(b.connectorId, b);
    }
    return map;
  }, [data.bindings]);

  const totalInputCount = useMemo(
    () => data.registry.filter((c) => c.stackRole === "input").length,
    [data.registry],
  );
  const totalDeliveryCount = useMemo(
    () => data.registry.filter((c) => c.stackRole === "delivery").length,
    [data.registry],
  );

  const homeInputs = useMemo(() => {
    return data.registry.filter((c) => {
      if (c.stackRole !== "input") return false;
      const b = bindingByConnector.get(c.id);
      return Boolean(b && b.isEnabled);
    });
  }, [data.registry, bindingByConnector]);

  const liveInputs = useMemo(() => {
    return data.registry.filter((c) => {
      if (c.stackRole !== "input") return false;
      const b = bindingByConnector.get(c.id);
      return Boolean(b && b.isEnabled && (b.authStatus === "builtin" || b.authStatus === "active"));
    });
  }, [data.registry, bindingByConnector]);

  const liveDeliveries = useMemo(() => {
    return data.registry.filter((c) => {
      if (c.stackRole !== "delivery") return false;
      const b = bindingByConnector.get(c.id);
      return Boolean(b && b.isEnabled && (b.authStatus === "builtin" || b.authStatus === "active"));
    });
  }, [data.registry, bindingByConnector]);

  const activeConnector = useMemo(() => {
    return data.registry.find((c) => c.id === activeConnectorId) ?? data.registry[0];
  }, [data.registry, activeConnectorId]);

  const activeBinding = activeConnector ? bindingByConnector.get(activeConnector.id) : undefined;

  const lastConnectorKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeConnector) return;
    const connectorKey = `${data.domain}:${activeConnector.id}`;
    const switchedConnector = lastConnectorKeyRef.current !== connectorKey;
    if (switchedConnector) {
      lastConnectorKeyRef.current = connectorKey;
      setApiKeyInput("");
      setCreatedInviteUrl(null);
      setProbeMsg(null);
    }
    if (activeBinding) {
      setCapInput(String(Math.round(activeBinding.monthlyCapCents / 100)));
      setSetupMode(activeBinding.connMode);
      setPropertyIdInput(activeBinding.propertyId || "");
    } else if (switchedConnector) {
      setPropertyIdInput("");
      if (activeConnector.hasFreeManagedAllowance) {
        setSetupMode("managed");
        setCapInput("2");
      } else if (activeConnector.authTier === "oauth" || activeConnector.authTier === "google_bundle") {
        setSetupMode("oauth");
        setCapInput("0");
      } else {
        setSetupMode("byok");
        setCapInput("0");
      }
    }
  }, [data.domain, activeConnector, activeBinding]);

  const openConnectorDrawer = (connectorId: string) => {
    setActiveConnectorId(connectorId);
    setDrawerTab("conn");
    setDrawerOpen(true);
  };

  const openCatalogDrawer = (filter: "all" | "input" | "delivery") => {
    setCatFilter(filter);
    setDrawerTab("catalog");
    setDrawerOpen(true);
  };

  const handleConnect = async (modeOverride?: ConnectorConnMode) => {
    if (!activeConnector) return;
    const effectiveMode = modeOverride ?? setupMode;
    setBusy(true);
    try {
      const capNum = Number.parseInt(capInput, 10);
      const res = await fetch(`/api/connections/${encodeURIComponent(activeConnector.id)}/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: data.domain,
          mode: effectiveMode,
          apiKey: effectiveMode === "byok" ? apiKeyInput.trim() : undefined,
          propertyId: propertyIdInput.trim() || undefined,
          propertyLabel: propertyIdInput.trim() || undefined,
          monthlyCapDollars: Number.isFinite(capNum) ? Math.max(0, capNum) : 0,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        showToast(json.error ?? "Could not connect tool.");
        return;
      }
      await refreshData();
      setApiKeyInput("");
      showToast(`Connected ${activeConnector.name}`);
    } finally {
      setBusy(false);
    }
  };

  const handlePatchBinding = async (
    bindingId: string,
    patch: {
      isEnabled?: boolean;
      monthlyCapDollars?: number;
      enabledFeeds?: string[];
      automationMode?: string;
      propertyId?: string;
      propertyLabel?: string | null;
    },
    successText?: string,
  ) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/connections/bindings/${encodeURIComponent(bindingId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        showToast(json.error ?? "Update failed.");
        return;
      }
      await refreshData();
      if (successText) showToast(successText);
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async (bindingId: string, name: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/connections/bindings/${encodeURIComponent(bindingId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        showToast("Could not disconnect tool.");
        return;
      }
      await refreshData();
      showToast(`Disconnected ${name}`);
    } finally {
      setBusy(false);
    }
  };

  const handleTestBinding = async (bindingId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/connections/bindings/${encodeURIComponent(bindingId)}/test`, {
        method: "POST",
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; latencyMs?: number; error?: string };
      if (!res.ok) {
        setProbeMsg(json.error ?? "Probe failed.");
        return;
      }
      setProbeMsg(`${json.message ?? "Verified"} (${json.latencyMs ?? 0}ms)`);
      await refreshData();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvite = async () => {
    if (!activeConnector) return;
    setBusy(true);
    try {
      const res = await fetch("/api/connections/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: data.domain,
          connectorId: activeConnector.id,
          recipientHint: inviteHint.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { inviteUrl?: string; error?: string };
      if (!res.ok || !json.inviteUrl) {
        showToast(json.error ?? "Could not create invite link.");
        return;
      }
      setCreatedInviteUrl(json.inviteUrl);
      setInviteHint("");
      await refreshData();
      showToast("72-hour teammate invite link created");
    } finally {
      setBusy(false);
    }
  };

  const handleDetectStack = async () => {
    setBusy(true);
    setDetectMsg(null);
    try {
      const res = await fetch("/api/connections/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: data.domain }),
      });
      const json = (await res.json()) as { detectedConnectorIds?: string[]; error?: string };
      if (!res.ok || json.error) {
        setDetectMsg(json.error ?? "Detection unavailable for this domain.");
        return;
      }
      const found = json.detectedConnectorIds ?? [];
      setDetectMsg(
        found.length > 0
          ? `Detected on ${data.domain}: ${found.join(", ")}`
          : `No CMS or analytics tags detected passively on ${data.domain}.`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAsk = async (promptOverride?: string) => {
    const q = (promptOverride ?? question).trim();
    if (!q) return;
    if (promptOverride) setQuestion(promptOverride);
    setAskLoading(true);
    try {
      const res = await fetch("/api/connections/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: data.domain, question: q, host }),
      });
      const json = (await res.json()) as AskResponse & { error?: string };
      if (!res.ok) {
        showToast(json.error ?? "Ask request failed.");
        return;
      }
      setAskResult(json);
    } finally {
      setAskLoading(false);
    }
  };

  const handleSync = async (bindingId?: string) => {
    setSyncing(true);
    try {
      const res = await fetch("/api/connections/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: data.domain, bindingId, force: Boolean(bindingId) }),
      });
      const json = (await res.json()) as {
        syncedCount?: number;
        bindings?: ConnectorBindingView[];
        snapshots?: Record<string, ConnectorSyncSnapshotView>;
        conflicts?: CrossSourceConflict[];
        computedReports?: Record<string, ComputedReportView>;
        error?: string;
      };
      if (!res.ok) {
        showToast(json.error ?? "Sync failed.");
        return;
      }
      setData((prev) => ({
        ...prev,
        bindings: json.bindings ?? prev.bindings,
        snapshots: json.snapshots ?? prev.snapshots,
        conflicts: json.conflicts ?? prev.conflicts,
        computedReports: json.computedReports ?? prev.computedReports,
      }));
      showToast(`Synced ${json.syncedCount ?? 0} connected input${json.syncedCount === 1 ? "" : "s"}`);
    } finally {
      setSyncing(false);
    }
  };

  const handleDeliver = async (dryRun: boolean) => {
    const activeRep = data.computedReports?.[activeReportId];
    setDeliveryBusy(true);
    try {
      const res = await fetch("/api/connections/deliver", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: data.domain,
          reportId: activeReportId,
          deliveryConnectorId: selectedDeliveryId,
          title: activeRep?.fullTitle,
          summaryMarkdown: activeRep?.markdown,
          dryRun,
        }),
      });
      const json = (await res.json()) as DeliveryDryRunResult;
      if (!res.ok && !json.unresolvedPlaceholders) {
        showToast(json.error ?? "Delivery failed.");
        return;
      }
      setDeliveryPreview(json);
      if (!dryRun && json.ok) {
        await refreshData();
        showToast(json.mode === "live_external" ? "Delivered in safe draft/review mode" : "Staged in Applied History ledger");
      }
    } finally {
      setDeliveryBusy(false);
    }
  };

  const handleRollback = async (ledgerId: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/connections/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ledgerId }),
      });
      const json = (await res.json()) as { ok?: boolean; note?: string; error?: string };
      if (!res.ok || !json.ok) {
        showToast(json.error ?? "Rollback failed.");
        return;
      }
      await refreshData();
      showToast(json.note ?? "Rolled back");
    } finally {
      setBusy(false);
    }
  };

  const copyText = (text: string, label: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    showToast(label);
  };

  const filteredCatalog = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    return data.registry.filter((c) => {
      if (!q && catFilter !== "all" && c.stackRole !== catFilter) return false;
      if (!q) return true;
      const hay = [c.name, c.fullName, c.desc, c.subGroup, ...c.pulls, ...c.sends].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [data.registry, catFilter, catSearch]);

  const activeReport = data.reports.find((r) => r.id === activeReportId) ?? data.reports[0];

  const mcpEndpointUrl = `${mcpOrigin}/api/mcp`;

  return (
    <div className="flex h-svh flex-col overflow-clip bg-[var(--paper-bg)] text-[var(--paper-ink)] lg:flex-row">
      <HubSidebar
        view={view}
        onChangeView={setView}
        connectorCount={data.registry.length}
        reportCount={data.reports.length}
        liveCount={liveInputs.length + liveDeliveries.length}
        domain={data.domain}
        domainDraft={domainDraft}
        onDomainDraftChange={setDomainDraft}
        onSubmitDomain={(cleaned) => {
          refreshData(cleaned).catch(() => {});
        }}
        availableDomains={availableDomains}
        onSelectDomain={(next) => {
          refreshData(next).catch(() => {});
        }}
        freeUsedCents={data.spendSummary.freeUsedCents}
        freeAllowanceCents={data.spendSummary.freeAllowanceCents}
        onOpenSearch={() => setCmdOpen(true)}
        onOpenConnectAi={() => {
          setConnectAiTab("antigravity");
          setConnectAiOpen(true);
        }}
        onOpenClientPack={() => setClientPackOpen(true)}
      />

      {/* Scrollable Main Canvas */}
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:py-8">
          {/* Compact Page Header */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#0B627A]">
                Visual MCP &amp; Connections Hub · {data.domain}
              </div>
              <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-[var(--paper-ink)]">
                {view === "truth"
                  ? "Workspace Truth"
                  : view === "connections"
                    ? "Connections Catalog"
                    : "Playbooks & Reports"}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden rounded-full border border-[var(--paper-line)] bg-white px-3 py-1 font-mono text-xs text-[var(--paper-muted)] shadow-[var(--shadow-raised)] sm:inline-flex">
                {liveInputs.length} inputs · {liveDeliveries.length} delivery
              </span>
              <button
                type="button"
                data-sync-all="true"
                disabled={syncing}
                onClick={() => handleSync().catch(() => {})}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--paper-line)] bg-white px-3 text-xs font-semibold text-[var(--paper-ink)] shadow-[var(--shadow-raised)] transition-colors hover:bg-[var(--paper-cream)] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                {syncing ? "Syncing..." : "Sync All Inputs"}
              </button>
            </div>
          </div>

          {banner && (
            <div
              className={
                banner.tone === "ok"
                  ? "animate-hub-list-reveal mb-5 flex items-center justify-between gap-3 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-medium text-[#065F46]"
                  : "animate-hub-list-reveal mb-5 flex items-center justify-between gap-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs font-medium text-[#92400E]"
              }
            >
              <span>{banner.text}</span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="font-semibold underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* ── VIEW 01: HOME (2-COLUMN BENTO + SINGLE-SOURCE TRUTH) ─────────── */}
          {view === "truth" && (
            <div className="space-y-8">
              <section className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                {/* Left Bento: Combined Live Truth */}
                <div className="animate-hub-list-reveal flex flex-col rounded-2xl border border-[var(--paper-line)] bg-white p-5 shadow-[var(--shadow-raised)] transition-shadow duration-200 hover:shadow-[var(--shadow-card)]">
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-4">
                    <div>
                      <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#0B627A]">
                        Combined Live Truth
                      </div>
                      <h2 className="mt-1 text-lg font-semibold tracking-tight text-[var(--paper-ink)]">
                        Verified signals across your stack
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setView("ask")}
                      className="rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#4338CA]"
                    >
                      Ask AI &rarr;
                    </button>
                  </div>

                  <div className="-mx-5 divide-y divide-[var(--paper-line)] border-t border-[var(--paper-line)]">
                    <div className="flex items-center justify-between gap-3 px-5 py-3">
                      <span className="text-sm text-[var(--paper-body)]">Weekly AI visibility</span>
                      <span className="font-mono text-lg font-semibold tabular-nums text-[#0B627A]">
                        {data.snapshot.radar && data.snapshot.radar.visibilityPct !== null
                          ? `${data.snapshot.radar.visibilityPct}%`
                          : "Not scanned"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-5 py-3">
                      <span className="text-sm text-[var(--paper-body)]">CTA Pull (50-buyer sim)</span>
                      <span className="font-mono text-lg font-semibold tabular-nums text-[var(--paper-ink)]">
                        {data.snapshot.scanner && data.snapshot.scanner.ctaPull !== null
                          ? `${data.snapshot.scanner.ctaPull} / 100`
                          : "Not scanned"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-5 py-3">
                      <span className="text-sm text-[var(--paper-body)]">Connected sources</span>
                      <span className="font-mono text-sm font-semibold tabular-nums text-[var(--paper-ink)]">
                        {liveInputs.length} inputs · {liveDeliveries.length} delivery
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-5 pt-3">
                      <span className="text-sm text-[var(--paper-body)]">Cross-source conflicts</span>
                      <span
                        className={`font-mono text-sm font-semibold tabular-nums ${
                          (data.conflicts?.length ?? 0) > 0 ? "text-[#92400E]" : "text-[#16A34A]"
                        }`}
                      >
                        {data.conflicts?.length ?? 0}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right Bento: Connect Your AI & Instant Pool */}
                <div
                  className="animate-hub-list-reveal flex flex-col justify-between rounded-2xl border border-[var(--paper-line)] bg-white p-5 shadow-[var(--shadow-raised)] transition-shadow duration-200 hover:shadow-[var(--shadow-card)]"
                  style={{ animationDelay: "60ms" }}
                >
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-2 pb-4">
                      <div>
                        <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#4F46E5]">
                          Universal MCP Endpoint
                        </div>
                        <h2 className="mt-1 text-lg font-semibold tracking-tight text-[var(--paper-ink)]">
                          Use this hub in every AI client
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setConnectAiTab("antigravity");
                          setConnectAiOpen(true);
                        }}
                        className="rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)] px-3 py-1.5 text-xs font-semibold text-[var(--paper-ink)] hover:bg-white"
                      >
                        Setup guides
                      </button>
                    </div>

                    {/* Tinted Indigo-Wash Endpoint Box */}
                    <div className="flex items-center gap-2 rounded-lg border border-[#4F46E5]/20 bg-[#4F46E5]/[0.05] p-2.5">
                      <code className="min-w-0 flex-1 truncate font-mono text-xs font-medium text-[#4F46E5]">
                        {mcpEndpointUrl}
                      </code>
                      <button
                        type="button"
                        aria-label={urlCopied ? "Copied" : "Copy MCP endpoint URL"}
                        onClick={() => {
                          copyText(mcpEndpointUrl, "Copied universal MCP URL");
                          setUrlCopied(true);
                          window.setTimeout(() => setUrlCopied(false), 1800);
                        }}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-[var(--paper-line)] bg-white px-2.5 text-xs font-semibold text-[var(--paper-ink)] shadow-[var(--shadow-raised)] transition-colors hover:border-[#4F46E5]/40 hover:text-[#4F46E5]"
                      >
                        {urlCopied ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
                        {urlCopied ? "Copied" : "Copy"}
                      </button>
                    </div>

                    {/* Quick Client Buttons */}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {(
                        [
                          { id: "antigravity", label: "Antigravity" },
                          { id: "claude", label: "Claude" },
                          { id: "cursor", label: "Cursor" },
                          { id: "chatgpt", label: "ChatGPT" },
                        ] as const
                      ).map((client) => (
                        <button
                          key={client.id}
                          type="button"
                          onClick={() => {
                            setConnectAiTab(client.id);
                            setConnectAiOpen(true);
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-2xl border border-[var(--paper-line)] bg-white px-3 text-xs font-medium text-[var(--paper-ink)] shadow-[var(--shadow-raised)] transition-colors hover:border-[#4F46E5]/40 hover:bg-[var(--paper-cream)]"
                        >
                          {client.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Bottom Divider Row: Instant Pool + Client Pack */}
                  <div className="-mx-5 mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--paper-line)] px-5 pt-3.5 text-xs">
                    <span className="text-[var(--paper-muted)]">
                      Instant Pool:{" "}
                      <strong className="font-mono text-[var(--paper-ink)]">
                        {money(data.spendSummary.freeUsedCents)} / {money(data.spendSummary.freeAllowanceCents)}
                      </strong>
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setView("connections")}
                        className="font-semibold text-[var(--paper-ink)] hover:underline"
                      >
                        Manage Connections
                      </button>
                      <button
                        type="button"
                        onClick={() => setClientPackOpen(true)}
                        className="font-semibold text-[#0B627A] hover:underline"
                      >
                        1-Link Client Pack &rarr;
                      </button>
                    </div>
                  </div>
                </div>
              </section>

            {(data.conflicts?.length ?? 0) > 0 && (
              <section
                data-conflicts-section="true"
                className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-5"
              >
                <div className="mb-3 font-mono text-xs font-semibold uppercase tracking-wide text-[#92400E]">
                  Cross-Source Conflicts Detected ({data.conflicts!.length})
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {data.conflicts!.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg border border-[#FCD34D]/60 bg-white p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--paper-ink)]">{c.title}</span>
                        <span className="rounded bg-[#FEF3C7] px-2 py-0.5 font-mono text-xs font-semibold text-[#92400E]">
                          {c.severity}
                        </span>
                      </div>
                      <p className="m-0 mt-1.5 leading-relaxed text-[var(--paper-body)]">{c.detail}</p>
                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <span className="text-[var(--paper-muted)]">{c.sources.join(" vs. ")}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveReportId(c.suggestedReportId);
                            setDeliveryPreview(null);
                            setView("ask");
                          }}
                          className="font-semibold text-[#0B627A] hover:underline"
                        >
                          Open report &rarr;
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-2 border-b border-[var(--paper-ink)] pb-2.5">
                <div>
                  <div className="font-mono text-xs font-semibold text-[var(--paper-muted)]">
                    SINGLE-SOURCE TRUTH
                  </div>
                  <h2 className="text-xl font-bold text-[var(--paper-ink)]">
                    Each connected input presented honestly on its own
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => openCatalogDrawer("input")}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B627A] hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Input
                </button>
              </div>

              <div
                id="truth-single-source-grid"
                className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
              >
                {homeInputs.map((conn) => {
                  const binding = bindingByConnector.get(conn.id);
                  return (
                    <article
                      key={conn.id}
                      data-truth-card={conn.id}
                      className="flex h-full flex-col justify-between rounded-xl border border-[var(--paper-line)] bg-[var(--paper-cream)] p-5"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <ConnectorIcon id={conn.id} name={conn.name} />
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-semibold text-[var(--paper-ink)]">
                                {conn.name}
                              </h3>
                              <span className="mt-0.5 inline-block rounded border border-[var(--paper-line)] bg-white px-2 py-0.5 font-mono text-xs text-[var(--paper-muted)]">
                                {conn.dirBadge}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="mt-4 space-y-2 text-sm text-[var(--paper-body)]">
                          {data.snapshots?.[conn.id] && conn.id !== "radar" && conn.id !== "scanner" ? (
                            <>
                              <p className="m-0 leading-relaxed">{data.snapshots[conn.id].summary}</p>
                              {data.snapshots[conn.id].metrics.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-1">
                                  {data.snapshots[conn.id].metrics.map((m) => (
                                    <span
                                      key={m.key}
                                      className="rounded border border-[var(--paper-line)] bg-white px-2 py-0.5 font-mono text-xs text-[var(--paper-ink)]"
                                    >
                                      {m.label}: {m.value}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {data.snapshots[conn.id].error && (
                                <p className="m-0 text-xs text-[#92400E]">{data.snapshots[conn.id].error}</p>
                              )}
                            </>
                          ) : (
                            <>
                              {conn.id === "radar" && (
                                <p className="m-0 leading-relaxed">
                                  {data.snapshot.radar && data.snapshot.radar.visibilityPct !== null
                                    ? `Weekly AI visibility is ${data.snapshot.radar.visibilityPct}% (${data.snapshot.radar.visibleAnswers} of ${data.snapshot.radar.totalAnswers} answers across measured engines; weekly cadence, never real-time).`
                                    : "No weekly AI Radar run saved for this domain yet."}
                                </p>
                              )}
                              {conn.id === "scanner" && (
                                <p className="m-0 leading-relaxed">
                                  {data.snapshot.scanner && data.snapshot.scanner.ctaPull !== null
                                    ? `CTA Pull: ${data.snapshot.scanner.ctaPull} / 100 (Clarity ${data.snapshot.scanner.clarityScore ?? "N/A"}) predicted from a 50-buyer behavioral simulation on ${data.snapshot.scanner.url}.`
                                    : "No completed Page Scanner audit saved yet. Run a 50-buyer page audit at /analyse."}
                                </p>
                              )}
                              {conn.id === "ga4" && (
                                <p className="m-0 leading-relaxed">
                                  Connected ({binding?.connMode ?? "oauth"}). AI referral counts are
                                  always disclosed as at least N sessions. Click Sync Now to pull live metrics.
                                </p>
                              )}
                              {conn.id === "clarity" && (
                                <p className="m-0 leading-relaxed">
                                  Connected ({binding?.secretHint ?? "API key"}). Free Data Export API
                                  tracks dead clicks, rage clicks, and scroll depth (10 requests/day,
                                  rolling 3-day JSON window).
                                </p>
                              )}
                              {conn.id === "gmc" && (
                                <p className="m-0 leading-relaxed">
                                  Connected ({binding?.connMode ?? "oauth"}). Audits Shopping Graph
                                  product diagnostics, Free Listing performance, and the Three-Way Match
                                  across Merchant feed, PDP HTML, and JSON-LD schema.
                                </p>
                              )}
                              {conn.id === "woocommerce" && (
                                <p className="m-0 leading-relaxed">
                                  Connected ({binding?.secretHint ?? "REST keys"}). Reads net sales,
                                  orders, AOV, and live stock status to flag out-of-stock PDPs still
                                  drawing organic or AI clicks.
                                </p>
                              )}
                              {conn.id === "klaviyo" && (
                                <p className="m-0 leading-relaxed">
                                  Connected ({binding?.secretHint ?? "API key"}). Tracks Browse and Cart
                                  Abandonment spikes and retention flow revenue with read-only scopes.
                                </p>
                              )}
                              {conn.id !== "radar" &&
                                conn.id !== "scanner" &&
                                conn.id !== "ga4" &&
                                conn.id !== "clarity" &&
                                conn.id !== "gmc" &&
                                conn.id !== "woocommerce" &&
                                conn.id !== "klaviyo" && (
                                  <p className="m-0 leading-relaxed">
                                    {conn.desc}
                                    {binding?.connMode === "managed"
                                      ? ` · WhyIQ Managed (${money(binding.monthlyCapCents)}/mo cap)`
                                      : binding?.secretHint
                                        ? ` · Key ${binding.secretHint}`
                                        : ""}
                                  </p>
                                )}
                            </>
                          )}
                          {SOURCE_CAVEATS[conn.id] && (
                            <p className="m-0 pt-1 text-[11px] leading-snug text-[var(--paper-muted)]">
                              {SOURCE_CAVEATS[conn.id]}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--paper-line)] pt-3 text-xs">
                        <span className="text-[var(--paper-muted)]">{conn.guardrail.title}</span>
                        <div className="flex items-center gap-3">
                          {binding && binding.authStatus !== "builtin" && (
                            <button
                              type="button"
                              disabled={syncing}
                              onClick={() => handleSync(binding.id).catch(() => {})}
                              className="font-semibold text-[var(--paper-ink)] hover:underline disabled:opacity-60"
                            >
                              Sync
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setView("ask");
                              handleAsk(`What should I focus on based on ${conn.name}?`).catch(() => {});
                            }}
                            className="font-semibold text-[#4F46E5] hover:underline"
                          >
                            Ask AI
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setView("connections");
                              openConnectorDrawer(conn.id);
                            }}
                            className="font-semibold text-[#0B627A] hover:underline"
                          >
                            Inspect
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}

                <button
                  type="button"
                  onClick={() => openCatalogDrawer("input")}
                  className="flex min-h-[160px] flex-col items-center justify-center rounded-xl border border-dashed border-[var(--paper-line)] bg-[var(--paper-cream)] p-6 text-center hover:border-[#092B36] hover:bg-white"
                >
                  <Plus className="mb-2 h-5 w-5 text-[var(--paper-ink)]" />
                  <span className="text-sm font-semibold text-[var(--paper-ink)]">
                    Connect another truth source
                  </span>
                  <span className="mt-1 text-xs text-[var(--paper-muted)]">
                    Search Console, GA4, Merchant Center, WooCommerce, Klaviyo, Clarity, PostHog,
                    Plausible, Bing, Ahrefs, Semrush, or DataForSEO.
                  </span>
                </button>
              </div>
            </section>
          </div>
        )}

        {/* ── VIEW 02: ASK & SEND ──────────────────────────────────────────── */}
        {view === "ask" && (
          <div className="space-y-8">
            <section className="rounded-xl border border-[var(--paper-line)] border-t-2 border-t-[#141413] bg-[var(--paper-cream)] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={HOST_LOGOS[host]}
                    alt={HOST_META[host].name}
                    width={32}
                    height={32}
                    className="h-8 w-8 rounded border border-[var(--paper-line)] bg-white p-1"
                  />
                  <div>
                    <div className="font-mono text-xs font-semibold text-[var(--paper-muted)]">
                      ASK ACROSS FULL TRUTH CONTEXT
                    </div>
                    <div className="text-xs text-[var(--paper-body)]">
                      Fuses {liveInputs.length} active inputs. Use WhyIQ-hosted AI directly or hand
                      off to {HOST_META[host].name} via MCP.
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(HOST_META) as HostKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setHost(key)}
                      className={
                        host === key
                          ? "rounded-full bg-[#092B36] px-3 py-1 text-xs font-semibold text-white"
                          : "rounded-full border border-[var(--paper-line)] bg-white px-3 py-1 text-xs font-medium text-[var(--paper-body)] hover:bg-[var(--paper-cream)]"
                      }
                    >
                      {HOST_META[key].name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-4">
                <div className="mb-1.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-[var(--paper-muted)]">
                  1-Click Playbooks
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PLAYBOOKS.map((pb) => (
                    <button
                      key={pb.id}
                      type="button"
                      data-playbook-btn={pb.id}
                      onClick={() => {
                        setActiveReportId(pb.reportId);
                        setDeliveryPreview(null);
                        handleAsk(pb.prompt).catch(() => {});
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#4F46E5]/30 bg-white px-3 py-1.5 text-xs font-semibold text-[#4F46E5] hover:border-[#4F46E5] hover:bg-[#EEF2FF]"
                    >
                      <Sparkles className="h-3 w-3" />
                      {pb.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {[
                  "Why might my clicks and signups disagree?",
                  "What should I fix first on my main pricing page?",
                  "How does weekly AI visibility differ from page readiness?",
                ].map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => handleAsk(chip).catch(() => {})}
                    className="rounded-full border border-[var(--paper-line)] bg-white px-3 py-1 text-xs font-medium text-[var(--paper-body)] hover:border-[#092B36]"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <input
                  type="text"
                  aria-label="Ask across truth"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleAsk().catch(() => {});
                  }}
                  placeholder={`Ask across ${data.domain}'s connected sources...`}
                  className="min-w-[220px] flex-1 rounded-md border border-[var(--paper-line)] bg-white px-3.5 py-2.5 text-sm text-[var(--paper-ink)] focus:border-[#4F46E5] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={askLoading}
                  onClick={() => handleAsk().catch(() => {})}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#092B36] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0E3745] disabled:opacity-60"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {askLoading ? "Thinking..." : "Ask Across Truth"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      askResult?.handoffPrompt ??
                        `Using WhyIQ MCP (https://www.whyiq.ai/api/mcp) for ${data.domain}: ${question || "Summarize my live SEO, AI visibility, and conversion priorities."}`,
                      `Copied prompt for ${HOST_META[host].name} MCP`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--paper-ink)] bg-white px-3.5 py-2.5 text-xs font-semibold text-[var(--paper-ink)] hover:bg-[var(--paper-ink)] hover:text-white"
                >
                  <ClipboardCopy className="h-3.5 w-3.5" />
                  {HOST_META[host].label}
                </button>
              </div>

              {askResult && (
                <div
                  data-ask-answer-card="true"
                  className="mt-4 space-y-2 rounded-lg border border-[var(--paper-line)] bg-white p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-[#0B627A]">
                      {askResult.modelLabel}
                    </span>
                    <span className="text-[var(--paper-muted)]">
                      Fused: {askResult.sourcesFused.join(", ") || "Built-in sources"}
                    </span>
                  </div>
                  <p className="m-0 whitespace-pre-wrap text-sm leading-relaxed text-[var(--paper-ink)]">
                    {askResult.answer}
                  </p>
                </div>
              )}
            </section>

            {/* Live Reports Reader */}
            <section className="grid gap-5 lg:grid-cols-12">
              <div className="space-y-2 lg:col-span-5">
                <div className="font-mono text-xs font-semibold text-[var(--paper-muted)]">
                  LIVE REPORTS &amp; ACTION QUEUES ({data.reports.length})
                </div>
                <div className="divide-y divide-[var(--paper-line)] overflow-hidden rounded-xl border border-[var(--paper-line)] bg-[var(--paper-cream)]">
                  {data.reports.map((rep) => {
                    const active = rep.id === activeReportId;
                    const missing = rep.reqInputs.filter(
                      (id) => !liveInputs.some((i) => i.id === id),
                    );
                    return (
                      <button
                        key={rep.id}
                        type="button"
                        data-report-row={rep.id}
                        onClick={() => {
                          setActiveReportId(rep.id);
                          setDeliveryPreview(null);
                          if (!rep.deliveries.includes(selectedDeliveryId) && rep.deliveries[0]) {
                            setSelectedDeliveryId(rep.deliveries[0]);
                          }
                        }}
                        className={
                          active
                            ? "flex w-full items-center justify-between gap-2 bg-white px-4 py-3 text-left text-xs font-semibold text-[var(--paper-ink)]"
                            : "flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs text-[var(--paper-body)] hover:bg-white/60"
                        }
                      >
                        <span className="truncate">{rep.title}</span>
                        <span className="shrink-0 font-mono text-xs text-[var(--paper-muted)]">
                          {missing.length === 0 ? "Ready" : `Needs ${missing.length}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeReport && (
                <div className="rounded-xl border border-[var(--paper-line)] bg-white p-5 lg:col-span-7">
                  <div className="font-mono text-xs font-semibold text-[var(--paper-muted)]">
                    {activeReport.reportGroup === "truth_reports"
                      ? "TRUTH & VISIBILITY REPORT"
                      : "MONITORING & ACTION QUEUE"}
                  </div>
                  <h3 className="mt-1 text-lg font-bold text-[var(--paper-ink)]">
                    {activeReport.fullTitle}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--paper-body)]">
                    {activeReport.desc}
                  </p>

                  {data.computedReports?.[activeReport.id] && (
                    <div className="mt-4 space-y-3 rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)] p-4 text-xs">
                      <div className="font-semibold text-[var(--paper-ink)]">
                        {data.computedReports[activeReport.id].headline}
                      </div>
                      <ul className="m-0 list-disc space-y-1 pl-4 text-[var(--paper-body)]">
                        {data.computedReports[activeReport.id].findings.slice(0, 6).map((f, idx) => (
                          <li key={idx}>{f}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="mt-4 grid gap-4 border-t border-[var(--paper-line)] pt-4 sm:grid-cols-2">
                    <div>
                      <div className="mb-2 font-mono text-xs font-semibold text-[var(--paper-muted)]">
                        REQUIRED INPUTS
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeReport.reqInputs.map((id) => {
                          const c = data.registry.find((x) => x.id === id);
                          const live = liveInputs.some((x) => x.id === id);
                          return (
                            <span
                              key={id}
                              className={
                                live
                                  ? "rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-xs font-medium text-[#065F46]"
                                  : "rounded border border-[var(--paper-line)] bg-[var(--paper-cream)] px-2 py-0.5 text-xs text-[var(--paper-muted)]"
                              }
                            >
                              {c?.name ?? id}
                              {live ? " (live)" : " (connect)"}
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="mb-2 font-mono text-xs font-semibold text-[var(--paper-muted)]">
                        SEND TO DELIVERY
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeReport.deliveries.map((id) => {
                          const c = data.registry.find((x) => x.id === id);
                          const activeDest = selectedDeliveryId === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => {
                                setSelectedDeliveryId(id);
                                setDeliveryPreview(null);
                              }}
                              className={
                                activeDest
                                  ? "inline-flex items-center gap-1.5 rounded border border-[#092B36] bg-[#092B36] px-2.5 py-1 text-xs font-semibold text-white"
                                  : "inline-flex items-center gap-1.5 rounded border border-[var(--paper-line)] bg-white px-2.5 py-1 text-xs text-[var(--paper-body)] hover:bg-[var(--paper-cream)]"
                              }
                            >
                              <Send className="h-3 w-3" />
                              {c?.name ?? id}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 space-y-3 border-t border-[var(--paper-line)] pt-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-preview-deliver="true"
                        disabled={deliveryBusy}
                        onClick={() => handleDeliver(true).catch(() => {})}
                        className="rounded-md border border-[#092B36] bg-white px-3.5 py-2 text-xs font-semibold text-[#092B36] hover:bg-[var(--paper-cream)] disabled:opacity-60"
                      >
                        {deliveryBusy ? "Checking..." : "Preview Dry-Run"}
                      </button>
                      {deliveryPreview && deliveryPreview.ok && deliveryPreview.dryRun && (
                        <button
                          type="button"
                          data-approve-deliver="true"
                          disabled={deliveryBusy}
                          onClick={() => handleDeliver(false).catch(() => {})}
                          className="rounded-md bg-[#4F46E5] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#4338CA] disabled:opacity-60"
                        >
                          {deliveryPreview.mode === "live_external"
                            ? `Approve & Send Draft to ${data.registry.find((x) => x.id === selectedDeliveryId)?.name ?? selectedDeliveryId}`
                            : "Approve & Stage in WhyIQ Ledger"}
                        </button>
                      )}
                    </div>

                    {deliveryPreview && (
                      <div
                        data-delivery-preview="true"
                        className="space-y-1.5 rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--paper-ink)]">
                            {deliveryPreview.previewSummary || deliveryPreview.error}
                          </span>
                          <span className="font-mono text-xs text-[var(--paper-muted)]">
                            {deliveryPreview.mode}
                          </span>
                        </div>
                        {deliveryPreview.beforeHash && (
                          <div className="truncate font-mono text-xs text-[var(--paper-muted)]">
                            SHA-256: {deliveryPreview.beforeHash.slice(0, 16)}...
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Applied History Ledger */}
            <section className="rounded-xl border border-[var(--paper-line)] bg-[var(--paper-cream)] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--paper-ink)]">
                  Applied History &amp; Rollback Ledger
                </h3>
                <span className="font-mono text-xs text-[var(--paper-muted)]">
                  Standalone local ledger
                </span>
              </div>
              {data.snapshot.ledger.length === 0 ? (
                <p className="m-0 text-xs text-[var(--paper-muted)]">
                  No staged or applied fixes recorded for {data.domain} yet. Every approved change
                  records a SHA-256 before-snapshot for 1-click rollback.
                </p>
              ) : (
                <div className="divide-y divide-[var(--paper-line)]">
                  {data.snapshot.ledger.map((row) => (
                    <div
                      key={row.id}
                      data-ledger-row={row.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--paper-ink)]">{row.title}</div>
                        <div className="truncate text-[var(--paper-muted)]">{row.target}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full border border-[var(--paper-line)] bg-white px-2.5 py-0.5 font-mono text-xs text-[var(--paper-ink)]">
                          {row.status}
                        </span>
                        {row.status !== "rolled_back" && (
                          <button
                            type="button"
                            disabled={busy}
                            data-undo-ledger={row.id}
                            onClick={() => handleRollback(row.id).catch(() => {})}
                            className="rounded border border-[var(--paper-ink)] bg-white px-2.5 py-0.5 text-xs font-semibold text-[var(--paper-ink)] hover:bg-[var(--paper-ink)] hover:text-white disabled:opacity-60"
                          >
                            1-Click Undo
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ── VIEW 03: CONNECTIONS (COMPOSIO-STYLE CATALOG + FILTER RAIL) ──── */}
        {view === "connections" && (
          <ConnectionsCatalogView
            domain={data.domain}
            registry={data.registry}
            reports={data.reports}
            hostName={HOST_META[host].name}
            bindingByConnector={bindingByConnector}
            googleScopeChoice={googleScopeChoice}
            onToggleGoogleScope={(id) =>
              setGoogleScopeChoice((prev) => ({ ...prev, [id]: !prev[id] }))
            }
            onOpenConnector={openConnectorDrawer}
            onOpenReport={(reportId) => {
              setActiveReportId(reportId);
              setDeliveryPreview(null);
              setView("ask");
            }}
            onOpenConnectAi={() => {
              setConnectAiTab("antigravity");
              setConnectAiOpen(true);
            }}
            onOpenCatalogDrawer={openCatalogDrawer}
            onOpenClientPack={() => setClientPackOpen(true)}
            onDetectStack={() => {
              handleDetectStack().catch(() => {});
            }}
            busy={busy}
            detectMsg={detectMsg}
          />
        )}
        </div>
      </main>

      {/* ── SLIDE-OVER INSPECTOR & CATALOG DRAWER ──────────────────────────── */}
      {drawerOpen && (
        <div className="animate-hub-fade-in fixed inset-0 z-[60] flex justify-end bg-black/40">
          <button
            type="button"
            aria-label="Close drawer backdrop"
            className="flex-1 cursor-default"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="animate-hub-drawer-in flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-[var(--paper-line)] bg-white p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between gap-2 border-b border-[var(--paper-line)] pb-3">
              <div className="inline-flex rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setDrawerTab("conn")}
                  className={
                    drawerTab === "conn"
                      ? "rounded bg-white px-3 py-1.5 font-semibold text-[var(--paper-ink)] shadow-sm"
                      : "rounded px-3 py-1.5 text-[var(--paper-muted)]"
                  }
                >
                  Inspector
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab("catalog")}
                  className={
                    drawerTab === "catalog"
                      ? "rounded bg-white px-3 py-1.5 font-semibold text-[var(--paper-ink)] shadow-sm"
                      : "rounded px-3 py-1.5 text-[var(--paper-muted)]"
                  }
                >
                  Catalog ({data.registry.length})
                </button>
              </div>
              <button
                type="button"
                aria-label="Close drawer"
                onClick={() => setDrawerOpen(false)}
                className="rounded p-1 text-[var(--paper-muted)] hover:bg-[var(--paper-cream)] hover:text-[var(--paper-ink)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {drawerTab === "catalog" && (
              <div className="space-y-4">
                <div className="inline-flex w-full rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)] p-0.5 text-xs">
                  {(["all", "input", "delivery"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setCatFilter(f)}
                      className={
                        catFilter === f
                          ? "flex-1 rounded bg-[#092B36] py-1.5 font-semibold text-white"
                          : "flex-1 rounded py-1.5 text-[var(--paper-body)]"
                      }
                    >
                      {f === "all"
                        ? `All (${data.registry.length})`
                        : f === "input"
                          ? `Inputs (${totalInputCount})`
                          : `Delivery (${totalDeliveryCount})`}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--paper-muted)]" />
                  <input
                    type="search"
                    aria-label="Search connections catalog"
                    value={catSearch}
                    onChange={(e) => setCatSearch(e.target.value)}
                    placeholder="Search Merchant Center, WooCommerce, Klaviyo, Clarity, Framer..."
                    className="w-full rounded-md border border-[var(--paper-line)] bg-white py-2 pl-9 pr-3 text-xs text-[var(--paper-ink)] focus:border-[#4F46E5] focus:outline-none"
                  />
                </div>

                <div className="space-y-2">
                  {filteredCatalog.map((c) => {
                    const b = bindingByConnector.get(c.id);
                    return (
                      <div
                        key={c.id}
                        className="flex items-center gap-3 rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)] p-3"
                      >
                        <ConnectorIcon id={c.id} name={c.name} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-[var(--paper-ink)]">
                            {c.name}
                          </div>
                          <div className="truncate text-xs text-[var(--paper-muted)]">
                            {c.stackRole === "input" ? "Input" : "Delivery"} &middot; {c.dirBadge}
                          </div>
                        </div>
                        <button
                          type="button"
                          data-catalog-select={c.id}
                          onClick={() => openConnectorDrawer(c.id)}
                          className="shrink-0 rounded-md bg-[#092B36] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0E3745]"
                        >
                          {b ? "Manage" : "+ Add"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {drawerTab === "conn" && activeConnector && (
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <ConnectorIcon id={activeConnector.id} name={activeConnector.name} />
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-bold text-[var(--paper-ink)]">
                      {activeConnector.fullName}
                    </h3>
                    <div className="text-xs text-[var(--paper-muted)]">{activeConnector.desc}</div>
                    <div className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-[var(--paper-line)] bg-[var(--paper-cream)] px-2 py-0.5 font-mono text-[10px] text-[var(--paper-body)]">
                      Vendor price: {activeConnector.costLabel}
                    </div>
                  </div>
                </div>

                {/* Pull / Send Breakdown */}
                <div className="space-y-3">
                  <div className="rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)] p-3">
                    <div className="mb-1.5 font-mono text-xs font-semibold text-[#065F46]">
                      WHAT WhyIQ PULLS (READ)
                    </div>
                    <ul className="m-0 list-disc space-y-1 pl-4 text-xs text-[var(--paper-body)]">
                      {activeConnector.pulls.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  </div>

                  {activeConnector.sends.length > 0 && (
                    <div className="rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] p-3">
                      <div className="mb-1.5 font-mono text-xs font-semibold text-[#4F46E5]">
                        WHAT WhyIQ CAN SEND ({activeConnector.dirBadge})
                      </div>
                      <ul className="m-0 list-disc space-y-1 pl-4 text-xs text-[var(--paper-ink)]">
                        {activeConnector.sends.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="rounded-lg border border-[var(--paper-line)] bg-white p-3 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-[var(--paper-ink)]">
                      <ShieldCheck className="h-4 w-4 text-[#0B627A]" />
                      {activeConnector.guardrail.title}
                    </div>
                    <p className="m-0 mt-1 leading-relaxed text-[var(--paper-body)]">
                      {activeConnector.guardrail.body}
                    </p>
                  </div>
                </div>

                {/* Connected Binding Controls OR Setup Form */}
                {activeBinding && activeBinding.authStatus !== "builtin" ? (
                  <div className="space-y-4 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#065F46]">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <CheckCircle2 className="h-4 w-4" />
                        Connected ({activeBinding.connMode})
                        {activeBinding.secretHint ? ` · ${activeBinding.secretHint}` : ""}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDisconnect(activeBinding.id, activeConnector.name)}
                        className="inline-flex items-center gap-1 font-semibold text-[#991B1B] hover:underline"
                      >
                        <Unplug className="h-3.5 w-3.5" /> Disconnect
                      </button>
                    </div>

                    <div className="space-y-2 rounded-lg border border-[var(--paper-line)] bg-white p-3 text-xs">
                      <label
                        htmlFor="inspector-property-id"
                        className="block font-semibold text-[var(--paper-ink)]"
                      >
                        Target / Property ID
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="inspector-property-id"
                          type="text"
                          value={propertyIdInput}
                          onChange={(e) => setPropertyIdInput(e.target.value)}
                          placeholder="e.g. sc-domain:site.com, 123456, #growth, owner/repo"
                          className="w-full rounded border border-[var(--paper-line)] bg-white px-2.5 py-1.5 font-mono text-xs text-[var(--paper-ink)]"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handlePatchBinding(
                              activeBinding.id,
                              { propertyId: propertyIdInput.trim(), propertyLabel: propertyIdInput.trim() },
                              "Target property saved",
                            ).catch(() => {})
                          }
                          className="shrink-0 rounded bg-[#092B36] px-2.5 py-1.5 text-xs font-semibold text-white"
                        >
                          Save Target
                        </button>
                      </div>
                    </div>

                    {activeConnector.isMetered && (
                      <div className="space-y-2 rounded-lg border border-[var(--paper-line)] bg-white p-3 text-xs">
                        <label
                          htmlFor="inspector-hard-cap"
                          className="block font-semibold text-[var(--paper-ink)]"
                        >
                          Manual monthly hard spend cap ($ / mo)
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="inspector-hard-cap"
                            type="number"
                            min={0}
                            max={10000}
                            step={1}
                            value={capInput}
                            onChange={(e) => setCapInput(e.target.value)}
                            className="w-full rounded border border-[var(--paper-line)] bg-white px-3 py-1.5 font-mono text-sm font-semibold text-[var(--paper-ink)]"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              const dollars = Math.max(0, Number.parseInt(capInput, 10) || 0);
                              handlePatchBinding(
                                activeBinding.id,
                                { monthlyCapDollars: dollars },
                                `Hard cap updated to $${dollars}/mo`,
                              ).catch(() => {});
                            }}
                            className="shrink-0 rounded bg-[#092B36] px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            Save Cap
                          </button>
                        </div>
                        <p className="m-0 text-xs text-[var(--paper-muted)]">
                          Type 0 to block all paid calls above the $2/mo free WhyIQ Managed pool.
                        </p>
                      </div>
                    )}

                    {activeConnector.feeds.length > 0 && (
                      <div className="space-y-2 rounded-lg border border-[var(--paper-line)] bg-white p-3 text-xs">
                        <div className="font-mono text-xs font-semibold uppercase tracking-wide text-[var(--paper-muted)]">
                          Active data feeds
                        </div>
                        <div className="space-y-2">
                          {activeConnector.feeds.map((feed) => {
                            const checked = activeBinding.enabledFeeds.includes(feed.id);
                            return (
                              <label
                                key={feed.id}
                                className="flex cursor-pointer items-start gap-2.5 text-xs"
                              >
                                <input
                                  type="checkbox"
                                  data-feed-toggle={feed.id}
                                  checked={checked}
                                  disabled={busy || Boolean(feed.locked)}
                                  onChange={() => {
                                    if (feed.locked) return;
                                    const nextFeeds = checked
                                      ? activeBinding.enabledFeeds.filter((id) => id !== feed.id)
                                      : [...activeBinding.enabledFeeds, feed.id];
                                    handlePatchBinding(
                                      activeBinding.id,
                                      { enabledFeeds: nextFeeds },
                                      `${feed.label} ${checked ? "paused" : "enabled"}`,
                                    ).catch(() => {});
                                  }}
                                  className="mt-0.5 h-3.5 w-3.5 rounded border-[var(--paper-line)] accent-[#092B36]"
                                />
                                <span className="min-w-0">
                                  <span className="block font-semibold text-[var(--paper-ink)]">
                                    {feed.label}
                                    {feed.locked ? " (locked)" : ""}
                                  </span>
                                  <span className="block text-[var(--paper-muted)]">
                                    {feed.detail}
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleTestBinding(activeBinding.id).catch(() => {})}
                        className="rounded border border-[var(--paper-ink)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--paper-ink)]"
                      >
                        Test Connection
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handlePatchBinding(
                            activeBinding.id,
                            { isEnabled: !activeBinding.isEnabled },
                            activeBinding.isEnabled ? "Paused connection" : "Resumed connection",
                          ).catch(() => {})
                        }
                        className="rounded border border-[var(--paper-line)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--paper-body)]"
                      >
                        {activeBinding.isEnabled ? "Pause Sync" : "Resume Sync"}
                      </button>
                    </div>
                    {probeMsg && (
                      <div className="rounded bg-white p-2.5 text-xs text-[var(--paper-ink)]">
                        {probeMsg}
                      </div>
                    )}
                  </div>
                ) : activeConnector.authTier === "built_in" ? (
                  <div className="rounded-lg border border-[#CBE4EA] bg-[#EEF7F9] p-3 text-xs text-[#0B627A]">
                    <strong>Built-In:</strong> Always active in your WhyIQ account with zero setup.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* PRIMARY LOW-BARRIER ACTION */}
                    {(activeConnector.primaryAuthKind === "oauth_1click" ||
                      activeConnector.primaryAuthKind === "browser_approve_1click") &&
                      activeConnector.oneClickStartPath && (
                        <div className="space-y-2.5 rounded-xl border border-[var(--paper-line)] bg-[var(--paper-cream)] p-4">
                          <a
                            href={`${activeConnector.oneClickStartPath}${activeConnector.oneClickStartPath.includes("?") ? "&" : "?"}domain=${encodeURIComponent(data.domain)}`}
                            data-connect-oauth={activeConnector.id}
                            className="block w-full rounded-md bg-[#4F46E5] px-4 py-2.5 text-center text-xs font-semibold text-white hover:bg-[#4338CA]"
                          >
                            {activeConnector.oneClickLabel ?? `Continue with ${activeConnector.name}`}
                          </a>
                          <p className="m-0 text-xs leading-relaxed text-[var(--paper-muted)]">
                            {activeConnector.primaryAuthKind === "browser_approve_1click"
                              ? `Opens ${activeConnector.name}'s built-in approval screen and returns here automatically. Zero plugins or secrets to copy.`
                              : `Signs you in directly on ${activeConnector.name} and returns automatically. Zero keys to copy.`}
                          </p>
                        </div>
                      )}

                    {activeConnector.primaryAuthKind === "managed_1click" && (
                      <div className="space-y-3 rounded-xl border border-[var(--paper-line)] bg-[var(--paper-cream)] p-4">
                        <p className="m-0 text-xs leading-relaxed text-[#065F46]">
                          Includes <strong>$2/mo free starter allowance</strong> with zero external
                          accounts or card required.
                        </p>
                        <div className="space-y-1 text-xs">
                          <label
                            htmlFor="setup-hard-cap"
                            className="block font-semibold text-[var(--paper-ink)]"
                          >
                            Manual monthly hard spend cap ($ / mo)
                          </label>
                          <input
                            id="setup-hard-cap"
                            type="number"
                            min={0}
                            max={10000}
                            step={1}
                            value={capInput}
                            onChange={(e) => setCapInput(e.target.value)}
                            className="w-full rounded border border-[var(--paper-line)] bg-white px-3 py-2 font-mono text-sm font-semibold text-[var(--paper-ink)]"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          data-connect-submit={activeConnector.id}
                          onClick={() => handleConnect("managed").catch(() => {})}
                          className="w-full rounded-md bg-[#4F46E5] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#4338CA] disabled:opacity-60"
                        >
                          {busy ? "Saving..." : activeConnector.oneClickLabel ?? `Connect ${activeConnector.name}`}
                        </button>
                      </div>
                    )}

                    {activeConnector.primaryAuthKind === "key_only" && (
                      <div className="space-y-3 rounded-xl border border-[var(--paper-line)] bg-[var(--paper-cream)] p-4">
                        {activeConnector.noOauthReason && (
                          <p className="m-0 text-xs leading-relaxed text-[var(--paper-body)]">
                            {activeConnector.noOauthReason}
                          </p>
                        )}
                        {activeConnector.providerKeyUrl && (
                          <a
                            href={activeConnector.providerKeyUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline"
                          >
                            {activeConnector.providerKeyHint ?? "Open API keys page"}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <div className="space-y-1 text-xs">
                          <label
                            htmlFor="setup-api-key"
                            className="block font-semibold text-[var(--paper-ink)]"
                          >
                            {activeConnector.name} Key / Token (encrypted AES-256-GCM)
                          </label>
                          <input
                            id="setup-api-key"
                            type="password"
                            value={apiKeyInput}
                            onChange={(e) => setApiKeyInput(e.target.value)}
                            placeholder={`Paste ${activeConnector.name} key...`}
                            className="w-full rounded border border-[var(--paper-line)] bg-white px-3 py-2 font-mono text-xs text-[var(--paper-ink)]"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          data-connect-submit={activeConnector.id}
                          onClick={() => handleConnect("byok").catch(() => {})}
                          className="w-full rounded-md bg-[#4F46E5] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#4338CA] disabled:opacity-60"
                        >
                          {busy ? "Saving..." : `Connect ${activeConnector.name}`}
                        </button>
                      </div>
                    )}

                    {/* COLLAPSED SECONDARY OPTIONS */}
                    <details
                      key={`${data.domain}:${activeConnector.id}:fallback`}
                      data-manual-fallback="true"
                      className="rounded-xl border border-[var(--paper-line)] bg-white p-3.5 text-xs"
                    >
                      <summary className="cursor-pointer select-none font-semibold text-[var(--paper-body)] hover:text-[var(--paper-ink)]">
                        {activeConnector.primaryAuthKind === "key_only"
                          ? "More options (target ID or teammate invite)"
                          : "Other connection options (manual key, MCP, or teammate invite)"}
                      </summary>
                      <div className="mt-3 space-y-3 border-t border-[var(--paper-line)] pt-3">
                        <div className="space-y-1">
                          <label
                            htmlFor="setup-property-id"
                            className="block font-semibold text-[var(--paper-ink)]"
                          >
                            Target / Property ID (optional)
                          </label>
                          <input
                            id="setup-property-id"
                            type="text"
                            value={propertyIdInput}
                            onChange={(e) => setPropertyIdInput(e.target.value)}
                            placeholder="e.g. sc-domain:site.com, 123456, #growth, owner/repo"
                            className="w-full rounded border border-[var(--paper-line)] bg-white px-3 py-1.5 font-mono text-xs text-[var(--paper-ink)]"
                          />
                        </div>

                        {activeConnector.primaryAuthKind !== "key_only" && (
                          <div className="space-y-2 border-t border-[var(--paper-line)] pt-3">
                            {activeConnector.providerKeyUrl && (
                              <a
                                href={activeConnector.providerKeyUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-[#4F46E5] hover:underline"
                              >
                                {activeConnector.providerKeyHint ?? "Get API key / token"}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                            <label
                              htmlFor="setup-api-key"
                              className="block font-semibold text-[var(--paper-ink)]"
                            >
                              {activeConnector.id === "radar" || activeConnector.id === "scanner"
                                ? "WhyIQ Personal MCP Token (encrypted AES-256-GCM)"
                                : "Manual API Key / Token (encrypted AES-256-GCM)"}
                            </label>
                            <input
                              id="setup-api-key"
                              type="password"
                              value={apiKeyInput}
                              onChange={(e) => setApiKeyInput(e.target.value)}
                              placeholder={
                                activeConnector.id === "radar" || activeConnector.id === "scanner"
                                  ? "Paste WhyIQ Personal MCP Bearer token..."
                                  : `Paste ${activeConnector.name} key...`
                              }
                              className="w-full rounded border border-[var(--paper-line)] bg-white px-3 py-2 font-mono text-xs text-[var(--paper-ink)]"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              data-connect-submit={activeConnector.id}
                              onClick={() => handleConnect("byok").catch(() => {})}
                              className="w-full rounded-md border border-[var(--paper-ink)] bg-white px-3 py-2 text-xs font-semibold text-[var(--paper-ink)] hover:bg-[var(--paper-ink)] hover:text-white disabled:opacity-60"
                            >
                              {busy ? "Saving..." : "Connect with Key / Token"}
                            </button>
                          </div>
                        )}

                        {activeConnector.officialMcpUrl && (
                          <div className="space-y-1.5 border-t border-[var(--paper-line)] pt-3">
                            <div className="font-semibold text-[var(--paper-ink)]">
                              Official Remote MCP
                            </div>
                            <code className="block break-all rounded border border-[var(--paper-line)] bg-[var(--paper-cream)] p-2 font-mono text-xs text-[var(--paper-ink)]">
                              {activeConnector.officialMcpUrl}
                            </code>
                          </div>
                        )}

                        {activeConnector.supportsDelegatedInvite && (
                          <div className="space-y-2 border-t border-[var(--paper-line)] pt-3">
                            <div className="font-semibold text-[var(--paper-ink)]">
                              No admin access? Send a 72-hour teammate invite
                            </div>
                            <input
                              type="text"
                              value={inviteHint}
                              onChange={(e) => setInviteHint(e.target.value)}
                              placeholder="Teammate label or email (optional)"
                              className="w-full rounded border border-[var(--paper-line)] bg-white px-3 py-1.5 text-xs text-[var(--paper-ink)]"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              data-create-invite-btn="true"
                              onClick={() => handleCreateInvite().catch(() => {})}
                              className="w-full rounded border border-[var(--paper-ink)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--paper-ink)] hover:bg-[var(--paper-ink)] hover:text-white"
                            >
                              Generate 72h Invite Link
                            </button>
                            {createdInviteUrl && (
                              <div className="space-y-1.5 rounded border border-[#A7F3D0] bg-[#ECFDF5] p-2.5">
                                <code
                                  data-created-invite-url="true"
                                  className="block break-all font-mono text-xs text-[#065F46]"
                                >
                                  {createdInviteUrl}
                                </code>
                                <button
                                  type="button"
                                  onClick={() => copyText(createdInviteUrl, "Copied 72h invite link")}
                                  className="font-semibold text-[#065F46] underline"
                                >
                                  Copy link
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </details>
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      <ConnectAiModal
        open={connectAiOpen}
        onClose={() => setConnectAiOpen(false)}
        mcpUrl={mcpEndpointUrl}
        onCopy={copyText}
        initialTab={connectAiTab}
      />

      <ClientPackModal
        open={clientPackOpen}
        onClose={() => setClientPackOpen(false)}
        domain={data.domain}
        registry={data.registry}
        onCopy={copyText}
      />

      <CommandSearchModal
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        registry={data.registry}
        reports={data.reports}
        playbooks={PLAYBOOKS}
        onOpenConnector={openConnectorDrawer}
        onOpenReport={(reportId) => {
          setActiveReportId(reportId);
          setDeliveryPreview(null);
          setView("ask");
        }}
        onRunPlaybook={(pb) => {
          setActiveReportId(pb.reportId);
          setDeliveryPreview(null);
          setView("ask");
          handleAsk(pb.prompt).catch(() => {});
        }}
        onSyncAll={() => {
          handleSync().catch(() => {});
        }}
        onOpenConnectAi={() => {
          setConnectAiTab("antigravity");
          setConnectAiOpen(true);
        }}
        onOpenClientPack={() => setClientPackOpen(true)}
      />

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-[#092B36] px-4 py-2 text-xs font-semibold text-white shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
