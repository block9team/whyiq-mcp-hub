#!/usr/bin/env node
// Zero-dependency CLI for auditing and saving direct WhyIQ OAuth credentials
// in mcp-hub/.env.local. Never prints or echoes secret values.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HUB_ROOT = resolve(__dirname, "..");
const ENV_LOCAL_PATH = resolve(HUB_ROOT, ".env.local");

const LOCAL_ORIGIN = "http://localhost:3010";
const PROD_ORIGIN = "https://www.whyiq.ai";

const PROVIDERS = [
  {
    provider: "google",
    connectors: ["gsc", "ga4", "gmc"],
    tier: "free_verification",
    clientIdEnv: "GSC_OAUTH_CLIENT_ID",
    clientSecretEnv: "GSC_OAUTH_CLIENT_SECRET",
    altClientIdEnv: "GOOGLE_CLIENT_ID",
    altClientSecretEnv: "GOOGLE_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/google/callback",
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    scopes:
      "openid email https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/content",
    usePkce: true,
    portal: "https://console.cloud.google.com/apis/credentials",
    note: "All 3 scopes are Sensitive (not Restricted): $0 verification, no CASA audit.",
  },
  {
    provider: "github",
    connectors: ["github"],
    tier: "instant",
    clientIdEnv: "GITHUB_CLIENT_ID",
    clientSecretEnv: "GITHUB_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://github.com/login/oauth/authorize",
    scopes: "repo",
    usePkce: false,
    portal: "https://github.com/settings/developers",
    note: "Instant for external users with zero review.",
  },
  {
    provider: "cloudflare",
    connectors: ["cloudflare"],
    tier: "instant",
    clientIdEnv: "CLOUDFLARE_CLIENT_ID",
    clientSecretEnv: "CLOUDFLARE_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://dash.cloudflare.com/oauth2/auth",
    scopes: "zone:read offline_access",
    usePkce: true,
    portal: "https://dash.cloudflare.com/",
    note: "Add cloudflare_oauth_client_publisher DNS TXT record to promote to public.",
  },
  {
    provider: "klaviyo",
    connectors: ["klaviyo"],
    tier: "instant",
    clientIdEnv: "KLAVIYO_CLIENT_ID",
    clientSecretEnv: "KLAVIYO_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://www.klaviyo.com/oauth/authorize",
    scopes: "metrics:read flows:read campaigns:read",
    usePkce: true,
    portal: "https://www.klaviyo.com/settings/account/api-keys",
    note: "Uses PKCE S256 and HTTP Basic token exchange.",
  },
  {
    provider: "posthog",
    connectors: ["posthog"],
    tier: "instant",
    clientIdEnv: "POSTHOG_CLIENT_ID",
    clientSecretEnv: "POSTHOG_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://us.posthog.com/oauth/authorize",
    scopes: "insight:read query:read",
    usePkce: true,
    portal: "https://us.posthog.com/settings/user-api-keys",
    note: "Register an OAuth app in PostHog settings with PKCE S256.",
  },
  {
    provider: "bing",
    connectors: ["bing"],
    tier: "instant",
    clientIdEnv: "BING_CLIENT_ID",
    clientSecretEnv: "BING_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://www.bing.com/webmasters/OAuth/authorize",
    scopes: "webmaster.read",
    usePkce: false,
    portal: "https://www.bing.com/webmasters/about",
    note: "Register an OAuth client under Settings -> API Access.",
  },
  {
    provider: "ahrefs",
    connectors: ["ahrefs"],
    tier: "instant",
    clientIdEnv: "AHREFS_CLIENT_ID",
    clientSecretEnv: "AHREFS_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://app.ahrefs.com/web/oauth/authorize",
    scopes: "apiv3-integration-apps",
    usePkce: true,
    portal: "https://app.ahrefs.com/account/api-keys",
    note: "Create an Ahrefs Connect OAuth app with PKCE S256.",
  },
  {
    provider: "hubspot",
    connectors: ["hubspot"],
    tier: "unlisted_public",
    clientIdEnv: "HUBSPOT_CLIENT_ID",
    clientSecretEnv: "HUBSPOT_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://app.hubspot.com/oauth/authorize",
    scopes: "content crm.objects.deals.read crm.objects.contacts.read",
    usePkce: false,
    portal: "https://developers.hubspot.com/",
    note: "Unlisted Public App works immediately for external accounts.",
  },
  {
    provider: "slack",
    connectors: ["slack"],
    tier: "unlisted_public",
    clientIdEnv: "SLACK_CLIENT_ID",
    clientSecretEnv: "SLACK_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://slack.com/oauth/v2/authorize",
    scopes: "chat:write,channels:read",
    usePkce: false,
    portal: "https://api.slack.com/apps",
    note: "Enable Manage Distribution -> Activate Public Distribution.",
  },
  {
    provider: "shopify",
    connectors: ["shopify"],
    tier: "marketplace_review",
    clientIdEnv: "SHOPIFY_CLIENT_ID",
    clientSecretEnv: "SHOPIFY_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://{shop}/admin/oauth/authorize",
    scopes: "read_products,write_products,read_reports,read_analytics",
    usePkce: false,
    portal: "https://partners.shopify.com/",
    note: "HMAC verified on callback. Custom Distribution works 1-by-1 before review.",
  },
  {
    provider: "webflow",
    connectors: ["webflow"],
    tier: "marketplace_review",
    clientIdEnv: "WEBFLOW_CLIENT_ID",
    clientSecretEnv: "WEBFLOW_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://webflow.com/oauth/authorize",
    scopes: "sites:read cms:read cms:write pages:read pages:write",
    usePkce: false,
    portal: "https://webflow.com/dashboard",
    note: "External workspaces require review or a 5-user test group.",
  },
  {
    provider: "vercel",
    connectors: ["vercel"],
    tier: "marketplace_review",
    clientIdEnv: "VERCEL_CLIENT_ID",
    clientSecretEnv: "VERCEL_CLIENT_SECRET",
    callbackPath: "/api/connections/oauth/provider/callback",
    authUrl: "https://vercel.com/integrations/oauth/authorize",
    scopes: "read:project write:redirects",
    usePkce: false,
    portal: "https://vercel.com/dashboard/integrations/console",
    note: "Submit integration review before opening to external teams.",
  },
];

