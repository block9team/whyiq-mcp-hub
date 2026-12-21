import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test.describe("Standalone Visual MCP & Connections Hub (port 3010)", () => {
  test("runs independently with zero auth wall, external WhyIQ connectors, encrypted BYOK, caps, invites, dry-run/undo, and /api/mcp", async ({
    browser,
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const domain = `hub-${randomUUID().slice(0, 8)}.example`;

    // 1. Open standalone root directly with zero login wall and zero cookie banner.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/?domain=${encodeURIComponent(domain)}`);
    await expect(page.getByText(/Visual MCP & Connections Hub/i)).toBeVisible();
    await expect(page.locator("[data-cookie-banner]")).toHaveCount(0);

    for (const vp of [
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(overflow, `horizontal overflow at ${vp.width}x${vp.height}`).toBe(false);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // 2. Verify GSC drawer uses real Google OAuth link instead of placeholder connect.
    await page.locator('[data-hub-tab="connections"]').click();
    await page.locator('[data-conn-row="gsc"]').click();
    const gscOauthLink = page.locator('[data-connect-oauth="gsc"]');
    await expect(gscOauthLink).toBeVisible();
    await expect(gscOauthLink).toHaveAttribute("href", /\/api\/connections\/oauth\/google\/start\?/);
    await page.getByRole("button", { name: "Close drawer", exact: true }).click();

    // 3. Verify WhyIQ AI Radar shows 1-click OAuth above the fold and collapsed manual token fallback.
    await page.locator('[data-conn-row="radar"]').click();
    const whyiqOauthLink = page.locator('[data-connect-oauth="radar"]');
    await expect(whyiqOauthLink).toBeVisible();
    await expect(whyiqOauthLink).toHaveAttribute("href", /\/api\/connections\/oauth\/whyiq\/start\?/);
    await expect(page.locator("#setup-api-key")).not.toBeVisible();
    await page.locator('[data-manual-fallback="true"] > summary').click();
    await expect(page.locator("#setup-api-key")).toBeVisible();
    await page.getByRole("button", { name: "Close drawer", exact: true }).click();

    // 4. Connect Clarity BYOK key and verify secret is never returned in plaintext.
    await page.getByRole("button", { name: "Add Input" }).click();
    await page.getByLabel("Search connections catalog").fill("clarity");
    await page.locator('[data-catalog-select="clarity"]').click();
    const secret = "hub_e2e_secret_9876";
    await page.locator("#setup-api-key").fill(secret);
    await page.locator('[data-connect-submit="clarity"]').click();
    await expect(page.getByText(/Connected \(byok\)/i)).toBeVisible();

    const apiText = await page.evaluate(async (dom) => {
      const res = await fetch(`/api/connections?domain=${encodeURIComponent(dom)}`);
      return await res.text();
    }, domain);
    expect(apiText).not.toContain(secret);
    expect(apiText).toContain("****9876");

    await page.reload();
    await expect(page.locator('[data-truth-card="clarity"]')).toBeVisible();

    // 5. Connect DataForSEO WhyIQ Managed ($5 -> $0 cap persistence).
    await page.locator('[data-hub-tab="connections"]').click();
    await page.getByRole("button", { name: "Add Input" }).click();
    await page.getByLabel("Search connections catalog").fill("dataforseo");
    await page.locator('[data-catalog-select="dataforseo"]').click();
    await page.locator("#setup-hard-cap").fill("5");
    await page.locator('[data-connect-submit="dataforseo"]').first().click();
    await page.locator("#inspector-hard-cap").fill("0");
    await page.getByRole("button", { name: "Save Cap" }).click();
    await expect(page.getByText(/Hard cap updated to \$0\/mo/i)).toBeVisible();
    await page.reload();
    await page.locator('[data-hub-tab="connections"]').click();
    await expect(page.locator('[data-conn-row="dataforseo"]')).toContainText("$0/mo cap");

    // 6. WooCommerce shows 1-click Approve above the fold; expand manual fallback to connect REST key & toggle wc_stock.
    await page.getByRole("button", { name: "Add Input" }).click();
    await page.getByLabel("Search connections catalog").fill("woocommerce");
    await page.locator('[data-catalog-select="woocommerce"]').click();
    await expect(page.locator('[data-connect-oauth="woocommerce"]')).toBeVisible();
    await page.locator('[data-manual-fallback="true"] > summary').click();
    await page.locator("#setup-api-key").fill("ck_hub_readonly_5512");
    await page.locator('[data-connect-submit="woocommerce"]').click();
    const wcToggle = page.locator('[data-feed-toggle="wc_stock"]');
    await expect(wcToggle).toBeChecked();
    await wcToggle.click();
    await expect(wcToggle).not.toBeChecked();
    await page.reload();
    await page.locator('[data-hub-tab="connections"]').click();
    await page.locator('[data-conn-row="woocommerce"]').click();
    await expect(page.locator('[data-feed-toggle="wc_stock"]')).not.toBeChecked();
    await page.getByRole("button", { name: "Close drawer", exact: true }).click();

    // 7. WordPress shows 1-click Approve above the fold; expand manual fallback to generate 72h invite.
    await page.getByRole("button", { name: "Add Delivery Tool" }).click();
    await page.getByLabel("Search connections catalog").fill("wordpress");
    await page.locator('[data-catalog-select="wordpress"]').click();
    await expect(page.locator('[data-connect-oauth="wordpress"]')).toBeVisible();
    await page.locator('[data-manual-fallback="true"] > summary').click();
    await page.locator('[data-create-invite-btn="true"]').click();
    const rawInviteUrl = (await page.locator('[data-created-invite-url="true"]').textContent())?.trim() ?? "";
    const token = rawInviteUrl.split("/connect/invite/")[1]?.split("?")[0] ?? "";
    const baseOrigin = new URL(page.url()).origin;
    const visitUrl = `${baseOrigin}/connect/invite/${token}`;

    const guestContext = await browser.newContext();
    try {
      const gp = await guestContext.newPage();
      await gp.goto(visitUrl);
      await gp.getByRole("button", { name: /Authorize WordPress/i }).click();
      await expect(gp.getByRole("heading", { name: /Connected WordPress/i })).toBeVisible();
      await gp.goto(visitUrl);
      await expect(gp.getByRole("heading", { name: /already used/i })).toBeVisible();
      const status = await gp.evaluate(async (tok) => (await fetch(`/api/connections/invites/${tok}`)).status, token);
      expect(status).toBe(410);
    } finally {
      await guestContext.close();
    }
    await page.getByRole("button", { name: "Close drawer", exact: true }).click();

    // 8. 02 Ask & Send: Ask fallback + ecom_pdp_truth + Dry-Run -> Stage -> 1-Click Undo.
    await page.locator('[data-hub-tab="ask"]').click();
    await page.getByLabel("Ask across truth").fill("Summarize my connected sources");
    await page.getByRole("button", { name: /Ask Across Truth/i }).click();
    await expect(page.locator('[data-ask-answer-card="true"]')).toContainText(/Fused:/i, { timeout: 15_000 });

    await page.locator('[data-report-row="ecom_pdp_truth"]').click();
    await expect(page.getByRole("heading", { name: /Ecommerce PDP Revenue, Funnel & Shopping Feed Audit/i })).toBeVisible();
    await page.locator('[data-preview-deliver="true"]').click();
    await expect(page.locator('[data-delivery-preview="true"]')).toContainText(/SHA-256:/i);
    await page.locator('[data-approve-deliver="true"]').click();
    await page.locator("[data-undo-ledger]").first().click();
    await expect(page.locator("[data-ledger-row]").first()).toContainText("rolled_back");

    // 9. Standalone /api/mcp JSON-RPC endpoint works directly.
    const mcpCheck = await page.evaluate(async (dom) => {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "hub_list_connections", arguments: { domain: dom } },
        }),
      });
      return { status: res.status, json: await res.json() };
    }, domain);
    expect(mcpCheck.status).toBe(200);
    expect(mcpCheck.json.result.structuredContent.totalCatalog).toBe(24);

    // 10. Sync All Inputs completes cleanly on 01 Truth.
    await page.locator('[data-hub-tab="truth"]').click();
    await page.locator('[data-sync-all="true"]').click();
    await expect(page.getByText(/Synced \d+ connected input/i)).toBeVisible({ timeout: 15_000 });

    // 11. Command Search (Cmd+K) & Right Filter Rail checks.
    await page.locator('[data-open-command-search="true"]').click();
    await page.locator('[data-command-search-input="true"]').fill("clarity");
    await expect(page.locator('[data-command-item="conn_clarity"]')).toBeVisible();
    await page.keyboard.press("Escape");

    await page.locator('[data-hub-tab="connections"]').click();
    await expect(page.locator('[data-category-section="Search & Web Traffic"]')).toBeVisible();
    await page.locator('[data-filter-category="Search & Web Traffic"]').click();
    await expect(page.locator('[data-conn-row="gsc"]')).toBeVisible();
    await page.locator('[data-filter-category="all"]').click();

    await page.locator('[data-view-mode="wire"]').click();
    await expect(page.locator('[data-wire-view="true"]')).toBeVisible();
    await page.locator('[data-trace-btn="gsc"]').click();
    await expect(page.getByText(/Tracing: Search Console/i)).toBeVisible();
    await page.locator('[data-view-mode="catalog"]').click();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
