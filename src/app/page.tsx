import { LOCAL_OWNER_ID } from "@/lib/owner";
import { listActiveInvites } from "@/lib/connectors/invites";
import { buildLiveTruthSnapshot } from "@/lib/connectors/live-snapshot";
import { reconcileDomainTruth } from "@/lib/connectors/reconcile";
import { CONNECTOR_MANIFESTS, REPORT_MANIFESTS } from "@/lib/connectors/registry";
import { computeAllConnectionReports } from "@/lib/connectors/reports";
import { getMonthlySpendSummary } from "@/lib/connectors/spend-guard";
import {
  listDomainBindings,
  listKnownDomains,
  listSyncSnapshotsForDomain,
  normalizeConnectorDomain,
} from "@/lib/connectors/store";
import { ConnectionsHubClient } from "@/components/connections/connections-hub-client";

export const dynamic = "force-dynamic";

export default async function HubHomePage({
  searchParams,
}: {
  searchParams: Promise<{ domain?: string; oauthConnected?: string; oauthError?: string }>;
}) {
  const sp = await searchParams;
  const known = listKnownDomains(LOCAL_OWNER_ID);
  const requested = normalizeConnectorDomain(sp.domain);
  const activeDomain = requested || known[0] || "my-site.example";
  const availableDomains = known.includes(activeDomain) ? known : [activeDomain, ...known];

  const bindings = listDomainBindings(LOCAL_OWNER_ID, activeDomain);
  const spendSummary = getMonthlySpendSummary(LOCAL_OWNER_ID, activeDomain);
  const invites = listActiveInvites(LOCAL_OWNER_ID, activeDomain);
  const snapshot = buildLiveTruthSnapshot(LOCAL_OWNER_ID, activeDomain);
  const snapshots = listSyncSnapshotsForDomain(LOCAL_OWNER_ID, activeDomain);
  const conflicts = reconcileDomainTruth({
    domain: activeDomain,
    snapshot,
    syncedSnapshots: snapshots,
    bindings,
  });
  const computedReports = computeAllConnectionReports({
    domain: activeDomain,
    snapshot,
    syncedSnapshots: snapshots,
    bindings,
    conflicts,
  });

  const isProd = process.env.NODE_ENV === "production";

  return (
    <ConnectionsHubClient
      availableDomains={availableDomains}
      oauthBanner={
        sp.oauthConnected
          ? { tone: "ok", text: `Connected and auto-synced via 1-click OAuth: ${sp.oauthConnected}.` }
          : sp.oauthError
            ? {
                tone: "error",
                text: sp.oauthError === "missing_google_oauth_env"
                  ? isProd
                    ? "1-click sign-in is not enabled on this server yet. Open \"Other connection options\" in the drawer to connect manually or contact your workspace admin."
                    : "Add COMPOSIO_API_KEY (Free Hobby plan, $0/mo, no card) to mcp-hub/.env.local to unlock 1-click OAuth for Google + 9 other providers in one key (or add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET with redirect http://localhost:3010/api/connections/oauth/google/callback)."
                  : sp.oauthError.startsWith("missing_env:")
                    ? isProd
                      ? "1-click sign-in is not enabled on this server yet. Open \"Other connection options\" in the drawer to connect manually or contact your workspace admin."
                      : (() => {
                          const [, prov, envName] = sp.oauthError.split(":");
                          return `To enable 1-click ${prov} OAuth locally, add COMPOSIO_API_KEY (Free Hobby plan, $0/mo) to mcp-hub/.env.local, or add ${envName} directly with redirect http://localhost:3010/api/connections/oauth/provider/callback.`;
                        })()
                    : sp.oauthError === "enter_real_wordpress_domain" ||
                        sp.oauthError === "enter_real_woocommerce_domain" ||
                        sp.oauthError === "enter_real_shopify_domain"
                      ? "Type your real live store/site domain in the top bar first, then click Approve."
                      : sp.oauthError === "invalid_wordpress_domain" ||
                          sp.oauthError === "invalid_woocommerce_domain"
                        ? "Enter a valid public domain name (localhost, private IPs, and placeholder domains are blocked)."
                        : sp.oauthError.startsWith("composio_needs_custom_oauth:")
                          ? (() => {
                              const slug = sp.oauthError.split(":")[1] ?? "this tool";
                              return `${slug} does not support Composio managed OAuth out of the box. Add custom OAuth credentials for ${slug} in your Composio Platform Auth Configs, or open "Other connection options" in the drawer to paste a key. (Search Console, GA4, HubSpot, GitHub, and Slack work in 1 click right now.)`;
                            })()
                          : sp.oauthError === "invalid_wordpress_state"
                          ? "WordPress authorization state could not be verified or did not match the requested domain. Please retry from the drawer."
                          : `OAuth notice: ${sp.oauthError}`,
              }
            : null
      }
      initialData={{
        domain: activeDomain,
        registry: CONNECTOR_MANIFESTS,
        reports: REPORT_MANIFESTS,
        bindings,
        spendSummary,
        invites,
        snapshot,
        snapshots,
        conflicts,
        computedReports,
      }}
    />
  );
}
