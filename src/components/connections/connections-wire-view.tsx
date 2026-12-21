"use client";

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, GitBranch, Plug, RotateCcw, Sparkles } from "lucide-react";
import { CONNECTOR_LOGOS } from "./connector-logos";
import type {
  ConnectorBindingView,
  ConnectorManifest,
  ReportManifest,
} from "@/lib/connectors/types";

type WireLine = {
  id: string;
  d: string;
  active: boolean;
  tone: "input" | "delivery";
};

function isLive(b: ConnectorBindingView | undefined): boolean {
  if (!b || !b.isEnabled) return false;
  if (b.authStatus === "builtin") return true;
  if (b.authStatus !== "active") return false;
  if (b.lastSyncStatus === "not_configured" || b.lastSyncStatus === "error") return false;
  return true;
}

function WireLogo({ id, name }: { id: string; name: string }) {
  const src = CONNECTOR_LOGOS[id];
  if (src) {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)] p-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={name} width={18} height={18} className="h-[18px] w-[18px] object-contain" />
      </span>
    );
  }
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--paper-line)] bg-[#092B36] text-[10px] font-semibold text-white">
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function ConnectionsWireView({
  registry,
  reports,
  bindingByConnector,
  hostName,
  onOpenConnector,
  onOpenReport,
  onOpenConnectAi,
}: {
  registry: readonly ConnectorManifest[];
  reports: readonly ReportManifest[];
  bindingByConnector: Map<string, ConnectorBindingView>;
  hostName: string;
  onOpenConnector: (connectorId: string) => void;
  onOpenReport: (reportId: string) => void;
  onOpenConnectAi: () => void;
}) {
  const [focused, setFocused] = useState<{ kind: "connector" | "report"; id: string } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const hubNodeRef = useRef<HTMLDivElement>(null);
  const inputRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const deliveryRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [wires, setWires] = useState<WireLine[]>([]);
  const [svgSize, setSvgSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const allInputs = useMemo(() => registry.filter((c) => c.stackRole === "input"), [registry]);
  const allDeliveries = useMemo(() => registry.filter((c) => c.stackRole === "delivery"), [registry]);

  // Compute visible slice when a connector or report is traced.
  const traced = useMemo(() => {
    if (!focused) {
      return {
        inputs: allInputs,
        reports,
        deliveries: allDeliveries,
        label: null as string | null,
      };
    }

    if (focused.kind === "report") {
      const rep = reports.find((r) => r.id === focused.id);
      if (!rep) {
        return { inputs: allInputs, reports, deliveries: allDeliveries, label: null };
      }
      const inSet = new Set([...rep.reqInputs, ...rep.optInputs]);
      const outSet = new Set(rep.deliveries);
      return {
        inputs: allInputs.filter((c) => inSet.has(c.id)),
        reports: [rep],
        deliveries: allDeliveries.filter((c) => outSet.has(c.id)),
        label: `Report: ${rep.title}`,
      };
    }

    const conn = registry.find((c) => c.id === focused.id);
    if (!conn) {
      return { inputs: allInputs, reports, deliveries: allDeliveries, label: null };
    }

    const matchingReports = reports.filter((r) =>
      conn.stackRole === "input"
        ? r.reqInputs.includes(conn.id) || r.optInputs.includes(conn.id)
        : r.deliveries.includes(conn.id),
    );
    const inSet = new Set<string>(conn.stackRole === "input" ? [conn.id] : []);
    const outSet = new Set<string>(conn.stackRole === "delivery" ? [conn.id] : []);
    for (const r of matchingReports) {
      for (const id of [...r.reqInputs, ...r.optInputs]) inSet.add(id);
      for (const id of r.deliveries) outSet.add(id);
    }

    return {
      inputs: allInputs.filter((c) => inSet.has(c.id)),
      reports: matchingReports,
      deliveries: allDeliveries.filter((c) => outSet.has(c.id)),
      label: conn.name,
    };
  }, [focused, allInputs, allDeliveries, reports, registry]);

  const liveInputCount = useMemo(
    () => traced.inputs.filter((c) => isLive(bindingByConnector.get(c.id))).length,
    [traced.inputs, bindingByConnector],
  );
  const liveDeliveryCount = useMemo(
    () => traced.deliveries.filter((c) => isLive(bindingByConnector.get(c.id))).length,
    [traced.deliveries, bindingByConnector],
  );

  const measureWires = useCallback(() => {
    const root = canvasRef.current;
    const hub = hubNodeRef.current;
    if (!root || !hub) {
      setWires([]);
      return;
    }
    const rRect = root.getBoundingClientRect();
    if (rRect.width === 0 || rRect.height === 0) return;

    const hRect = hub.getBoundingClientRect();
    const hubLeftX = hRect.left - rRect.left;
    const hubRightX = hRect.right - rRect.left;
    const hubCenterY = hRect.top - rRect.top + hRect.height / 2;

    const next: WireLine[] = [];

    for (const c of traced.inputs) {
      const el = inputRefs.current.get(c.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const x1 = rect.right - rRect.left;
      const y1 = rect.top - rRect.top + rect.height / 2;
      const x2 = hubLeftX;
      const y2 = hubCenterY;
      const cx = (x1 + x2) / 2;
      next.push({
        id: `in_${c.id}`,
        d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`,
        active: isLive(bindingByConnector.get(c.id)),
        tone: "input",
      });
    }

    for (const c of traced.deliveries) {
      const el = deliveryRefs.current.get(c.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const x1 = hubRightX;
      const y1 = hubCenterY;
      const x2 = rect.left - rRect.left;
      const y2 = rect.top - rRect.top + rect.height / 2;
      const cx = (x1 + x2) / 2;
      next.push({
        id: `out_${c.id}`,
        d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`,
        active: isLive(bindingByConnector.get(c.id)),
        tone: "delivery",
      });
    }

    setSvgSize({ w: rRect.width, h: rRect.height });
    setWires(next);
  }, [traced, bindingByConnector]);

  useLayoutEffect(() => {
    measureWires();
    const raf = window.requestAnimationFrame(measureWires);
    const root = canvasRef.current;
    if (!root || typeof ResizeObserver === "undefined") {
      return () => window.cancelAnimationFrame(raf);
    }
    const ro = new ResizeObserver(() => measureWires());
    ro.observe(root);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [measureWires]);

  const toggleTrace = (kind: "connector" | "report", id: string) => {
    setFocused((cur) => (cur && cur.kind === kind && cur.id === id ? null : { kind, id }));
  };

  return (
    <div data-wire-view="true" className="space-y-4">
      {/* Subtle Legend & Active Trace Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--paper-line)] bg-white px-4 py-2.5 shadow-[var(--shadow-raised)]">
        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--paper-muted)]">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--paper-ink)]">
            <GitBranch className="h-3.5 w-3.5 text-[#0B627A]" />
            Click any <strong className="font-semibold">Trace</strong> pill or report to isolate its live cables
          </span>
          <span className="hidden items-center gap-1.5 sm:inline-flex">
            <span className="h-0.5 w-4 rounded-full bg-[#0B627A]" /> Live input
          </span>
          <span className="hidden items-center gap-1.5 sm:inline-flex">
            <span className="h-0.5 w-4 rounded-full bg-[#4F46E5]" /> Live delivery
          </span>
          <span className="hidden items-center gap-1.5 sm:inline-flex">
            <span className="h-0 w-4 border-t border-dashed border-[#B8B4AA]" /> Inactive
          </span>
        </div>

        {traced.label && (
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-[#4F46E5]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#4F46E5]">
              Tracing: {traced.label}
            </span>
            <button
              type="button"
              onClick={() => setFocused(null)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--paper-line)] bg-[var(--paper-cream)] px-2.5 py-1 text-xs font-semibold text-[var(--paper-ink)] hover:bg-white"
            >
              <RotateCcw className="h-3 w-3" /> Show all
            </button>
          </div>
        )}
      </div>

      {/* 3-Column Wire Canvas */}
      <div
        ref={canvasRef}
        className="relative rounded-2xl border border-[var(--paper-line)] bg-[var(--paper-cream)]/60 p-4 sm:p-6"
      >
        {/* Crisp SVG Bezier Cable Overlay (Desktop XL+) */}
        {svgSize.w > 0 && svgSize.h > 0 && (
          <svg
            width={svgSize.w}
            height={svgSize.h}
            viewBox={`0 0 ${svgSize.w} ${svgSize.h}`}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 hidden xl:block"
          >
            {wires.map((line) => (
              <path
                key={line.id}
                d={line.d}
                fill="none"
                stroke={
                  line.active
                    ? line.tone === "input"
                      ? "#0B627A"
                      : "#4F46E5"
                    : "#D2CEC5"
                }
                strokeWidth={line.active ? 1.5 : 1}
                strokeDasharray={line.active ? undefined : "3 4"}
                strokeOpacity={line.active ? 0.9 : 0.6}
                strokeLinecap="round"
                className="transition-all duration-200"
              />
            ))}
          </svg>
        )}

        <div className="relative z-10 grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px_minmax(0,1fr)] xl:gap-16">
          {/* LEFT: Inputs */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#0B627A]">
                Inputs · Read Truth
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--paper-muted)]">
                {liveInputCount}/{traced.inputs.length} live
              </span>
            </div>
            <div className="space-y-2">
              {traced.inputs.map((c) => {
                const b = bindingByConnector.get(c.id);
                const live = isLive(b);
                const isFocused = focused?.kind === "connector" && focused.id === c.id;
                return (
                  <div
                    key={c.id}
                    ref={(el) => {
                      if (el) inputRefs.current.set(c.id, el);
                      else inputRefs.current.delete(c.id);
                    }}
                    className={`animate-hub-list-reveal flex items-center justify-between gap-2 rounded-lg border bg-white p-2.5 shadow-[var(--shadow-raised)] transition-all duration-200 hover:shadow-[var(--shadow-card)] ${
                      isFocused
                        ? "border-[#0B627A] ring-2 ring-[#0B627A]/15"
                        : live
                          ? "border-[#0B627A]/40"
                          : "border-[var(--paper-line)]"
                    }`}
                  >
                    <button
                      type="button"
                      data-conn-row={c.id}
                      onClick={() => onOpenConnector(c.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <WireLogo id={c.id} name={c.name} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-[var(--paper-ink)]">
                          {c.name}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--paper-muted)]">
                          {live ? (
                            <span className="inline-flex items-center gap-0.5 font-medium text-[#16A34A]">
                              <CheckCircle2 className="h-3 w-3" /> Live
                            </span>
                          ) : b ? (
                            <span className="font-medium text-[#92400E]">Needs Auth</span>
                          ) : (
                            <span>Connect</span>
                          )}
                          <span>· {c.feeds.length} feeds</span>
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      data-trace-btn={c.id}
                      onClick={() => toggleTrace("connector", c.id)}
                      className={`shrink-0 rounded-md border px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
                        isFocused
                          ? "border-[#0B627A] bg-[#0B627A] text-white"
                          : "border-[var(--paper-line)] bg-[var(--paper-cream)] text-[var(--paper-muted)] hover:border-[#0B627A]/40 hover:text-[#0B627A]"
                      }`}
                    >
                      {isFocused ? "Clear" : "Trace"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* CENTER: Your AI Hub + Grounded Reports */}
          <div className="space-y-3 xl:sticky xl:top-6 xl:mt-6">
            <div
              ref={hubNodeRef}
              className="rounded-2xl border border-[var(--paper-line)] bg-white p-4 shadow-[var(--shadow-card)]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--paper-ink)] font-mono text-xs font-bold text-white">
                    W
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--paper-ink)]">
                      WhyIQ Truth Hub
                    </div>
                    <div className="truncate text-[11px] text-[var(--paper-muted)]">
                      {hostName} · {liveInputCount} in · {liveDeliveryCount} out
                    </div>
                  </div>
                </div>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#16A34A]" />
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--paper-line)] pt-3">
                <button
                  type="button"
                  onClick={onOpenConnectAi}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4338CA]"
                >
                  <Plug className="h-3.5 w-3.5" />
                  Connect AI
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--paper-line)] bg-white p-2 shadow-[var(--shadow-raised)]">
              <div className="flex items-center justify-between px-2 py-1.5">
                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--paper-muted)]">
                  <Sparkles className="h-3 w-3 text-[#4F46E5]" />
                  Routed Reports
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[var(--paper-muted)]">
                  {traced.reports.length}
                </span>
              </div>
              <div className="divide-y divide-[var(--paper-line)]">
                {traced.reports.map((rep) => {
                  const isFocused = focused?.kind === "report" && focused.id === rep.id;
                  return (
                    <div
                      key={rep.id}
                      className={`flex items-center justify-between gap-2 px-2 py-2 text-xs transition-colors ${
                        isFocused ? "bg-[#4F46E5]/[0.06]" : "hover:bg-[var(--paper-cream)]/60"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleTrace("report", rep.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate font-medium text-[var(--paper-ink)]">
                          {rep.title}
                        </div>
                        <div className="font-mono text-[10px] text-[var(--paper-muted)]">
                          {rep.reqInputs.length} req · {rep.deliveries.length} out
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenReport(rep.id)}
                        className="shrink-0 font-mono text-[10px] font-semibold text-[#4F46E5] hover:underline"
                      >
                        Open
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT: Delivery Outputs */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#4F46E5]">
                Delivery · Draft-Only
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--paper-muted)]">
                {liveDeliveryCount}/{traced.deliveries.length} live
              </span>
            </div>
            <div className="space-y-2">
              {traced.deliveries.map((c) => {
                const b = bindingByConnector.get(c.id);
                const live = isLive(b);
                const isFocused = focused?.kind === "connector" && focused.id === c.id;
                return (
                  <div
                    key={c.id}
                    ref={(el) => {
                      if (el) deliveryRefs.current.set(c.id, el);
                      else deliveryRefs.current.delete(c.id);
                    }}
                    className={`animate-hub-list-reveal flex items-center justify-between gap-2 rounded-lg border bg-white p-2.5 shadow-[var(--shadow-raised)] transition-all duration-200 hover:shadow-[var(--shadow-card)] ${
                      isFocused
                        ? "border-[#4F46E5] ring-2 ring-[#4F46E5]/15"
                        : live
                          ? "border-[#4F46E5]/40"
                          : "border-[var(--paper-line)]"
                    }`}
                  >
                    <button
                      type="button"
                      data-conn-row={c.id}
                      onClick={() => onOpenConnector(c.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <WireLogo id={c.id} name={c.name} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-[var(--paper-ink)]">
                          {c.name}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--paper-muted)]">
                          {live ? (
                            <span className="inline-flex items-center gap-0.5 font-medium text-[#16A34A]">
                              <CheckCircle2 className="h-3 w-3" /> Live
                            </span>
                          ) : b ? (
                            <span className="font-medium text-[#92400E]">Needs Auth</span>
                          ) : (
                            <span>Connect</span>
                          )}
                          <span>· {c.dirBadge}</span>
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      data-trace-btn={c.id}
                      onClick={() => toggleTrace("connector", c.id)}
                      className={`shrink-0 rounded-md border px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
                        isFocused
                          ? "border-[#4F46E5] bg-[#4F46E5] text-white"
                          : "border-[var(--paper-line)] bg-[var(--paper-cream)] text-[var(--paper-muted)] hover:border-[#4F46E5]/40 hover:text-[#4F46E5]"
                      }`}
                    >
                      {isFocused ? "Clear" : "Trace"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
