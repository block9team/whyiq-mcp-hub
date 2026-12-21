// Passive stack detector with strict SSRF guard.
// Fingerprints CMS, hosting edge, and analytics scripts from HTTP response headers
// and initial HTML without invasive scanning.

import dns from "dns/promises";
import net from "net";
import { normalizeConnectorDomain } from "./store";
import type { StackDetectionResult } from "./types";

export function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
      return true;
    }
    if (lower.startsWith("::ffff:")) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

export function isBlockedHostname(rawHost: string): boolean {
  const host = normalizeConnectorDomain(rawHost);
  if (!host || !host.includes(".")) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }
  if (net.isIP(host)) return isPrivateOrReservedIp(host);
  return false;
}

export function isSafeExternalHost(rawHost: string): boolean {
  const trimmed = (rawHost || "").trim();
  if (!trimmed) return false;
  if (/[\s@/\\:;\x00-\x1f\x7f]/.test(trimmed)) return false;
  const normalized = normalizeConnectorDomain(trimmed);
  if (!normalized || !normalized.includes(".") || normalized === "my-site.example") return false;
  if (isBlockedHostname(normalized)) return false;
  if (net.isIP(normalized) && isPrivateOrReservedIp(normalized)) return false;
  return true;
}

export function fingerprintHtmlAndHeaders(
  html: string,
  headers: Record<string, string>,
): Array<{ connectorId: string; evidence: string }> {
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    h[k.toLowerCase()] = (v || "").toLowerCase();
  }
  const body = (html || "").toLowerCase();
  const signals: Array<{ connectorId: string; evidence: string }> = [];
  const pushOnce = (connectorId: string, evidence: string) => {
    if (!signals.some((s) => s.connectorId === connectorId)) {
      signals.push({ connectorId, evidence });
    }
  };

  if (h["cf-ray"] || (h["server"] ?? "").includes("cloudflare")) {
    pushOnce("cloudflare", "Cloudflare response header detected");
  }
  if (h["x-vercel-id"] || (h["server"] ?? "").includes("vercel")) {
    pushOnce("vercel", "Vercel response header detected");
  }
  if (h["x-shopify-stage"] || body.includes("cdn.shopify.com") || body.includes("shopify.theme")) {
    pushOnce("shopify", "Shopify storefront assets detected");
  }
  if (body.includes("website-files.com") || body.includes('content="webflow"') || body.includes("data-wf-site")) {
    pushOnce("webflow", "Webflow site markup detected");
  }
  if (body.includes("/wp-content/") || body.includes("/wp-includes/") || body.includes('content="wordpress')) {
    pushOnce("wordpress", "WordPress assets detected");
  }
  if (body.includes("framerusercontent.com") || body.includes("framer.com/m/")) {
    pushOnce("framer", "Framer site markup detected");
  }
  if (body.includes("js.hs-scripts.com") || body.includes("hs-analytics") || body.includes("hubspot")) {
    pushOnce("hubspot", "HubSpot script or CMS signature detected");
  }
  if (body.includes("googletagmanager.com/gtag/js") || body.includes("google-analytics.com/g/collect")) {
    pushOnce("ga4", "Google Analytics (gtag) script detected");
  }
  if (body.includes("clarity.ms/tag/")) {
    pushOnce("clarity", "Microsoft Clarity tag detected");
  }
  if (body.includes("posthog.com") || body.includes("i.posthog.com")) {
    pushOnce("posthog", "PostHog snippet detected");
  }
  if (body.includes("plausible.io/js/")) {
    pushOnce("plausible", "Plausible script detected");
  }
  if (body.includes("wp-content/plugins/woocommerce") || body.includes("woocommerce-js") || body.includes("wc-blocks")) {
    pushOnce("woocommerce", "WooCommerce storefront markup detected");
  }
  if (body.includes("static.klaviyo.com") || body.includes("klaviyo.js")) {
    pushOnce("klaviyo", "Klaviyo onsite script detected");
  }

  return signals;
}

export async function detectStackForDomain(rawDomain: string): Promise<StackDetectionResult> {
  const domain = normalizeConnectorDomain(rawDomain);
  if (isBlockedHostname(domain)) {
    return {
      domain,
      checkedUrl: "",
      detectedConnectorIds: [],
      signals: [],
      error: "Invalid or private domain blocked by SSRF guard.",
    };
  }

  try {
    const records = await dns.lookup(domain, { all: true });
    if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
      return {
        domain,
        checkedUrl: `https://${domain}/`,
        detectedConnectorIds: [],
        signals: [],
        error: "Resolved IP address is private or reserved.",
      };
    }
  } catch {
    return {
      domain,
      checkedUrl: `https://${domain}/`,
      detectedConnectorIds: [],
      signals: [],
      error: "Could not resolve domain DNS.",
    };
  }

  const checkedUrl = `https://${domain}/`;
  try {
    const res = await fetch(checkedUrl, {
      method: "GET",
      redirect: "follow",
      headers: { "User-Agent": "WhyIQStackCheck/1.0 (+https://www.whyiq.ai)" },
      signal: AbortSignal.timeout(5000),
    });
    const finalHost = new URL(res.url).hostname;
    if (isBlockedHostname(finalHost)) {
      return {
        domain,
        checkedUrl,
        detectedConnectorIds: [],
        signals: [],
        error: "Redirect target blocked by SSRF guard.",
      };
    }

    const headerMap: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      headerMap[key] = value;
    });
    const html = (await res.text()).slice(0, 120_000);
    const signals = fingerprintHtmlAndHeaders(html, headerMap);

    return {
      domain,
      checkedUrl: res.url,
      detectedConnectorIds: signals.map((s) => s.connectorId),
      signals,
    };
  } catch {
    return {
      domain,
      checkedUrl,
      detectedConnectorIds: [],
      signals: [],
      error: "Site did not respond within timeout.",
    };
  }
}
