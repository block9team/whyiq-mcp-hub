# WhyIQ Visual MCP Hub

An open-source (MIT) visual workspace and remote HTTP MCP server that unifies **24 SEO, AEO, CRO, ecommerce, CMS, and delivery connectors** into one clean truth layer for AI assistants.

Built with Next.js 15, React 19, Tailwind CSS, and local SQLite storage with AES-256-GCM credential encryption.

## What You Get

- **Visual Connections Catalog & Wire View:** Toggle inputs and delivery channels on or off, inspect real feeds, set manual hard spend caps, and trace cables in a 3-column SVG diagram.
- **Combined Truth & Conflict Detection:** Reconciles data across connected sources (for example, Search Console organic clicks vs. GA4 conversions vs. Shopify/WooCommerce orders vs. Microsoft Clarity friction).
- **9 Grounded Reports:** BLUF Brief, Reconciliation, Citation Queue, CRO Queue, Ecommerce PDP Truth, Decay Watch, Alerts, Autofix Plan, and Off-site Ledger.
- **Ask Across Truth:** Optional BYOK Gemini Q&A grounded strictly in your live workspace snapshot.
- **Honesty Gate & 1-Click Rollback:** Blocks `[fill in: ...]` placeholders from shipping automatically and records every delivery in a local rollback ledger.
- **3 Live Read-Only MCP Tools (`/api/mcp`):**
  - `hub_list_connections`
  - `hub_get_combined_truth`
  - `hub_get_connection_report`

## Open-Core Architecture

This repository follows a clean **Open-Core Hub + Remote Intelligence** boundary:

| Layer | License | Where It Lives |
| --- | --- | --- |
| Visual MCP Hub UI, Wire View, reports, SQLite store, Honesty Gate, rollback ledger | **MIT (Open Source)** | This repository |
| 24 connector adapters (GSC, GA4, GMC, Clarity, Ahrefs, Semrush, DataForSEO, Shopify, WooCommerce, Klaviyo, WordPress, Webflow, Slack, GitHub, Cloudflare, Vercel, HubSpot, and more) | **MIT (Open Source)** | `src/lib/connectors/` |
| **WhyIQ AI Radar** (measures weekly AI visibility across major AI answer engines) | Proprietary (remote SaaS) | Connects via OAuth 2.1 to `https://www.whyiq.ai/api/mcp` |
| **WhyIQ Page Scanner** (predicts on-page readiness and simulates 50 buyers for Clarity and CTA Pull out of 100) | Proprietary (remote SaaS) | Connects via OAuth 2.1 to `https://www.whyiq.ai/api/mcp` |

No proprietary scoring weights, simulation prompts, or cloud credentials are shipped in this repository.

## 3-Minute Quickstart

### Prerequisites
- Node.js 20+
- `pnpm`

### 1. Install and Configure

```bash
pnpm install
cp .env.example .env.local
```

Set a long random `HUB_SECRET` in `.env.local` (used for local AES-256-GCM encryption of OAuth tokens and API keys).

### 2. Choose Your OAuth Setup

**Option A: Fastest 1-Click OAuth (Composio Free Hobby Key)**
1. Create a free Project API key (`ak_...`) in Composio.
2. In `.env.local`, set `COMPOSIO_API_KEY=<your-key>` and `ALLOW_COMPOSIO_FALLBACK=true`.
3. Connect Google Search Console, GA4, HubSpot, GitHub, and Slack in one click.

**Option B: Direct Self-Hosted OAuth (No Broker)**
1. Leave `ALLOW_COMPOSIO_FALLBACK=false`.
2. Fill in the provider client IDs and secrets you need in `.env.local` (see `.env.example` for callback URIs).

### 3. Start the Hub

```bash
pnpm dev
```

Open `http://localhost:3010`.

## Connect Your AI Client

Click **Connect AI** in the top navigation bar (or use the universal endpoint `http://localhost:3010/api/mcp` locally, or your deployed HTTPS `/api/mcp` URL in production):

| AI Client | Fastest Method | Notes |
| --- | --- | --- |
| **Cursor** | 1-click **Open in Cursor** deep link | Also provides copyable `.cursor/mcp.json` |
| **VS Code** | 1-click **Install in VS Code** deep link | Also provides copyable `.vscode/mcp.json` |
| **Claude Code** | `claude mcp add --transport http whyiq-hub <url>` | Restart active session after adding |
| **Claude (web/desktop)** | Paste hosted HTTPS `/api/mcp` URL | Also provides desktop JSON snippet |
| **ChatGPT** | Paste hosted HTTPS `/api/mcp` URL | Requires publicly reachable HTTPS |
| **Antigravity** | Copy `mcp_config.json` snippet | Uses `serverUrl` (not `url`) |

## Verification & Open-Source Export

```bash
pnpm test:unit
pnpm typecheck
pnpm lint
pnpm check:oss
```

To export a clean standalone copy outside a parent workspace (ready for `git init`):

```bash
node scripts/prepare-oss-export.mjs --export ../whyiq-mcp-hub-oss
```

## Security & Contributing

- Read [SECURITY.md](SECURITY.md) for encryption, SSRF protection, and vulnerability reporting.
- Read [CONTRIBUTING.md](CONTRIBUTING.md) to add a new connector adapter.

## License

[MIT](LICENSE)
