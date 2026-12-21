import type { Metadata } from "next";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { LOCAL_OWNER_ID } from "@/lib/owner";
import { lookupOnboardingPack } from "@/lib/connectors/packs";
import { getConnectorManifest } from "@/lib/connectors/registry";
import { listDomainBindings } from "@/lib/connectors/store";
import { CONNECTOR_LOGOS } from "@/components/connections/connector-logos";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Client Onboarding Pack | Visual MCP Hub",
  robots: { index: false, follow: false },
};

export default async function ClientOnboardingPackPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = lookupOnboardingPack(token);

  if (result.status !== "valid" || !result.pack) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--paper-bg)] px-4 py-12 text-[var(--paper-ink)]">
        <div className="w-full max-w-md rounded-2xl border border-[var(--paper-line)] bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-3 font-mono text-xs font-semibold uppercase tracking-wide text-[#0B627A]">
            Client Onboarding Pack
          </div>
          <h1 className="text-xl font-bold text-[var(--paper-ink)]">
            Onboarding link {result.status === "expired" ? "expired" : "not found"}
          </h1>
          <p className="m-0 mt-2 text-sm text-[var(--paper-body)]">
            Ask your agency or workspace owner to generate a fresh 72-hour client pack link.
          </p>
        </div>
      </div>
    );
  }

  const { pack } = result;
  const bindings = listDomainBindings(LOCAL_OWNER_ID, pack.domain);
  const connectedIds = new Set(
    bindings
      .filter((b) => b.isEnabled && (b.authStatus === "active" || b.authStatus === "builtin"))
      .map((b) => b.connectorId),
  );

  return (
    <div className="min-h-screen bg-[var(--paper-bg)] px-4 py-12 text-[var(--paper-ink)]">
      <div className="mx-auto w-full max-w-xl rounded-2xl border border-[var(--paper-line)] bg-[#FAF9F5] p-6 shadow-sm sm:p-8">
        <div className="font-mono text-xs font-semibold uppercase tracking-wide text-[#0B627A]">
          1-Link Client Onboarding
        </div>
        <h1 className="mt-1 text-2xl font-bold text-[var(--paper-ink)]">
          {pack.agencyName} invited you to connect {pack.domain}
        </h1>
        <p className="m-0 mt-2 text-sm leading-relaxed text-[var(--paper-body)]">
          Approve each tool below in one click. No full account or team seat is required, and writes stay draft-only by default.
        </p>

        <div className="mt-6 space-y-3">
          {pack.connectorIds.map((id) => {
            const manifest = getConnectorManifest(id);
            if (!manifest) return null;
            const logo = CONNECTOR_LOGOS[id];
            const isConnected = connectedIds.has(id);
            const startHref = manifest.oneClickStartPath
              ? `${manifest.oneClickStartPath}${manifest.oneClickStartPath.includes("?") ? "&" : "?"}domain=${encodeURIComponent(pack.domain)}`
              : `/?domain=${encodeURIComponent(pack.domain)}`;

            return (
              <div
                key={id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--paper-line)] bg-white p-4"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  {logo && (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--paper-line)] bg-[#FAF9F5] p-1.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={logo} alt={manifest.name} width={20} height={20} className="h-5 w-5 object-contain" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--paper-ink)]">{manifest.name}</div>
                    <p className="m-0 mt-0.5 text-xs leading-relaxed text-[var(--paper-muted)]">
                      {manifest.oauthScopeSummary ?? manifest.guardrail.body}
                    </p>
                  </div>
                </div>
                {isConnected ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-semibold text-[#166534]">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Connected
                  </span>
                ) : (
                  <a
                    href={startHref}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#4F46E5] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#4338CA]"
                  >
                    {manifest.oneClickLabel ?? `Connect ${manifest.name}`}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            );
          })}
        </div>

        <p className="m-0 mt-6 text-center text-xs text-[var(--paper-muted)]">
          Connections are encrypted at rest with AES-256-GCM. Link expires{" "}
          {new Date(pack.expiresAt).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
          .
        </p>
      </div>
    </div>
  );
}
