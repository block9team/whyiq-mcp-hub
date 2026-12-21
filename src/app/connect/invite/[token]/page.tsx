import type { Metadata } from "next";
import { lookupConnectionInvite } from "@/lib/connectors/invites";
import { getConnectorManifest } from "@/lib/connectors/registry";
import { InviteHandshakeClient } from "@/components/connections/invite-handshake-client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Authorize Connection | Visual MCP Hub",
  robots: { index: false, follow: false },
};

export default async function ConnectInvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = lookupConnectionInvite(token);
  const manifest = result.invite ? getConnectorManifest(result.invite.connectorId) : undefined;

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--paper-bg)] px-4 py-12 text-[var(--paper-ink)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--paper-line)] bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-4 font-mono text-xs font-semibold uppercase tracking-wide text-[#0B627A]">
          Delegated Connection Handoff
        </div>

        {result.status !== "valid" || !result.invite ? (
          <div className="space-y-2">
            <h1 className="text-xl font-bold text-[var(--paper-ink)]">
              Invite link {result.status === "consumed" ? "already used" : "unavailable"}
            </h1>
            <p className="m-0 text-sm text-[var(--paper-body)]">
              This single-use 72-hour link is {result.status}. Ask your workspace owner to send a
              fresh invite link from the Visual MCP Hub.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-bold text-[var(--paper-ink)]">
                Connect {result.invite.connectorName}
              </h1>
              <p className="m-0 mt-1 text-sm text-[var(--paper-body)]">
                A teammate asked you to connect <strong>{result.invite.connectorName}</strong> for{" "}
                <strong>{result.invite.domain}</strong>. No full account or seat is required.
              </p>
            </div>
            <InviteHandshakeClient
              token={token}
              domain={result.invite.domain}
              connectorName={result.invite.connectorName}
              authTier={manifest?.authTier ?? "byok_free"}
              scopeText={
                manifest?.oauthScopeSummary ??
                manifest?.guardrail.body ??
                "Scoped single-tool connection encrypted with AES-256-GCM."
              }
              keyHint={manifest?.providerKeyHint ?? null}
            />
          </div>
        )}
      </div>
    </div>
  );
}
