"use client";

import React, { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  Home,
  Layers,
  Link2,
  Menu,
  Plug,
  Search,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";

export type HubViewId = "truth" | "ask" | "connections";

const PROMO_CARDS = [
  {
    badge: "Instant",
    title: "$2 Free Starter Pool",
    body: "Pull live SERP and competitor snapshots with DataForSEO and Semrush using hard monthly caps and zero API keys.",
  },
  {
    badge: "Agency",
    title: "1-Link Client Pack",
    body: "Send one branded 72-hour checklist link so clients approve Google, Shopify, and Slack without seats.",
  },
  {
    badge: "Safe",
    title: "Draft-Only + 1-Click Undo",
    body: "Every external write checks the Honesty Gate, saves a SHA-256 snapshot, and rolls back in one click.",
  },
] as const;

function money(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

export function HubSidebar({
  view,
  onChangeView,
  connectorCount,
  reportCount,
  liveCount,
  domain,
  domainDraft,
  onDomainDraftChange,
  onSubmitDomain,
  availableDomains,
  onSelectDomain,
  freeUsedCents,
  freeAllowanceCents,
  onOpenSearch,
  onOpenConnectAi,
  onOpenClientPack,
}: {
  view: HubViewId;
  onChangeView: (next: HubViewId) => void;
  connectorCount: number;
  reportCount: number;
  liveCount: number;
  domain: string;
  domainDraft: string;
  onDomainDraftChange: (v: string) => void;
  onSubmitDomain: (nextDomain: string) => void;
  availableDomains: string[];
  onSelectDomain: (nextDomain: string) => void;
  freeUsedCents: number;
  freeAllowanceCents: number;
  onOpenSearch: () => void;
  onOpenConnectAi: () => void;
  onOpenClientPack: () => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [promoIndex, setPromoIndex] = useState(0);
  const [promoDismissed, setPromoDismissed] = useState(false);

  const promo = PROMO_CARDS[promoIndex % PROMO_CARDS.length];

  const renderInner = (isMobileDrawer: boolean) => {
    const closeIfMobile = () => {
      if (isMobileDrawer) setMobileOpen(false);
    };

    const navBtnClass = (active: boolean) =>
      `group flex h-9 w-full items-center justify-between gap-2 rounded-md px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#4F46E5]/30 ${
        active
          ? "bg-[var(--paper-cream)] font-medium text-[var(--paper-ink)] shadow-[var(--shadow-raised)]"
          : "font-normal text-[var(--paper-body)] hover:bg-[var(--paper-cream)] hover:text-[var(--paper-ink)]"
      }`;

    const iconClass = (active: boolean) =>
      `h-[17px] w-[17px] shrink-0 transition-opacity ${
        active ? "opacity-100 text-[var(--paper-ink)]" : "opacity-60 group-hover:opacity-100"
      }`;

    return (
      <div className="flex h-full flex-col bg-white">
        {/* Sidebar Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--paper-line)] px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--paper-ink)] font-mono text-[11px] font-bold text-white">
              W
            </span>
            <span className="truncate text-sm font-semibold tracking-tight text-[var(--paper-ink)]">
              WhyIQ
            </span>
            <span className="rounded border border-[#4F46E5]/30 bg-[#4F46E5]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#4F46E5]">
              HUB
            </span>
          </div>
          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="rounded-md p-1 text-[var(--paper-muted)] hover:bg-[var(--paper-cream)] hover:text-[var(--paper-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-[#16A34A]"
              title={`${liveCount} live connection${liveCount === 1 ? "" : "s"}`}
            />
          )}
        </div>

        {/* Search + Primary Nav */}
        <div className="flex-1 overflow-y-auto px-3 py-3">
          <button
            type="button"
            data-open-command-search="true"
            onClick={() => {
              closeIfMobile();
              onOpenSearch();
            }}
            className="mb-3 flex h-9 w-full items-center justify-between gap-2 rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)]/60 px-2.5 text-sm text-[var(--paper-muted)] shadow-[var(--shadow-raised)] transition-colors hover:bg-[var(--paper-cream)] hover:text-[var(--paper-ink)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#4F46E5]/30"
          >
            <span className="flex items-center gap-2">
              <Search className="h-4 w-4 opacity-70" />
              Search
            </span>
            <kbd className="rounded border border-[var(--paper-line)] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[var(--paper-muted)]">
              ⌘K
            </kbd>
          </button>

          <nav className="space-y-1" aria-label="Workspace navigation">
            <button
              type="button"
              data-hub-tab={!isMobileDrawer ? "truth" : undefined}
              onClick={() => {
                onChangeView("truth");
                closeIfMobile();
              }}
              className={navBtnClass(view === "truth")}
            >
              <span className="flex items-center gap-2.5">
                <Home className={iconClass(view === "truth")} />
                Home
              </span>
            </button>

            <button
              type="button"
              data-hub-tab={!isMobileDrawer ? "connections" : undefined}
              onClick={() => {
                onChangeView("connections");
                closeIfMobile();
              }}
              className={navBtnClass(view === "connections")}
            >
              <span className="flex items-center gap-2.5">
                <Layers className={iconClass(view === "connections")} />
                Connections
              </span>
              <span className="font-mono text-xs tabular-nums text-[var(--paper-muted)]">
                {connectorCount}
              </span>
            </button>

            <button
              type="button"
              data-hub-tab={!isMobileDrawer ? "ask" : undefined}
              onClick={() => {
                onChangeView("ask");
                closeIfMobile();
              }}
              className={navBtnClass(view === "ask")}
            >
              <span className="flex items-center gap-2.5">
                <Sparkles className={iconClass(view === "ask")} />
                Playbooks &amp; Reports
              </span>
              <span className="font-mono text-xs tabular-nums text-[var(--paper-muted)]">
                {reportCount}
              </span>
            </button>

            <div className="my-2 border-t border-[var(--paper-line)]" />

            <button
              type="button"
              data-open-connect-ai={!isMobileDrawer ? "true" : undefined}
              onClick={() => {
                closeIfMobile();
                onOpenConnectAi();
              }}
              className={navBtnClass(false)}
            >
              <span className="flex items-center gap-2.5">
                <Plug className={iconClass(false)} />
                Connect AI
              </span>
            </button>

            <button
              type="button"
              data-open-client-pack={!isMobileDrawer ? "true" : undefined}
              onClick={() => {
                closeIfMobile();
                onOpenClientPack();
              }}
              className={navBtnClass(false)}
            >
              <span className="flex items-center gap-2.5">
                <Link2 className={iconClass(false)} />
                Client Pack
              </span>
            </button>
          </nav>
        </div>

        {/* Pinned Promo Carousel */}
        {!promoDismissed && (
          <div className="mx-3 mb-3 rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)]/70 p-3 shadow-[var(--shadow-raised)]">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-[#4F46E5]/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#4F46E5]">
                {promo.badge}
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Previous tip"
                  onClick={() => setPromoIndex((i) => (i - 1 + PROMO_CARDS.length) % PROMO_CARDS.length)}
                  className="rounded p-0.5 text-[var(--paper-muted)] hover:bg-white hover:text-[var(--paper-ink)]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Next tip"
                  onClick={() => setPromoIndex((i) => (i + 1) % PROMO_CARDS.length)}
                  className="rounded p-0.5 text-[var(--paper-muted)] hover:bg-white hover:text-[var(--paper-ink)]"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Dismiss tip"
                  onClick={() => setPromoDismissed(true)}
                  className="rounded p-0.5 text-[var(--paper-muted)] hover:bg-white hover:text-[var(--paper-ink)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="mt-2 text-xs font-semibold text-[var(--paper-ink)]">{promo.title}</div>
            <p className="m-0 mt-1 text-[11px] leading-relaxed text-[var(--paper-muted)]">
              {promo.body}
            </p>
          </div>
        )}

        {/* Footer Wallet + Workspace Domain Switcher */}
        <div className="shrink-0 border-t border-[var(--paper-line)] px-3 py-3 space-y-2.5">
          <div className="flex items-center justify-between rounded-md px-2 py-1.5 text-xs text-[var(--paper-body)]">
            <span className="flex items-center gap-2 font-medium">
              <Wallet className="h-3.5 w-3.5 text-[#4F46E5]" />
              Free Pool
            </span>
            <span className="font-mono text-xs font-semibold tabular-nums text-[var(--paper-ink)]">
              {money(freeUsedCents)} / {money(freeAllowanceCents)}
            </span>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cleaned = domainDraft.trim();
              if (cleaned) {
                onSubmitDomain(cleaned);
                closeIfMobile();
              }
            }}
            className="space-y-1.5 rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)]/60 p-2"
          >
            <div className="flex items-center gap-1.5 px-0.5 text-[11px] font-medium text-[var(--paper-muted)]">
              <Globe className="h-3 w-3 shrink-0" />
              <span className="truncate font-mono text-[var(--paper-ink)]">{domain}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                aria-label="Workspace domain"
                value={domainDraft}
                onChange={(e) => onDomainDraftChange(e.target.value)}
                placeholder="example.com"
                className="min-w-0 flex-1 rounded-md border border-[var(--paper-line)] bg-white px-2 py-1 font-mono text-[11px] text-[var(--paper-ink)] focus:border-[#4F46E5] focus:outline-none"
              />
              <button
                type="submit"
                className="shrink-0 rounded-md border border-[var(--paper-line)] bg-white px-2 py-1 text-[11px] font-semibold text-[var(--paper-ink)] hover:bg-[var(--paper-ink)] hover:text-white transition-colors"
              >
                Switch
              </button>
            </div>
            {availableDomains.length > 1 && (
              <select
                aria-label="Switch domain"
                value={domain}
                onChange={(e) => {
                  onSelectDomain(e.target.value);
                  closeIfMobile();
                }}
                className="w-full rounded-md border border-[var(--paper-line)] bg-white px-2 py-1 font-mono text-[11px] text-[var(--paper-ink)]"
              >
                {availableDomains.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}
          </form>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Fixed 256px Sidebar */}
      <aside className="hidden h-full w-64 shrink-0 border-r border-[var(--paper-line)] bg-white lg:block">
        {renderInner(false)}
      </aside>

      {/* Mobile Compact Header Bar (< 1024px) */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--paper-line)] bg-white px-3 lg:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setMobileOpen(true)}
            className="rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)] p-1.5 text-[var(--paper-ink)]"
          >
            <Menu className="h-4 w-4" />
          </button>
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--paper-ink)] font-mono text-[11px] font-bold text-white">
            W
          </span>
          <span className="truncate text-sm font-semibold text-[var(--paper-ink)]">{domain}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Open command search"
            className="rounded-md border border-[var(--paper-line)] bg-white p-1.5 text-[var(--paper-muted)]"
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onOpenConnectAi}
            className="rounded-md bg-[#4F46E5] px-2.5 py-1.5 text-xs font-semibold text-white"
          >
            Connect AI
          </button>
        </div>
      </div>

      {/* Mobile Slide-Over Nav Drawer */}
      {mobileOpen && (
        <div
          className="animate-hub-fade-in fixed inset-0 z-[60] flex bg-black/35 lg:hidden"
          onClick={() => setMobileOpen(false)}
        >
          <div
            className="animate-hub-drawer-in h-full w-72 max-w-[85vw] border-r border-[var(--paper-line)] bg-white shadow-xl"
            style={{ animationName: "hub-fade-in" }}
            onClick={(e) => e.stopPropagation()}
          >
            {renderInner(true)}
          </div>
        </div>
      )}
    </>
  );
}
