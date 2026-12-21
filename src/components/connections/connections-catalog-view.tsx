"use client";

import React, { useMemo, useState } from "react";
import { CheckCircle2, Filter, GitBranch, LayoutGrid, Plus, Search, X, Zap } from "lucide-react";
import { CONNECTOR_LOGOS } from "./connector-logos";
import { ConnectionsWireView } from "./connections-wire-view";
import type { ConnectorBindingView, ConnectorManifest, ReportManifest, VendorPricingTier } from "@/lib/connectors/types";

function VendorPricePill({ tier }: { tier: VendorPricingTier }) {
  if (tier === "starter_pool") {
    return (
      <span
        title="$2/mo starter pool included; vendor API is metered"
        className="inline-flex items-center gap-0.5 rounded-full bg-[#4F46E5]/10 px-1.5 py-px font-mono text-[10px] font-semibold text-[#4F46E5]"
      >
        <Zap className="h-2.5 w-2.5" /> Instant
      </span>
    );
  }
  if (tier === "free" || tier === "built_in") {
    return (
      <span
        title="Free from vendor; no hub connection fee"
        className="rounded-full bg-[#ECFDF5] px-1.5 py-px font-mono text-[10px] font-semibold text-[#15803D]"
      >
        Free
      </span>
    );
  }
  if (tier === "free_tier") {
    return (
      <span
        title="Vendor offers a free tier; no hub connection fee"
        className="rounded-full bg-[#0B627A]/10 px-1.5 py-px font-mono text-[10px] font-semibold text-[#0B627A]"
      >
        Free tier
      </span>
    );
  }
  return (
    <span
      title="Requires a paid plan with this vendor; no hub connection fee"
      className="rounded-full border border-[var(--paper-line)] bg-[var(--paper-cream)] px-1.5 py-px font-mono text-[10px] font-medium text-[var(--paper-muted)]"
    >
      Vendor plan
    </span>
  );
}

type SegmentTab = "all" | "connected" | "input" | "delivery";
type SortOrder = "recommended" | "connected" | "name";
type ViewMode = "catalog" | "wire";

const CANONICAL_CATEGORY_ORDER = [
  "AI Visibility & Page CRO",
  "Search & Web Traffic",
  "Product & Behavior",
  "Authority & SERP",
  "Ecommerce & Revenue",
  "Website & CMS (Draft-Only)",
  "Code & Edge",
  "Team & Human Channels",
] as const;

