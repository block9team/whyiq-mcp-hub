# Contributing to WhyIQ Visual MCP Hub

Thank you for helping improve the open-source Visual MCP Hub.

## Adding a New Connector

Every connector lives cleanly inside `mcp-hub`:

1. **Register the manifest** in `src/lib/connectors/registry.ts`:
   - Choose `direction` (`input` or `delivery`), category, `authTier`, `vendorPricingTier`, and real supported `feeds` (never invent endpoints or metrics).
   - Use plain vendor pricing annotations (`free`, `free_tier`, `paid_vendor`, `starter_pool`, or `built_in`) instead of `$0`.
2. **Add the adapter**:
   - Read sources: implement in `src/lib/connectors/adapters/read-adapters.ts`.
   - Delivery channels: implement in `src/lib/connectors/adapters/delivery-adapters.ts`, preserving the Honesty Gate and rollback snapshot handling.
   - Validate any user-supplied external host with `isSafeExternalHost`.
3. **Add logo metadata** in `src/components/connections/connector-logos.ts`.
4. **Add unit tests** in `src/lib/connectors/hub-core.test.ts` using mocked `fetchFn` (no live network calls in unit tests).

## Pull Request Checklist

Run all checks before opening a PR:

```bash
pnpm test:unit
pnpm typecheck
pnpm lint
pnpm check:oss
```

Style guidelines:
- Keep brand casing as `WhyIQ` in user-visible text and docs.
- Never use em dashes in UI copy or documentation.
- Respect the distinction between **measured** weekly AI visibility (`WhyIQ AI Radar`) and **predicted** on-page readiness (`WhyIQ Page Scanner`, `CTA Pull` formatted as `{value} / 100`).
- Never commit `.env.local`, `.data/`, API keys, or mock customer metrics labeled as live.