function parseEnvFile(filePath) {
  const map = new Map();
  if (!existsSync(filePath)) return map;
  const content = readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (val.length > 0) map.set(key, val);
  }
  return map;
}

function buildReport() {
  const env = parseEnvFile(ENV_LOCAL_PATH);
  const fallbackAllowed =
    (env.get("ALLOW_COMPOSIO_FALLBACK") ?? process.env.ALLOW_COMPOSIO_FALLBACK ?? "")
      .trim()
      .toLowerCase() === "true" &&
    Boolean(env.get("COMPOSIO_API_KEY") || process.env.COMPOSIO_API_KEY);

  const items = PROVIDERS.map((p) => {
    const hasClientId =
      env.has(p.clientIdEnv) ||
      Boolean(process.env[p.clientIdEnv]?.trim()) ||
      Boolean(p.altClientIdEnv && (env.has(p.altClientIdEnv) || process.env[p.altClientIdEnv]?.trim()));
    const hasClientSecret =
      env.has(p.clientSecretEnv) ||
      Boolean(process.env[p.clientSecretEnv]?.trim()) ||
      Boolean(
        p.altClientSecretEnv &&
          (env.has(p.altClientSecretEnv) || process.env[p.altClientSecretEnv]?.trim()),
      );
    const mode =
      hasClientId && hasClientSecret
        ? "direct_whyiq"
        : fallbackAllowed
          ? "composio_fallback"
          : "needs_credentials";
    return {
      provider: p.provider,
      connectors: p.connectors,
      tier: p.tier,
      mode,
      hasClientId,
      hasClientSecret,
      clientIdEnv: p.clientIdEnv,
      clientSecretEnv: p.clientSecretEnv,
      callbackLocal: `${LOCAL_ORIGIN}${p.callbackPath}`,
      callbackProd: `${PROD_ORIGIN}${p.callbackPath}`,
      scopes: p.scopes,
      developerPortalUrl: p.portal,
      note: p.note,
    };
  });

  const summary = {
    totalApps: items.length,
    directWhyIq: items.filter((i) => i.mode === "direct_whyiq").length,
    composioFallback: items.filter((i) => i.mode === "composio_fallback").length,
    needsCredentials: items.filter((i) => i.mode === "needs_credentials").length,
  };

  return {
    envFileExists: existsSync(ENV_LOCAL_PATH),
    composioFallbackAllowed: fallbackAllowed,
    summary,
    providers: items,
  };
}

function upsertEnvKeys(filePath, updates) {
  const existingLines = existsSync(filePath)
    ? readFileSync(filePath, "utf8").split(/\r?\n/)
    : [];
  const remaining = new Map(Object.entries(updates));
  const nextLines = existingLines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) return line;
    const key = trimmed.slice(0, eq).trim();
    if (!remaining.has(key)) return line;
    const val = remaining.get(key);
    remaining.delete(key);
    return `${key}=${val}`;
  });
  for (const [key, val] of remaining.entries()) {
    nextLines.push(`${key}=${val}`);
  }
  const output = nextLines.join("\n").replace(/\n+$/, "") + "\n";
  writeFileSync(filePath, output, "utf8");
}

