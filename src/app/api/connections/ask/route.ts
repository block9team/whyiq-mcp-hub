export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { askHubLlm } from "@/lib/ask-llm";
import { buildLiveTruthSnapshot } from "@/lib/connectors/live-snapshot";
import { reconcileDomainTruth } from "@/lib/connectors/reconcile";
import { getConnectorManifest } from "@/lib/connectors/registry";
import {
  listDomainBindings,
  listSyncSnapshotsForDomain,
  normalizeConnectorDomain,
} from "@/lib/connectors/store";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { domain?: string; question?: string; host?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const question = body.question?.trim() ?? "";
  if (!question) {
    return NextResponse.json({ error: "Please enter a question." }, { status: 400 });
  }

  const domain = normalizeConnectorDomain(body.domain) || "my-site.example";
  const host = (body.host || "claude").toLowerCase();
  const bindings = listDomainBindings(LOCAL_OWNER_ID, domain);
  const activeInputs = bindings
    .filter((b) => {
      const m = getConnectorManifest(b.connectorId);
      return m?.stackRole === "input" && b.isEnabled;
    })
    .map((b) => getConnectorManifest(b.connectorId)?.name ?? b.connectorId);

  const snapshot = buildLiveTruthSnapshot(LOCAL_OWNER_ID, domain);
  const syncedSnapshots = listSyncSnapshotsForDomain(LOCAL_OWNER_ID, domain);
  const conflicts = reconcileDomainTruth({ domain, snapshot, syncedSnapshots, bindings });

  const syncedLines: string[] = [];
  for (const snap of Object.values(syncedSnapshots)) {
    if (snap.status === "ok" && snap.connectorId !== "radar" && snap.connectorId !== "scanner") {
      const label = getConnectorManifest(snap.connectorId)?.name ?? snap.connectorId;
      syncedLines.push(`${label}: ${snap.summary}`);
    }
  }
  const conflictLines = conflicts.map((c) => `Conflict (${c.severity}): ${c.title} - ${c.detail}`);

  const contextLines = [
    `Domain: ${domain}`,
    `Connected inputs: ${activeInputs.join(", ") || "None connected yet"}`,
    snapshot.radar && snapshot.radar.visibilityPct !== null
      ? `WhyIQ AI Radar (weekly measured, never real-time): ${snapshot.radar.visibilityPct}% visibility (${snapshot.radar.visibleAnswers} of ${snapshot.radar.totalAnswers} answers)`
      : "WhyIQ AI Radar: Not connected or not synced yet.",
    snapshot.scanner && snapshot.scanner.ctaPull !== null
      ? `WhyIQ Page Scanner (prediction, 50-buyer simulation): Clarity ${snapshot.scanner.clarityScore ?? "N/A"}, CTA Pull ${snapshot.scanner.ctaPull} / 100`
      : "WhyIQ Page Scanner: Not connected or not synced yet.",
    ...syncedLines,
    ...conflictLines,
  ];

  const mcpUrl = `${(process.env.NEXT_PUBLIC_BASE_URL ?? req.nextUrl.origin).replace(/\/+$/, "")}/api/mcp`;
  const handoffPrompt = `Using the standalone Visual MCP Hub (${mcpUrl}) for ${domain}:\n${question}\n\nActive truth context:\n${contextLines.join("\n")}`;

  const ai = await askHubLlm({ question, contextLines });
  if (ai.ok) {
    return NextResponse.json({
      mode: "llm",
      modelLabel: ai.modelLabel,
      sourcesFused: activeInputs,
      answer: ai.answer,
      handoffPrompt,
      host,
    });
  }

  const extra = syncedLines.length > 0 ? ` Synced external data: ${syncedLines.join(" | ")}.` : "";
  const conflictSummary = conflictLines.length > 0 ? ` Conflicts: ${conflictLines.join(" | ")}.` : "";
  return NextResponse.json({
    mode: "grounded_fallback",
    modelLabel: "Live workspace snapshot (set GEMINI_API_KEY in mcp-hub/.env.local for LLM answers)",
    sourcesFused: activeInputs,
    answer: `Truth snapshot for ${domain} across ${activeInputs.length} connected input${activeInputs.length === 1 ? "" : "s"}.${extra}${conflictSummary} Copy the handoff prompt to query via ${host} MCP.`,
    handoffPrompt,
    host,
  });
}
