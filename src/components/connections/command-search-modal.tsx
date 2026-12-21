"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, FileText, Layers, Link2, Plug, RefreshCw, Search, Sparkles } from "lucide-react";
import type { ConnectorManifest, ReportManifest } from "@/lib/connectors/types";

interface CommandItem {
  id: string;
  group: "Actions" | "Playbooks" | "Connectors" | "Reports";
  title: string;
  subtitle: string;
  icon: "action" | "playbook" | "connector" | "report";
  onSelect: () => void;
}

export function CommandSearchModal({
  open,
  onClose,
  registry,
  reports,
  playbooks,
  onOpenConnector,
  onOpenReport,
  onRunPlaybook,
  onSyncAll,
  onOpenConnectAi,
  onOpenClientPack,
}: {
  open: boolean;
  onClose: () => void;
  registry: readonly ConnectorManifest[];
  reports: readonly ReportManifest[];
  playbooks: ReadonlyArray<{ id: string; label: string; reportId: string; prompt: string }>;
  onOpenConnector: (connectorId: string) => void;
  onOpenReport: (reportId: string) => void;
  onRunPlaybook: (pb: { id: string; label: string; reportId: string; prompt: string }) => void;
  onSyncAll: () => void;
  onOpenConnectAi: () => void;
  onOpenClientPack: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIdx(0);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const base: CommandItem[] = [
      {
        id: "act_sync",
        group: "Actions",
        title: "Sync All Connected Inputs",
        subtitle: "Pull fresh snapshots across every live input",
        icon: "action",
        onSelect: onSyncAll,
      },
      {
        id: "act_connect_ai",
        group: "Actions",
        title: "Connect Your AI (MCP Setup)",
        subtitle: "Copy universal endpoint & client configs",
        icon: "action",
        onSelect: onOpenConnectAi,
      },
      {
        id: "act_client_pack",
        group: "Actions",
        title: "Create 1-Link Client Pack",
        subtitle: "Generate a branded 72-hour onboarding link",
        icon: "action",
        onSelect: onOpenClientPack,
      },
      ...playbooks.map((pb) => ({
        id: `pb_${pb.id}`,
        group: "Playbooks" as const,
        title: pb.label,
        subtitle: "1-click cross-source prompt & report",
        icon: "playbook" as const,
        onSelect: () => onRunPlaybook(pb),
      })),
      ...registry.map((c) => ({
        id: `conn_${c.id}`,
        group: "Connectors" as const,
        title: c.name,
        subtitle: `${c.subGroup} · ${c.stackRole === "input" ? "Input" : "Delivery"}`,
        icon: "connector" as const,
        onSelect: () => onOpenConnector(c.id),
      })),
      ...reports.map((r) => ({
        id: `rep_${r.id}`,
        group: "Reports" as const,
        title: r.title,
        subtitle: r.fullTitle,
        icon: "report" as const,
        onSelect: () => onOpenReport(r.id),
      })),
    ];

    const q = query.trim().toLowerCase();
    if (!q) return base.slice(0, 14);
    return base.filter((it) => `${it.title} ${it.subtitle} ${it.group}`.toLowerCase().includes(q)).slice(0, 18);
  }, [query, registry, reports, playbooks, onOpenConnector, onOpenReport, onRunPlaybook, onSyncAll, onOpenConnectAi, onOpenClientPack]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const choose = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    item.onSelect();
  };

  return (
    <div
      className="animate-hub-fade-in fixed inset-0 z-[68] flex items-start justify-center bg-black/35 px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command Search"
      onClick={onClose}
    >
      <div
        className="animate-hub-modal-in w-full max-w-lg overflow-hidden rounded-xl border border-[var(--paper-line)] bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--paper-line)] px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--paper-muted)]" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Command search input"
            data-command-search-input="true"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(items.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(items[activeIdx]);
              }
            }}
            placeholder="Search connectors, reports, playbooks, or actions..."
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--paper-ink)] placeholder:text-[var(--paper-muted)] focus:outline-none"
          />
          <kbd className="shrink-0 rounded border border-[var(--paper-line)] bg-[var(--paper-cream)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--paper-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-[var(--paper-muted)]">
              No matches for &quot;{query}&quot;.
            </div>
          ) : (
            items.map((item, idx) => {
              const active = idx === activeIdx;
              const Icon =
                item.icon === "playbook"
                  ? Sparkles
                  : item.icon === "report"
                    ? FileText
                    : item.icon === "connector"
                      ? Layers
                      : item.id === "act_connect_ai"
                        ? Plug
                        : item.id === "act_client_pack"
                          ? Link2
                          : RefreshCw;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-command-item={item.id}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => choose(item)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                    active ? "bg-[var(--paper-cream)] text-[var(--paper-ink)]" : "text-[var(--paper-body)]"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--paper-line)] bg-white text-[var(--paper-muted)]">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--paper-ink)]">
                        {item.title}
                      </div>
                      <div className="truncate text-[11px] text-[var(--paper-muted)]">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="rounded bg-[var(--paper-cream)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--paper-muted)]">
                      {item.group}
                    </span>
                    {active && <ArrowRight className="h-3.5 w-3.5 text-[#4F46E5]" />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
