export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { buildLiveTruthSnapshot } from "@/lib/connectors/live-snapshot";
import { reconcileDomainTruth } from "@/lib/connectors/reconcile";
import { CONNECTOR_MANIFESTS } from "@/lib/connectors/registry";
import { computeConnectionReport } from "@/lib/connectors/reports";
import {
  listDomainBindings,
  listSyncSnapshotsForDomain,
  normalizeConnectorDomain,
} from "@/lib/connectors/store";

const HUB_MCP_TOOLS = [
  {
    name: "hub_list_connections",
    description: "List all 24 available connectors and current connection status for a domain.",
    inputSchema: {
      type: "object",
      required: ["domain"],
      properties: { domain: { type: "string" } },
    },
  },
  {
    name: "hub_get_combined_truth",
    description: "Return combined synced metrics from all connected sources (including optional external WhyIQ MCP sources) and detected cross-source conflicts.",
    inputSchema: {
      type: "object",
      required: ["domain"],
      properties: { domain: { type: "string" } },
    },
  },
  {
    name: "hub_get_connection_report",
    description: "Generate any of the 9 live grounded hub reports with findings, conflicts, and markdown.",
    inputSchema: {
      type: "object",
      required: ["domain", "report_id"],
      properties: {
        domain: { type: "string" },
        report_id: {
          type: "string",
          enum: [
            "bluf",
            "reconcile",
            "citation_queue",
            "cro_queue",
            "ecom_pdp_truth",
            "decay",
            "alerts",
            "autofix",
            "offsite_ledger",
          ],
        },
      },
    },
  },
];

function rpcOk(id: unknown, result: unknown): NextResponse {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null, result });
}

function rpcErr(id: unknown, code: number, message: string): NextResponse {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return rpcErr(null, -32700, "Parse error");
  }

  const { id, method, params } = body;
  if (method === "initialize") {
    return rpcOk(id, {
      protocolVersion: "2024-11-05",
      serverInfo: { name: "visual-mcp-hub", version: "0.1.0" },
      capabilities: { tools: {} },
    });
  }
  if (method === "tools/list") {
    return rpcOk(id, { tools: HUB_MCP_TOOLS });
  }
  if (method === "tools/call") {
    const toolName = String(params?.name ?? "");
    const args = (params?.arguments ?? {}) as Record<string, unknown>;
    const domain = normalizeConnectorDomain(String(args.domain ?? "")) || "my-site.example";
    const bindings = listDomainBindings(LOCAL_OWNER_ID, domain);

    if (toolName === "hub_list_connections") {
      const payload = {
        domain,
        totalCatalog: CONNECTOR_MANIFESTS.length,
        connected: bindings.map((b) => ({
          connectorId: b.connectorId,
          propertyId: b.propertyId,
          connMode: b.connMode,
          authStatus: b.authStatus,
          lastSyncStatus: b.lastSyncStatus,
          isEnabled: b.isEnabled,
        })),
      };
      return rpcOk(id, {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      });
    }

    const snapshot = buildLiveTruthSnapshot(LOCAL_OWNER_ID, domain);
    const syncedSnapshots = listSyncSnapshotsForDomain(LOCAL_OWNER_ID, domain);
    const conflicts = reconcileDomainTruth({ domain, snapshot, syncedSnapshots, bindings });

    if (toolName === "hub_get_combined_truth") {
      const payload = { domain, snapshot, syncedSnapshots, conflicts };
      return rpcOk(id, {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      });
    }

    if (toolName === "hub_get_connection_report") {
      const report = computeConnectionReport({
        reportId: String(args.report_id ?? "bluf"),
        domain,
        snapshot,
        syncedSnapshots,
        bindings,
        conflicts,
      });
      return rpcOk(id, {
        content: [{ type: "text", text: report.markdown }],
        structuredContent: report,
      });
    }

    return rpcErr(id, -32601, `Unknown tool: ${toolName}`);
  }

  return rpcErr(id, -32601, `Method not found: ${String(method)}`);
}