function askSecret(promptText) {
  return new Promise((res) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    const origWrite = rl._writeToOutput.bind(rl);
    let muted = false;
    rl._writeToOutput = (str) => {
      if (muted && str !== "\n" && str !== "\r\n") return;
      origWrite(str);
    };
    process.stdout.write(promptText);
    muted = true;
    rl.question("", (answer) => {
      muted = false;
      process.stdout.write("\n");
      rl.close();
      res(answer.trim());
    });
  });
}

function askPlain(promptText) {
  return new Promise((res) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(promptText, (answer) => {
      rl.close();
      res(answer.trim());
    });
  });
}

async function runSet(providerArg) {
  const target = PROVIDERS.find((p) => p.provider === providerArg.toLowerCase());
  if (!target) {
    console.error(`Unknown provider "${providerArg}". Valid options: ${PROVIDERS.map((p) => p.provider).join(", ")}`);
    process.exit(1);
  }
  console.log(`\nWhyIQ Direct OAuth Setup: ${target.provider}`);
  console.log(`Portal:           ${target.portal}`);
  console.log(`Callback (local): ${LOCAL_ORIGIN}${target.callbackPath}`);
  console.log(`Callback (prod):  ${PROD_ORIGIN}${target.callbackPath}`);
  console.log(`Scopes:           ${target.scopes}`);
  console.log(`Note:             ${target.note}\n`);

  const clientId = await askPlain(`Paste ${target.clientIdEnv}: `);
  if (!clientId) {
    console.error("Cancelled: Client ID cannot be empty.");
    process.exit(1);
  }
  const clientSecret = await askSecret(`Paste ${target.clientSecretEnv} (hidden): `);
  if (!clientSecret) {
    console.error("Cancelled: Client Secret cannot be empty.");
    process.exit(1);
  }

  upsertEnvKeys(ENV_LOCAL_PATH, {
    [target.clientIdEnv]: clientId,
    [target.clientSecretEnv]: clientSecret,
  });

  const params = new URLSearchParams({
    client_id: "REDACTED_PREVIEW",
    redirect_uri: `${LOCAL_ORIGIN}${target.callbackPath}`,
    response_type: "code",
    scope: target.scopes,
  });
  const sampleAuthUrl = `${target.authUrl}?${params.toString()}`;
  console.log(`\nSaved ${target.clientIdEnv} and ${target.clientSecretEnv} to mcp-hub/.env.local.`);
  console.log(`Authorize URL check: ${sampleAuthUrl}\n`);
}

function printTable(report) {
  console.log("\nWhyIQ Direct OAuth Readiness (mcp-hub/.env.local)");
  console.log(
    `Direct WhyIQ: ${report.summary.directWhyIq}/${report.summary.totalApps} | ` +
      `Composio fallback allowed: ${report.composioFallbackAllowed} | ` +
      `Needs credentials: ${report.summary.needsCredentials}\n`,
  );
  const pad = (str, len) => String(str).padEnd(len, " ");
  console.log(
    `${pad("PROVIDER", 12)} ${pad("TIER", 20)} ${pad("MODE", 20)} ${pad("ID", 4)} ${pad("SEC", 4)} PORTAL`,
  );
  console.log("-".repeat(100));
  for (const p of report.providers) {
    console.log(
      `${pad(p.provider, 12)} ${pad(p.tier, 20)} ${pad(p.mode, 20)} ${pad(p.hasClientId ? "yes" : "no", 4)} ${pad(p.hasClientSecret ? "yes" : "no", 4)} ${p.developerPortalUrl}`,
    );
  }
  console.log("\nShared Callback URLs:");
  console.log(`  Google (GSC, GA4, GMC): ${LOCAL_ORIGIN}/api/connections/oauth/google/callback  |  ${PROD_ORIGIN}/api/connections/oauth/google/callback`);
  console.log(`  All other 11 providers: ${LOCAL_ORIGIN}/api/connections/oauth/provider/callback  |  ${PROD_ORIGIN}/api/connections/oauth/provider/callback`);
  console.log("\nCommands:");
  console.log("  node scripts/oauth-setup.mjs --check");
  console.log("  node scripts/oauth-setup.mjs --json");
  console.log("  node scripts/oauth-setup.mjs --set <provider>\n");
}

const args = process.argv.slice(2);
if (args.includes("--json")) {
  console.log(JSON.stringify(buildReport(), null, 2));
} else if (args.includes("--set")) {
  const idx = args.indexOf("--set");
  const providerArg = args[idx + 1];
  if (!providerArg) {
    console.error("Usage: node scripts/oauth-setup.mjs --set <provider>");
    process.exit(1);
  }
  await runSet(providerArg);
} else {
  printTable(buildReport());
}
