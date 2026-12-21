export type OAuthProviderTier =
  | "instant"
  | "unlisted_public"
  | "free_verification"
  | "marketplace_review";

export interface ProviderOAuthConfig {
  authUrl: string;
  tokenUrl: string;
  scopes: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  usePkce: boolean;
  requiresShopDomain?: boolean;
  tokenAuthMethod?: "body" | "basic";
  verifyShopifyHmac?: boolean;
  supportsDynamicRegistration?: boolean;
  dcrRegistrationUrl?: string;
  tier: OAuthProviderTier;
  developerPortalUrl: string;
  setupNote: string;
}

export const OAUTH_PROVIDER_CONFIGS: Record<string, ProviderOAuthConfig> = {
  klaviyo: {
    authUrl: "https://www.klaviyo.com/oauth/authorize",
    tokenUrl: "https://a.klaviyo.com/oauth/token",
    scopes: "metrics:read flows:read campaigns:read",
    clientIdEnv: "KLAVIYO_CLIENT_ID",
    clientSecretEnv: "KLAVIYO_CLIENT_SECRET",
    usePkce: true,
    tokenAuthMethod: "basic",
    tier: "instant",
    developerPortalUrl: "https://www.klaviyo.com/settings/account/api-keys",
    setupNote: "Create an OAuth app in Klaviyo Integrations -> Developers. Uses PKCE S256 and HTTP Basic token exchange.",
  },
  posthog: {
    authUrl: "https://eu.posthog.com/oauth/authorize/",
    tokenUrl: "https://eu.posthog.com/oauth/token/",
    scopes: "insight:read query:read",
    clientIdEnv: "POSTHOG_CLIENT_ID",
    clientSecretEnv: "POSTHOG_CLIENT_SECRET",
    usePkce: true,
    tokenAuthMethod: "body",
    supportsDynamicRegistration: true,
    dcrRegistrationUrl: "https://eu.posthog.com/oauth/register/",
    tier: "instant",
    developerPortalUrl: "https://eu.posthog.com/settings/organization-oauth-apps",
    setupNote: "Uses automatic RFC 7591 Dynamic Client Registration + PKCE S256 (zero manual app registration required). Set POSTHOG_OAUTH_HOST=https://us.posthog.com for US Cloud.",
  },
  bing: {
    authUrl: "https://www.bing.com/webmasters/oauth/authorize",
    tokenUrl: "https://www.bing.com/webmasters/oauth/token",
    scopes: "webmaster.read",
    clientIdEnv: "BING_CLIENT_ID",
    clientSecretEnv: "BING_CLIENT_SECRET",
    usePkce: false,
    tokenAuthMethod: "body",
    tier: "instant",
    developerPortalUrl: "https://www.bing.com/webmasters/about",
    setupNote: "Register an OAuth client in Bing Webmaster Tools under Settings -> API Access.",
  },
  ahrefs: {
    authUrl: "https://app.ahrefs.com/web/oauth/authorize",
    tokenUrl: "https://ahrefs.com/oauth2/token.php",
    scopes: "apiv3-integration-apps",
    clientIdEnv: "AHREFS_CLIENT_ID",
    clientSecretEnv: "AHREFS_CLIENT_SECRET",
    usePkce: true,
    tokenAuthMethod: "body",
    tier: "instant",
    developerPortalUrl: "https://app.ahrefs.com/account/api-keys",
    setupNote: "Create an Ahrefs Connect OAuth app with PKCE S256 and copy the Client ID and Secret.",
  },
  webflow: {
    authUrl: "https://webflow.com/oauth/authorize",
    tokenUrl: "https://api.webflow.com/oauth/access_token",
    scopes: "sites:read cms:read cms:write pages:read pages:write",
    clientIdEnv: "WEBFLOW_CLIENT_ID",
    clientSecretEnv: "WEBFLOW_CLIENT_SECRET",
    usePkce: false,
    tokenAuthMethod: "body",
    tier: "marketplace_review",
    developerPortalUrl: "https://webflow.com/dashboard",
    setupNote: "Register an App in Webflow Workspace Settings -> Apps & Integrations. External workspaces require review or a 5-user test group.",
  },
  shopify: {
    authUrl: "https://{shop}/admin/oauth/authorize",
    tokenUrl: "https://{shop}/admin/oauth/access_token",
    scopes: "read_products,write_products,read_reports,read_analytics",
    clientIdEnv: "SHOPIFY_CLIENT_ID",
    clientSecretEnv: "SHOPIFY_CLIENT_SECRET",
    usePkce: false,
    requiresShopDomain: true,
    tokenAuthMethod: "body",
    verifyShopifyHmac: true,
    tier: "marketplace_review",
    developerPortalUrl: "https://partners.shopify.com/",
    setupNote: "Create an app in Shopify Partners. Use Custom Distribution for single stores immediately or submit for App Store review with GDPR webhooks for multi-store public installs.",
  },
  hubspot: {
    authUrl: "https://app.hubspot.com/oauth/authorize",
    tokenUrl: "https://api.hubapi.com/oauth/v1/token",
    scopes: "content crm.objects.deals.read crm.objects.contacts.read",
    clientIdEnv: "HUBSPOT_CLIENT_ID",
    clientSecretEnv: "HUBSPOT_CLIENT_SECRET",
    usePkce: false,
    tokenAuthMethod: "body",
    tier: "unlisted_public",
    developerPortalUrl: "https://developers.hubspot.com/",
    setupNote: "Create a Public App in your HubSpot Developer Account. External installs work immediately without marketplace listing (users see an unreviewed banner until listed).",
  },
  github: {
    authUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    scopes: "repo",
    clientIdEnv: "GITHUB_CLIENT_ID",
    clientSecretEnv: "GITHUB_CLIENT_SECRET",
    usePkce: false,
    tokenAuthMethod: "body",
    tier: "instant",
    developerPortalUrl: "https://github.com/settings/developers",
    setupNote: "Create an OAuth App in GitHub Developer Settings. Works immediately for external users with zero review.",
  },
  slack: {
    authUrl: "https://slack.com/oauth/v2/authorize",
    tokenUrl: "https://slack.com/api/oauth.v2.access",
    scopes: "chat:write,channels:read",
    clientIdEnv: "SLACK_CLIENT_ID",
    clientSecretEnv: "SLACK_CLIENT_SECRET",
    usePkce: false,
    tokenAuthMethod: "body",
    tier: "unlisted_public",
    developerPortalUrl: "https://api.slack.com/apps",
    setupNote: "Create a Slack app and enable Manage Distribution -> Activate Public Distribution. External workspaces can install immediately without App Directory review.",
  },
  cloudflare: {
    authUrl: "https://dash.cloudflare.com/oauth2/auth",
    tokenUrl: "https://dash.cloudflare.com/oauth2/token",
    scopes: "zone:read offline_access",
    clientIdEnv: "CLOUDFLARE_CLIENT_ID",
    clientSecretEnv: "CLOUDFLARE_CLIENT_SECRET",
    usePkce: true,
    tokenAuthMethod: "body",
    tier: "instant",
    developerPortalUrl: "https://dash.cloudflare.com/",
    setupNote: "Create an OAuth client in Cloudflare and add the cloudflare_oauth_client_publisher DNS TXT record to promote it to public.",
  },
  vercel: {
    authUrl: "https://vercel.com/integrations/oauth/authorize",
    tokenUrl: "https://api.vercel.com/v2/oauth/access_token",
    scopes: "read:project write:redirects",
    clientIdEnv: "VERCEL_CLIENT_ID",
    clientSecretEnv: "VERCEL_CLIENT_SECRET",
    usePkce: false,
    tokenAuthMethod: "body",
    tier: "marketplace_review",
    developerPortalUrl: "https://vercel.com/dashboard/integrations/console",
    setupNote: "Register an integration in the Vercel Integrations Console. Submit for review before opening to external teams.",
  },
};
