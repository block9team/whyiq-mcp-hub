# Security Policy

## Security Controls Built Into This Hub

- **Local Credential Encryption:** OAuth tokens and API keys stored in SQLite (`.data/hub.db`) are encrypted at rest with AES-256-GCM keyed from `HUB_SECRET`. Never commit `.env.local` or `.data/`.
- **SSRF Protection:** External store and CMS URLs (such as WooCommerce, Shopify, and WordPress) pass through `isSafeExternalHost` in `src/lib/connectors/detect-stack.ts`, blocking loopback, private IP, link-local metadata, and malformed hosts.
- **OAuth State & PKCE:**
  - Single-use database-backed OAuth pending states (`oauth_pending_states`) prevent replay attacks and cross-domain binding mismatches.
  - Google OAuth uses PKCE `S256`.
  - WordPress callback validates both the session cookie and domain match.
- **Honesty Gate:** Delivery adapters refuse to execute when unresolved `[fill in: ...]` placeholder slots remain in report titles or bodies.
- **Manual Hard Spend Caps:** Paid data connectors (such as DataForSEO) enforce per-domain monthly caps before executing network requests.

## Operational Best Practices

1. Generate a unique, high-entropy `HUB_SECRET` per environment.
2. Rotate any third-party API key (`COMPOSIO_API_KEY`, `GEMINI_API_KEY`, OAuth client secrets) before deploying publicly.
3. Run `pnpm check:oss` before publishing commits or forks to verify zero secrets or internal references leaked.
4. Put the hub behind HTTPS and your own authentication layer before exposing it on the public internet.

## Reporting a Vulnerability

Please report suspected security vulnerabilities privately to **security@whyiq.ai** rather than opening a public GitHub issue. Include reproduction steps and affected file paths so we can validate and ship a fix quickly.
