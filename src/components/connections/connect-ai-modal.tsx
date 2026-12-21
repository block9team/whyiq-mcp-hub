"use client";

import React, { useEffect, useState } from "react";
import { Check, ClipboardCopy, ExternalLink, Terminal, X } from "lucide-react";
import {
  buildClaudeCodeCommand,
  buildCursorDeepLink,
  buildVsCodeDeepLink,
} from "@/lib/connectors/connect-links";

export type AiClientTab = "antigravity" | "claude_code" | "claude" | "cursor" | "chatgpt" | "vscode";

const CLIENT_TABS: Array<{ id: AiClientTab; label: string }> = [
  { id: "antigravity", label: "Antigravity" },
  { id: "claude_code", label: "Claude Code" },
  { id: "claude", label: "Claude" },
  { id: "cursor", label: "Cursor" },
  { id: "chatgpt", label: "ChatGPT" },
  { id: "vscode", label: "VS Code" },
];

export function ConnectAiModal({
  open,
  onClose,
  mcpUrl,
  onCopy,
  initialTab = "antigravity",
}: {
  open: boolean;
  onClose: () => void;
  mcpUrl: string;
  onCopy: (text: string, label: string) => void;
  initialTab?: AiClientTab;
}) {
  const [tab, setTab] = useState<AiClientTab>(initialTab);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;

  const doCopy = (id: string, text: string, label: string) => {
    onCopy(text, label);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
  };

  const snippetByTab: Record<
    AiClientTab,
    {
      title: string;
      fileHint: string;
      code: string;
      gotcha?: string;
      deepLink?: { href: string; label: string };
    }
  > = {
    antigravity: {
      title: "Add to Antigravity MCP config",
      fileHint: "mcp_config.json",
      code: JSON.stringify({ mcpServers: { "whyiq-hub": { serverUrl: mcpUrl } } }, null, 2),
      gotcha: "Antigravity keys remote HTTP MCP servers on serverUrl, not url. A snippet copied from Cursor or VS Code will not load.",
    },
    claude_code: {
      title: "Run one CLI command",
      fileHint: "Terminal",
      code: buildClaudeCodeCommand(mcpUrl),
      gotcha: "Restart your active Claude Code session once after adding the server so all 3 hub tools appear.",
    },
    claude: {
      title: "Add as a Remote MCP server",
      fileHint: "Claude Settings -> Connectors (or claude_desktop_config.json)",
      code: JSON.stringify({ mcpServers: { "whyiq-hub": { url: mcpUrl } } }, null, 2),
      gotcha: "For Claude web (claude.ai), paste the universal MCP URL directly into Connectors using an HTTPS hosted URL.",
    },
    cursor: {
      title: "One-click install or commit .cursor/mcp.json",
      fileHint: ".cursor/mcp.json",
      code: JSON.stringify({ mcpServers: { "whyiq-hub": { url: mcpUrl } } }, null, 2),
      deepLink: {
        href: buildCursorDeepLink(mcpUrl),
        label: "Open in Cursor",
      },
    },
    chatgpt: {
      title: "Connect via ChatGPT Developer Mode",
      fileHint: "Settings -> Apps & Connectors -> Create",
      code: mcpUrl,
      gotcha: "ChatGPT requires a publicly reachable HTTPS endpoint. When deployed, paste your hosted /api/mcp URL here.",
    },
    vscode: {
      title: "One-click install or commit .vscode/mcp.json",
      fileHint: ".vscode/mcp.json",
      code: JSON.stringify({ servers: { "whyiq-hub": { type: "http", url: mcpUrl } } }, null, 2),
      deepLink: {
        href: buildVsCodeDeepLink(mcpUrl),
        label: "Install in VS Code",
      },
    },
  };

  const active = snippetByTab[tab];

  return (
    <div
      className="animate-hub-fade-in fixed inset-0 z-[65] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Connect Your AI"
      onClick={onClose}
    >
      <div
        className="animate-hub-modal-in max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--paper-line)] bg-[#FAF9F5] p-5 shadow-xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--paper-line)] pb-4">
          <div className="min-w-0">
            <div className="font-mono text-xs font-semibold uppercase tracking-wide text-[#0B627A]">
              Universal MCP Endpoint
            </div>
            <h2 className="mt-1 text-lg font-bold text-[var(--paper-ink)] sm:text-xl">
              Connect Your AI to Live Truth
            </h2>
            <p className="m-0 mt-1 text-xs leading-relaxed text-[var(--paper-body)]">
              One URL gives Claude, Antigravity, Cursor, Claude Code, ChatGPT, and VS Code access to all connected SEO, AEO, CRO, and ecommerce data.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Connect Your AI modal"
            className="rounded-md border border-[var(--paper-line)] bg-white p-1.5 text-[var(--paper-muted)] hover:text-[var(--paper-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Universal URL bar */}
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--paper-line)] bg-white p-2.5">
          <code className="min-w-0 flex-1 truncate font-mono text-xs text-[var(--paper-ink)]">
            {mcpUrl}
          </code>
          <button
            type="button"
            onClick={() => doCopy("url", mcpUrl, "Copied universal MCP URL")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4338CA]"
          >
            {copiedId === "url" ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
            {copiedId === "url" ? "Copied" : "Copy URL"}
          </button>
        </div>

        {/* Client selector tabs */}
        <div className="mt-4 flex flex-wrap gap-1.5">
          {CLIENT_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              data-ai-client-tab={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                tab === t.id
                  ? "border-[var(--paper-ink)] bg-[var(--paper-ink)] text-white"
                  : "border-[var(--paper-line)] bg-white text-[var(--paper-body)] hover:text-[var(--paper-ink)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tailored snippet card */}
        <div className="mt-3 rounded-xl border border-[var(--paper-line)] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--paper-ink)]">
              <Terminal className="h-3.5 w-3.5 text-[#0B627A]" />
              {active.title}
            </div>
            <span className="rounded bg-[#F5F3EE] px-2 py-0.5 font-mono text-[11px] text-[var(--paper-muted)]">
              {active.fileHint}
            </span>
          </div>
          <pre className="mt-2.5 overflow-x-auto rounded-lg bg-[#141413] p-3 font-mono text-xs leading-relaxed text-[#F5F3EE]">
            <code>{active.code}</code>
          </pre>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {active.deepLink && (
              <a
                href={active.deepLink.href}
                data-ai-deeplink={tab}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4338CA]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {active.deepLink.label}
              </a>
            )}
            <button
              type="button"
              onClick={() => doCopy("snippet", active.code, `Copied ${active.fileHint} snippet`)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--paper-ink)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--paper-ink)] hover:bg-[var(--paper-ink)] hover:text-white"
            >
              {copiedId === "snippet" ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
              {copiedId === "snippet" ? "Copied snippet" : "Copy snippet"}
            </button>
          </div>
          {active.gotcha && (
            <div className="mt-3 rounded-lg border border-[#FCD34D]/70 bg-[#FFFBEB] px-3 py-2 text-xs leading-relaxed text-[#92400E]">
              <strong>Gotcha:</strong> {active.gotcha}
            </div>
          )}
        </div>

        {/* Live tools summary */}
        <div className="mt-4 rounded-xl border border-[var(--paper-line)] bg-white p-4">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[var(--paper-muted)]">
            3 Live Read-Only Tools Exposed
          </div>
          <ul className="m-0 mt-2 space-y-1.5 pl-4 text-xs text-[var(--paper-body)]">
            <li>
              <code className="font-mono font-semibold text-[var(--paper-ink)]">hub_list_connections</code>: lists active inputs, delivery channels, and hard spend caps.
            </li>
            <li>
              <code className="font-mono font-semibold text-[var(--paper-ink)]">hub_get_combined_truth</code>: returns reconciled metrics and cross-source conflicts for the active domain.
            </li>
            <li>
              <code className="font-mono font-semibold text-[var(--paper-ink)]">hub_get_connection_report</code>: fetches any of the 9 grounded reports in markdown with next moves.
            </li>
          </ul>
        </div>

        {/* Collapsed self-host footer */}
        <details className="mt-4 rounded-xl border border-[var(--paper-line)] bg-white px-4 py-3">
          <summary className="cursor-pointer select-none text-xs font-semibold text-[var(--paper-ink)]">
            Self-host locally (Open Source, MIT)
          </summary>
          <p className="m-0 mt-2 text-xs leading-relaxed text-[var(--paper-body)]">
            Prefer running this hub on your own machine or VPC? Clone the standalone open-source repository, copy <code>.env.example</code> to <code>.env.local</code>, and start the local server on port 3010.
          </p>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-[#141413] p-3 font-mono text-xs leading-relaxed text-[#F5F3EE]">
            <code>{`pnpm install && pnpm dev\n# Local MCP endpoint: http://localhost:3010/api/mcp`}</code>
          </pre>
        </details>
      </div>
    </div>
  );
}