function money(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

function isBindingHealthyLive(b: ConnectorBindingView | undefined): boolean {
  if (!b || !b.isEnabled) return false;
  if (b.authStatus === "builtin") return true;
  if (b.authStatus !== "active") return false;
  if (b.lastSyncStatus === "not_configured" || b.lastSyncStatus === "error") return false;
  return true;
}

function badgeMeta(b: ConnectorBindingView | undefined): { label: string; tone: "live" | "warn" | "paused" | "connect" } {
  if (!b) return { label: "Connect", tone: "connect" };
  if (!b.isEnabled) return { label: "Paused", tone: "paused" };
  if (isBindingHealthyLive(b)) return { label: "Live", tone: "live" };
  return { label: "Needs Auth", tone: "warn" };
}

function CardLogo({ id, name }: { id: string; name: string }) {
  const src = CONNECTOR_LOGOS[id];
  if (src) {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)] p-1.5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={name} width={20} height={20} className="h-5 w-5 object-contain" />
      </span>
    );
  }
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--paper-line)] bg-[#092B36] text-xs font-semibold text-white">
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function ConnectionsCatalogView({
  domain,
  registry,
  reports,
  hostName,
  bindingByConnector,
  googleScopeChoice,
  onToggleGoogleScope,
  onOpenConnector,
  onOpenReport,
  onOpenConnectAi,
  onOpenCatalogDrawer,
  onOpenClientPack,
  onDetectStack,
  busy,
  detectMsg,
}: {
  domain: string;
  registry: readonly ConnectorManifest[];
  reports: readonly ReportManifest[];
  hostName: string;
  bindingByConnector: Map<string, ConnectorBindingView>;
  googleScopeChoice: Record<string, boolean>;
  onToggleGoogleScope: (id: string) => void;
  onOpenConnector: (connectorId: string) => void;
  onOpenReport: (reportId: string) => void;
  onOpenConnectAi: () => void;
  onOpenCatalogDrawer: (role: "input" | "delivery") => void;
  onOpenClientPack: () => void;
  onDetectStack: () => void;
  busy: boolean;
  detectMsg: string | null;
}) {
  const [viewMode, setViewMode] = useState<ViewMode>("catalog");
  const [segment, setSegment] = useState<SegmentTab>("all");
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [instantOnly, setInstantOnly] = useState(false);
  const [oauthOnly, setOauthOnly] = useState(false);
  const [sortOrder, setSortOrder] = useState<SortOrder>("recommended");
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of registry) {
      map.set(c.subGroup, (map.get(c.subGroup) ?? 0) + 1);
    }
    return [...map.entries()];
  }, [registry]);

  const connectedCount = useMemo(
    () => registry.filter((c) => bindingByConnector.has(c.id)).length,
    [registry, bindingByConnector],
  );
  const inputCount = useMemo(() => registry.filter((c) => c.stackRole === "input").length, [registry]);
  const deliveryCount = useMemo(() => registry.filter((c) => c.stackRole === "delivery").length, [registry]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = registry.filter((c) => {
      if (segment === "connected" && !bindingByConnector.has(c.id)) return false;
      if (segment === "input" && c.stackRole !== "input") return false;
      if (segment === "delivery" && c.stackRole !== "delivery") return false;
      if (selectedCategory !== "all" && c.subGroup !== selectedCategory) return false;
      if (instantOnly && c.primaryAuthKind !== "managed_1click") return false;
      if (oauthOnly && c.primaryAuthKind !== "oauth_1click" && c.primaryAuthKind !== "browser_approve_1click") return false;
      if (q) {
        const hay = [c.name, c.fullName, c.desc, c.subGroup, ...c.pulls, ...c.sends].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortOrder === "name") {
      return [...list].sort((a, b) => a.name.localeCompare(b.name));
    }
    if (sortOrder === "connected") {
      return [...list].sort((a, b) => {
        const aOn = bindingByConnector.has(a.id) ? 0 : 1;
        const bOn = bindingByConnector.has(b.id) ? 0 : 1;
        return aOn - bOn || a.name.localeCompare(b.name);
      });
    }
    return list;
  }, [registry, bindingByConnector, segment, search, selectedCategory, instantOnly, oauthOnly, sortOrder]);

  const groupedSections = useMemo(() => {
    const byCat = new Map<string, ConnectorManifest[]>();
    for (const c of filtered) {
      const existing = byCat.get(c.subGroup);
      if (existing) existing.push(c);
      else byCat.set(c.subGroup, [c]);
    }
    const ordered: Array<{ category: string; items: ConnectorManifest[]; role: "input" | "delivery" }> = [];
    for (const cat of CANONICAL_CATEGORY_ORDER) {
      const items = byCat.get(cat);
      if (items && items.length > 0) {
        ordered.push({ category: cat, items, role: items[0].stackRole });
        byCat.delete(cat);
      }
    }
    for (const [cat, items] of byCat.entries()) {
      if (items.length > 0) {
        ordered.push({ category: cat, items, role: items[0].stackRole });
      }
    }
    return ordered;
  }, [filtered]);

  const allGoogleLive = ["gsc", "ga4", "gmc"].every((id) => isBindingHealthyLive(bindingByConnector.get(id)));

  const renderFilterRail = () => (
    <div className="space-y-3">
      <div className="rounded-lg border border-[var(--paper-line)] bg-white p-3.5 shadow-[var(--shadow-raised)]">
        <div className="text-xs font-semibold text-[var(--paper-ink)]">Filter &amp; Sort</div>
        <div className="mt-2.5 space-y-2.5">
          <div>
            <label htmlFor="catalog-sort" className="block text-[11px] font-medium text-[var(--paper-muted)]">
              Sort order
            </label>
            <select
              id="catalog-sort"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as SortOrder)}
              className="mt-1 h-8 w-full rounded-md border border-[var(--paper-line)] bg-white px-2 text-xs text-[var(--paper-ink)] focus:border-[#4F46E5] focus:outline-none"
            >
              <option value="recommended">Recommended</option>
              <option value="connected">Connected first</option>
              <option value="name">Name (A-Z)</option>
            </select>
          </div>

          <button
            type="button"
            data-filter-instant="true"
            onClick={() => setInstantOnly((v) => !v)}
            className={`flex w-full items-center justify-between rounded-md border px-2.5 py-2 text-xs font-medium transition-colors ${
              instantOnly
                ? "border-[#4F46E5] bg-[#4F46E5]/10 text-[#4F46E5]"
                : "border-[var(--paper-line)] bg-[var(--paper-cream)]/60 text-[var(--paper-body)] hover:bg-[var(--paper-cream)]"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5" />
              Instant ($2 Free)
            </span>
            <span className="rounded-full bg-[#4F46E5]/15 px-1.5 py-px font-mono text-[10px] font-semibold text-[#4F46E5]">
              {instantOnly ? "ON" : "2"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setOauthOnly((v) => !v)}
            className={`flex w-full items-center justify-between rounded-md border px-2.5 py-2 text-xs font-medium transition-colors ${
              oauthOnly
                ? "border-[#0B627A] bg-[#0B627A]/10 text-[#0B627A]"
                : "border-[var(--paper-line)] bg-[var(--paper-cream)]/60 text-[var(--paper-body)] hover:bg-[var(--paper-cream)]"
            }`}
          >
            <span>1-Click OAuth only</span>
            <span className="font-mono text-[10px] text-[var(--paper-muted)]">{oauthOnly ? "ON" : "18"}</span>
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-[var(--paper-line)] bg-white p-2 shadow-[var(--shadow-raised)]">
        <div className="px-2 py-1.5 text-xs font-semibold text-[var(--paper-ink)]">Categories</div>
        <div className="space-y-0.5">
          <button
            type="button"
            data-filter-category="all"
            onClick={() => {
              setSelectedCategory("all");
              setMobileFilterOpen(false);
            }}
            className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
              selectedCategory === "all"
                ? "bg-[var(--paper-cream)] font-semibold text-[var(--paper-ink)]"
                : "text-[var(--paper-body)] hover:bg-[var(--paper-cream)]/70"
            }`}
          >
            <span className="truncate">All categories</span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--paper-muted)]">{registry.length}</span>
          </button>
          {categoryCounts.map(([cat, count]) => (
            <button
              key={cat}
              type="button"
              data-filter-category={cat}
              onClick={() => {
                setSelectedCategory(cat);
                setMobileFilterOpen(false);
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                selectedCategory === cat
                  ? "bg-[var(--paper-cream)] font-semibold text-[var(--paper-ink)]"
                  : "text-[var(--paper-body)] hover:bg-[var(--paper-cream)]/70"
              }`}
            >
              <span className="truncate">{cat}</span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--paper-muted)]">{count}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)]/70 px-3 py-2 text-[11px] leading-relaxed text-[var(--paper-muted)]">
        <strong className="font-semibold text-[var(--paper-ink)]">Hub connections are free.</strong>{" "}
        Price badges show <strong className="font-medium text-[var(--paper-body)]">vendor pricing</strong>, not a fee from us.
      </div>

      <button
        type="button"
        onClick={onOpenClientPack}
        className="w-full rounded-lg border border-dashed border-[var(--paper-line)] bg-transparent px-3 py-2.5 text-xs font-semibold text-[var(--paper-body)] transition-colors hover:bg-white hover:text-[var(--paper-ink)]"
      >
        Send 1-Link Client Pack &rarr;
      </button>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Catalog / Wire View Toggle */}
          <div
            role="group"
            aria-label="Connections layout mode"
            className="inline-flex h-9 items-center rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)] p-[3px]"
          >
            <button
              type="button"
              data-view-mode="catalog"
              aria-pressed={viewMode === "catalog"}
              onClick={() => setViewMode("catalog")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${
                viewMode === "catalog"
                  ? "bg-white text-[var(--paper-ink)] shadow-[var(--shadow-raised)]"
                  : "text-[var(--paper-muted)] hover:text-[var(--paper-ink)]"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Catalog
            </button>
            <button
              type="button"
              data-view-mode="wire"
              aria-pressed={viewMode === "wire"}
              onClick={() => setViewMode("wire")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${
                viewMode === "wire"
                  ? "bg-white text-[var(--paper-ink)] shadow-[var(--shadow-raised)]"
                  : "text-[var(--paper-muted)] hover:text-[var(--paper-ink)]"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              Wire View
            </button>
          </div>

          {viewMode === "catalog" && (
            <div
              role="tablist"
              aria-label="Connections filter tabs"
              className="inline-flex h-9 items-center rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)] p-[3px]"
            >
              {(
                [
                  { id: "all", label: `All ${registry.length}` },
                  { id: "connected", label: `Connected ${connectedCount}` },
                  { id: "input", label: `Inputs ${inputCount}` },
                  { id: "delivery", label: `Delivery ${deliveryCount}` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={segment === t.id}
                  onClick={() => setSegment(t.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${
                    segment === t.id
                      ? "bg-white text-[var(--paper-ink)] shadow-[var(--shadow-raised)]"
                      : "text-[var(--paper-muted)] hover:text-[var(--paper-ink)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === "catalog" && (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--paper-muted)]" />
                <input
                  type="text"
                  aria-label="Filter connections"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search tools..."
                  className="h-9 w-44 rounded-md border border-[var(--paper-line)] bg-white pl-8 pr-3 text-xs text-[var(--paper-ink)] shadow-[var(--shadow-raised)] focus:border-[#4F46E5] focus:outline-none sm:w-56"
                />
              </div>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--paper-line)] bg-white px-3 text-xs font-semibold text-[var(--paper-ink)] shadow-[var(--shadow-raised)] lg:hidden"
              >
                <Filter className="h-3.5 w-3.5" /> Filter
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => onOpenCatalogDrawer("input")}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#4F46E5] px-3 text-xs font-semibold text-white hover:bg-[#4338CA]"
          >
            <Plus className="h-3.5 w-3.5" /> Add Input
          </button>
          <button
            type="button"
            onClick={() => onOpenCatalogDrawer("delivery")}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--paper-line)] bg-white px-3 text-xs font-semibold text-[var(--paper-ink)] hover:bg-[var(--paper-cream)]"
          >
            <Plus className="h-3.5 w-3.5" /> Add Delivery Tool
          </button>
        </div>
      </div>

      {/* Compact Google 3-in-1 Strip */}
      {!allGoogleLive && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--paper-line)] bg-white px-4 py-3 shadow-[var(--shadow-raised)]">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--paper-ink)]">
              Google 3-in-1 Read-Only Bundle
            </div>
            <div className="text-[11px] text-[var(--paper-muted)]">
              Connect Search Console, GA4, and Merchant Center in one approval with automatic property discovery.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "gsc", label: "Search Console" },
                { id: "ga4", label: "GA4" },
                { id: "gmc", label: "Merchant" },
              ] as const
            ).map((item) => (
              <label
                key={item.id}
                className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)] px-2.5 py-1 text-xs font-medium text-[var(--paper-ink)]"
              >
                <input
                  type="checkbox"
                  checked={Boolean(googleScopeChoice[item.id])}
                  onChange={() => onToggleGoogleScope(item.id)}
                  className="accent-[#4F46E5]"
                />
                {item.label}
              </label>
            ))}
            <button
              type="button"
              disabled={busy}
              onClick={onDetectStack}
              className="rounded-md border border-[var(--paper-line)] bg-white px-2.5 py-1.5 text-xs font-semibold text-[var(--paper-ink)] hover:bg-[var(--paper-cream)] disabled:opacity-60"
            >
              Detect Stack
            </button>
            <a
              href={`/api/connections/oauth/google/start?domain=${encodeURIComponent(domain)}&scopes=${encodeURIComponent(
                Object.entries(googleScopeChoice)
                  .filter(([, on]) => on)
                  .map(([id]) => id)
                  .join(",") || "gsc",
              )}`}
              className="rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4338CA]"
            >
              Continue with Google
            </a>
          </div>
          {detectMsg && <p className="m-0 w-full text-[11px] text-[#0B627A]">{detectMsg}</p>}
        </div>
      )}

      {/* Wire View Mode vs Categorized Catalog Mode */}
      {viewMode === "wire" ? (
        <ConnectionsWireView
          registry={registry}
          reports={reports}
          bindingByConnector={bindingByConnector}
          hostName={hostName}
          onOpenConnector={onOpenConnector}
          onOpenReport={onOpenReport}
          onOpenConnectAi={onOpenConnectAi}
        />
      ) : (
        <div className="flex items-start gap-5">
          <div className="min-w-0 flex-1 space-y-6">
            <p className="m-0 text-xs text-[var(--paper-muted)]">
              <strong className="font-semibold text-[var(--paper-ink)]">All hub connections are free.</strong>{" "}
              <span className="font-medium text-[#15803D]">Free</span>,{" "}
              <span className="font-medium text-[#0B627A]">Free tier</span>, and{" "}
              <span className="font-medium text-[var(--paper-body)]">Vendor plan</span> labels reflect the{" "}
              <strong className="font-medium text-[var(--paper-body)]">vendor&apos;s own pricing</strong>, not a fee from us.
            </p>
            {groupedSections.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--paper-line)] bg-white px-6 py-12 text-center">
                <div className="text-sm font-semibold text-[var(--paper-ink)]">No matching connectors</div>
                <p className="m-0 mt-1 text-xs text-[var(--paper-muted)]">
                  Try clearing a category filter or search term.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSegment("all");
                    setSelectedCategory("all");
                    setInstantOnly(false);
                    setOauthOnly(false);
                    setSearch("");
                  }}
                  className="mt-3 rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)] px-3 py-1.5 text-xs font-semibold text-[var(--paper-ink)]"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              <>
                {groupedSections.map((section) => (
                  <section
                    key={section.category}
                    data-category-section={section.category}
                    className="space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--paper-line)] pb-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold text-[var(--paper-ink)]">
                          {section.category}
                        </h2>
                        <span
                          className={
                            section.role === "input"
                              ? "rounded-full bg-[#0B627A]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#0B627A]"
                              : "rounded-full bg-[#4F46E5]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#4F46E5]"
                          }
                        >
                          {section.role === "input" ? "Inputs · Read" : "Delivery · Draft-Only"}
                        </span>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-[var(--paper-muted)]">
                        {section.items.length}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
                      {section.items.map((c) => {
                        const b = bindingByConnector.get(c.id);
                        const badge = badgeMeta(b);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            data-conn-row={c.id}
                            onClick={() => onOpenConnector(c.id)}
                            className="animate-hub-list-reveal group flex min-h-[76px] w-full items-center gap-3 rounded-lg border border-[var(--paper-line)] bg-white p-3.5 text-left transition-all duration-200 hover:border-[#D4D1C7] hover:shadow-[var(--shadow-card)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#4F46E5]/30"
                          >
                            <CardLogo id={c.id} name={c.name} />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-sm font-semibold text-[var(--paper-ink)]">
                                  {c.name}
                                </span>
                                <VendorPricePill tier={c.vendorPricingTier} />
                              </div>
                              <div className="mt-0.5 truncate text-xs text-[var(--paper-muted)]">
                                {b
                                  ? b.authStatus === "builtin"
                                    ? "Built-In workflow"
                                    : b.connMode === "managed"
                                      ? `Managed · ${money(b.monthlyCapCents)}/mo cap`
                                      : `${b.secretHint ?? b.connMode} · ${b.enabledFeeds.length} feeds`
                                  : `${c.feeds.length} feeds · Vendor: ${c.costLabel}`}
                              </div>
                            </div>
                            {badge.tone === "live" ? (
                              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#16A34A]">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Live
                              </span>
                            ) : badge.tone === "warn" ? (
                              <span className="shrink-0 rounded-full bg-[#FFFBEB] px-2.5 py-0.5 text-[11px] font-semibold text-[#92400E]">
                                Needs Auth
                              </span>
                            ) : badge.tone === "paused" ? (
                              <span className="shrink-0 rounded-full border border-[var(--paper-line)] bg-[var(--paper-cream)] px-2.5 py-0.5 text-[11px] text-[var(--paper-muted)]">
                                Paused
                              </span>
                            ) : (
                              <span className="shrink-0 rounded-full border border-[var(--paper-line)] bg-[var(--paper-cream)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--paper-body)] transition-colors group-hover:border-[#4F46E5]/40 group-hover:text-[#4F46E5]">
                                Connect
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}

                {/* Dashed cross-sell / client onboarding card */}
                <button
                  type="button"
                  onClick={onOpenClientPack}
                  className="flex min-h-[72px] w-full flex-col items-center justify-center rounded-lg border border-dashed border-[var(--paper-line)] bg-transparent p-3.5 text-center transition-colors duration-200 hover:border-[#4F46E5]/50 hover:bg-white"
                >
                  <span className="text-xs font-semibold text-[var(--paper-ink)]">
                    Onboarding a client?
                  </span>
                  <span className="mt-0.5 text-[11px] text-[var(--paper-muted)]">
                    Send a 1-link 72h Client Pack &rarr;
                  </span>
                </button>
              </>
            )}
          </div>

          {/* Desktop Persistent 256px Right Filter Rail */}
          <aside className="hidden w-64 shrink-0 lg:block">{renderFilterRail()}</aside>
        </div>
      )}

      {/* Mobile Filter Drawer */}
      {mobileFilterOpen && (
        <div
          className="animate-hub-fade-in fixed inset-0 z-[60] flex justify-end bg-black/35 lg:hidden"
          onClick={() => setMobileFilterOpen(false)}
        >
          <div
            className="animate-hub-drawer-in h-full w-80 max-w-[90vw] overflow-y-auto border-l border-[var(--paper-line)] bg-[var(--paper-bg)] p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold text-[var(--paper-ink)]">Filters &amp; Categories</span>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                aria-label="Close filters"
                className="rounded-md p-1 text-[var(--paper-muted)] hover:bg-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderFilterRail()}
          </div>
        </div>
      )}
    </div>
  );
}
