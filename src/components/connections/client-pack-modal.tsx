"use client";

import React, { useState } from "react";
import { Check, ClipboardCopy, Link2, X } from "lucide-react";
import { CONNECTOR_LOGOS } from "./connector-logos";
import type { ConnectorManifest } from "@/lib/connectors/types";

const DEFAULT_PACK_IDS = ["gsc", "ga4", "radar", "scanner"];

export function ClientPackModal({
  open,
  onClose,
  domain,
  registry,
  onCopy,
}: {
  open: boolean;
  onClose: () => void;
  domain: string;
  registry: readonly ConnectorManifest[];
  onCopy: (text: string, label: string) => void;
}) {
  const [agencyName, setAgencyName] = useState("Your Agency");
  const [selected, setSelected] = useState<string[]>(DEFAULT_PACK_IDS);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [packUrl, setPackUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const toggleId = (id: string) => {
    setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(0, 12)));
  };

  const handleGenerate = async () => {
    setBusy(true);
    setErrorMsg(null);
    setPackUrl(null);
    try {
      const res = await fetch("/api/connections/packs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain,
          agencyName: agencyName.trim() || "Your Agency",
          connectorIds: selected,
        }),
      });
      const json = (await res.json()) as { packUrl?: string; error?: string };
      if (!res.ok || !json.packUrl) {
        setErrorMsg(json.error ?? "Could not generate client pack link.");
        return;
      }
      setPackUrl(json.packUrl);
    } catch {
      setErrorMsg("Network error while creating onboarding pack.");
    } finally {
      setBusy(false);
    }
  };

  const packCandidates = registry.filter(
    (c) => c.primaryAuthKind === "oauth_1click" || c.primaryAuthKind === "browser_approve_1click",
  );

  return (
    <div
      className="animate-hub-fade-in fixed inset-0 z-[65] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Client Onboarding Pack"
      onClick={onClose}
    >
      <div
        className="animate-hub-modal-in max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--paper-line)] bg-[#FAF9F5] p-5 shadow-xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--paper-line)] pb-4">
          <div className="min-w-0">
            <div className="font-mono text-xs font-semibold uppercase tracking-wide text-[#0B627A]">
              Agency Client Onboarding
            </div>
            <h2 className="mt-1 text-lg font-bold text-[var(--paper-ink)] sm:text-xl">
              1-Link Client Onboarding Pack
            </h2>
            <p className="m-0 mt-1 text-xs leading-relaxed text-[var(--paper-body)]">
              Send one branded 72-hour checklist link instead of separate invite emails. Clients approve each 1-click connection for <strong>{domain}</strong> without creating an account.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Client Onboarding Pack modal"
            className="rounded-md border border-[var(--paper-line)] bg-white p-1.5 text-[var(--paper-muted)] hover:text-[var(--paper-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live branded preview */}
        <div className="mt-4 rounded-xl border border-[var(--paper-line)] bg-white p-4">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[var(--paper-muted)]">
            Client View Preview
          </div>
          <div className="mt-1.5 text-sm font-semibold text-[var(--paper-ink)]">
            {agencyName.trim() || "Your Agency"} invited you to connect {domain}
          </div>
          <p className="m-0 mt-0.5 text-xs text-[var(--paper-muted)]">
            {selected.length} tool{selected.length === 1 ? "" : "s"} selected · Read-only / draft-only defaults · Expires in 72 hours
          </p>
        </div>

        <div className="mt-4">
          <label
            htmlFor="pack-agency-name"
            className="block text-xs font-semibold text-[var(--paper-ink)]"
          >
            Agency / Team Name
          </label>
          <input
            id="pack-agency-name"
            type="text"
            value={agencyName}
            onChange={(e) => setAgencyName(e.target.value)}
            placeholder="Acme Growth Studio"
            className="mt-1 w-full rounded-md border border-[var(--paper-line)] bg-white px-3 py-2 text-sm text-[var(--paper-ink)] focus:border-[#4F46E5] focus:outline-none"
          />
        </div>

        <div className="mt-4">
          <div className="mb-2 text-xs font-semibold text-[var(--paper-ink)]">
            Select 1-Click Tools to Include ({selected.length} selected)
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {packCandidates.map((c) => {
              const checked = selected.includes(c.id);
              const logo = CONNECTOR_LOGOS[c.id];
              return (
                <label
                  key={c.id}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-lg border p-2.5 text-xs transition-colors ${
                    checked
                      ? "border-[#4F46E5] bg-white"
                      : "border-[var(--paper-line)] bg-[#F5F3EE]/60 hover:bg-white"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleId(c.id)}
                    className="accent-[#4F46E5]"
                  />
                  {logo && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={logo} alt={c.name} width={16} height={16} className="h-4 w-4 shrink-0 object-contain" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-semibold text-[var(--paper-ink)]">
                    {c.name}
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        {errorMsg && (
          <div className="mt-3 rounded-md border border-[#F5C2C7] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
            {errorMsg}
          </div>
        )}

        {packUrl && (
          <div className="mt-4 rounded-xl border border-[#86EFAC] bg-[#F0FDF4] p-3">
            <div className="mb-1.5 text-xs font-semibold text-[#166534]">
              Client Pack Link Ready (valid 72 hours)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <code
                data-pack-url="true"
                className="min-w-0 flex-1 truncate rounded border border-[#BBF7D0] bg-white px-2 py-1 font-mono text-xs text-[var(--paper-ink)]"
              >
                {packUrl}
              </code>
              <button
                type="button"
                onClick={() => {
                  onCopy(packUrl, "Copied 1-link client onboarding pack");
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1800);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#166534] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy Link"}
              </button>
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--paper-line)] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--paper-line)] bg-white px-4 py-2 text-xs font-semibold text-[var(--paper-ink)] hover:bg-[var(--paper-cream)]"
          >
            Close
          </button>
          <button
            type="button"
            data-generate-pack-btn="true"
            disabled={busy || selected.length === 0}
            onClick={() => void handleGenerate()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#4F46E5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4338CA] disabled:opacity-60"
          >
            <Link2 className="h-3.5 w-3.5" />
            {busy ? "Generating..." : "Generate 1-Link Client Pack"}
          </button>
        </div>
      </div>
    </div>
  );
}
