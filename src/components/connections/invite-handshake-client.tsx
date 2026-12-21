"use client";

import React, { useState } from "react";
import { CheckCircle2, ShieldCheck } from "lucide-react";

export function InviteHandshakeClient({
  token,
  domain,
  connectorName,
  authTier,
  scopeText,
  keyHint,
}: {
  token: string;
  domain: string;
  connectorName: string;
  authTier: string;
  scopeText: string;
  keyHint: string | null;
}) {
  const isKeyFlow =
    authTier === "byok_free" ||
    authTier === "byok_metered" ||
    authTier === "framer_server_api";
  const [apiKey, setApiKey] = useState("");
  const [accountLabel, setAccountLabel] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/connections/invites/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: isKeyFlow ? "byok" : "oauth",
          apiKey: isKeyFlow ? apiKey.trim() : undefined,
          accountLabel: accountLabel.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setError(json.error ?? "Could not complete connection.");
        return;
      }
      setDone(true);
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-6 text-center text-[#065F46]">
        <CheckCircle2 className="mx-auto mb-2 h-8 w-8" />
        <h2 className="text-lg font-bold">Connected {connectorName}</h2>
        <p className="mt-1 text-sm">
          This single-use link is now closed. Your teammate can immediately use {connectorName} for{" "}
          <strong>{domain}</strong> inside WhyIQ.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-lg border border-[var(--paper-line)] bg-[var(--paper-cream)] p-3.5 text-xs text-[var(--paper-body)]">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--paper-ink)]">
          <ShieldCheck className="h-4 w-4 text-[#0B627A]" /> Scoped single-use approval
        </div>
        <p className="m-0 mt-1 leading-relaxed">{scopeText}</p>
      </div>

      {isKeyFlow && (
        <div className="space-y-1.5 text-xs">
          <label htmlFor="invite-api-key" className="block font-semibold text-[var(--paper-ink)]">
            {connectorName} API Key {keyHint ? `(${keyHint})` : ""}
          </label>
          <input
            id="invite-api-key"
            type="password"
            required
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={`Paste ${connectorName} key...`}
            className="w-full rounded-md border border-[var(--paper-line)] bg-white px-3 py-2 font-mono text-xs text-[var(--paper-ink)]"
          />
        </div>
      )}

      <div className="space-y-1.5 text-xs">
        <label htmlFor="invite-label" className="block font-semibold text-[var(--paper-ink)]">
          Your name or team label (optional)
        </label>
        <input
          id="invite-label"
          type="text"
          value={accountLabel}
          onChange={(e) => setAccountLabel(e.target.value)}
          placeholder="e.g. Ops Team"
          className="w-full rounded-md border border-[var(--paper-line)] bg-white px-3 py-2 text-xs text-[var(--paper-ink)]"
        />
      </div>

      {error && (
        <div className="rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-md bg-[#4F46E5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#4338CA] disabled:opacity-60"
      >
        {submitting ? "Connecting..." : `Authorize ${connectorName} for ${domain}`}
      </button>
    </form>
  );
}
