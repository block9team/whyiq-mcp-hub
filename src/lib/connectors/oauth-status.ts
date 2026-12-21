import {
  COMPOSIO_TOOLKIT_SLUGS,
  isComposioFallbackAllowed,
} from "./composio-broker";
import { OAUTH_PROVIDER_CONFIGS, type OAuthProviderTier } from "./oauth-providers";

export type DirectOAuthMode = "direct_whyiq" | "composio_fallback" | "needs_credentials";

export interface DirectOAuthProviderStatus {
  provider: string;
  connectors: string[];
  mode: DirectOAuthMode;
  hasClientId: boolean;
  hasClientSecret: boolean;
  clientIdEnv: string;
  clientSecretEnv: string;
  callbackUrl: string;
  scopes: string;
  tier: OAuthProviderTier;
  usePkce: boolean;
  tokenAuthMethod: "body" | "basic";
  requiresCasa: boolean;
  developerPortalUrl: string;
  setupNote: string;
}

export interface DirectOAuthStatusReport {
  origin: string;
  composioFallbackAllowed: boolean;
  summary: {
    totalApps: number;
    directWhyIq: number;
    composioFallback: number;
    needsCredentials: number;
  };
  providers: DirectOAuthProviderStatus[];
}

export function getDirectOAuthStatusReport(origin: string): DirectOAuthStatusReport {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const fallbackAllowed = isComposioFallbackAllowed();

  const googleHasId = Boolean(
    process.env.GSC_OAUTH_CLIENT_ID?.trim() || process.env.GOOGLE_CLIENT_ID?.trim(),
  );
  const googleHasSecret = Boolean(
    process.env.GSC_OAUTH_CLIENT_SECRET?.trim() || process.env.GOOGLE_CLIENT_SECRET?.trim(),
  );
  const googleMode: DirectOAuthMode =
    googleHasId && googleHasSecret
      ? "direct_whyiq"
      : fallbackAllowed
        ? "composio_fallback"
        : "needs_credentials";

  const providers: DirectOAuthProviderStatus[] = [
    {
      provider: "google",
      connectors: ["gsc", "ga4", "gmc"],
      mode: googleMode,
      hasClientId: googleHasId,
      hasClientSecret: googleHasSecret,
      clientIdEnv: "GSC_OAUTH_CLIENT_ID",
      clientSecretEnv: "GSC_OAUTH_CLIENT_SECRET",
      callbackUrl: `${cleanOrigin}/api/connections/oauth/google/callback`,
      scopes:
        "openid email https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/content",
      tier: "free_verification",
      usePkce: true,
      tokenAuthMethod: "body",
      requiresCasa: false,
      developerPortalUrl: "https://console.cloud.google.com/apis/credentials",
      setupNote:
        "Single Google Cloud OAuth client covers GSC, GA4, and GMC. All 3 scopes are Sensitive (not Restricted), so standard verification is $0 with no CASA audit.",
    },
  ];

  for (const [provider, cfg] of Object.entries(OAUTH_PROVIDER_CONFIGS)) {
    const hasClientId = Boolean(process.env[cfg.clientIdEnv]?.trim());
    const hasClientSecret = Boolean(process.env[cfg.clientSecretEnv]?.trim());
    const canFallback = fallbackAllowed && provider in COMPOSIO_TOOLKIT_SLUGS;
    const mode: DirectOAuthMode =
      hasClientId && hasClientSecret
        ? "direct_whyiq"
        : canFallback
          ? "composio_fallback"
          : "needs_credentials";

    providers.push({
      provider,
      connectors: [provider],
      mode,
      hasClientId,
      hasClientSecret,
      clientIdEnv: cfg.clientIdEnv,
      clientSecretEnv: cfg.clientSecretEnv,
      callbackUrl: `${cleanOrigin}/api/connections/oauth/provider/callback`,
      scopes: cfg.scopes,
      tier: cfg.tier,
      usePkce: cfg.usePkce,
      tokenAuthMethod: cfg.tokenAuthMethod ?? "body",
      requiresCasa: false,
      developerPortalUrl: cfg.developerPortalUrl,
      setupNote: cfg.setupNote,
    });
  }

  let directWhyIq = 0;
  let composioFallback = 0;
  let needsCredentials = 0;
  for (const p of providers) {
    if (p.mode === "direct_whyiq") directWhyIq += 1;
    else if (p.mode === "composio_fallback") composioFallback += 1;
    else needsCredentials += 1;
  }

  return {
    origin: cleanOrigin,
    composioFallbackAllowed: fallbackAllowed,
    summary: {
      totalApps: providers.length,
      directWhyIq,
      composioFallback,
      needsCredentials,
    },
    providers,
  };
}
