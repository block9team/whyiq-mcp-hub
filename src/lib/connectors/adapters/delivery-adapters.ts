// Safe draft-only delivery adapters with Honesty Gate, SHA-256 before-snapshots,
// Applied Fixes Ledger recording, and 1-click rollback.

import { extractPlaceholders, contentHash, sanitizeForAgent } from "../../safety";
import { isSafeExternalHost } from "../detect-stack";
import { createComposioProxyFetch, isComposioSecret } from "../composio-broker";
import { getConnectorManifest } from "../registry";
import {
  getHubFixById,
  listDomainBindings,
  markHubFixRolledBack,
  readBindingSecretPayload,
  stageHubFix,
} from "../store";
import type { DeliveryDryRunResult } from "../types";
import { refreshOAuthTokenIfNeeded, type FetchLike } from "./read-adapters";

export interface DeliverReportRequest {
  ownerUserId: string;
  domain: string;
  deliveryConnectorId: string;
  reportId: string;
  title: string;
  summaryMarkdown: string;
  targetUrl?: string;
  dryRun: boolean;
  resolvedPlaceholders?: Record<string, string>;
  fetchFn?: FetchLike;
}

function applyResolvedPlaceholders(
  text: string,
  resolved?: Record<string, string>,
): string {
  if (!resolved) return text;
  let out = text;
  for (const [k, v] of Object.entries(resolved)) {
    if (k && typeof v === "string" && v.trim()) {
      out = out.split(k).join(v.trim());
    }
  }
  return out;
}

function parseBasicCredentials(raw: string): { user: string; pass: string } | null {
  const idx = raw.indexOf(":");
  if (idx <= 0 || idx === raw.length - 1) return null;
  return { user: raw.slice(0, idx).trim(), pass: raw.slice(idx + 1).trim() };
}

export async function deliverConnectionReport(
  req: DeliverReportRequest,
): Promise<DeliveryDryRunResult> {
  const fetchFn = req.fetchFn ?? fetch;
  const manifest = getConnectorManifest(req.deliveryConnectorId);
  if (!manifest) {
    return {
      ok: false,
      dryRun: req.dryRun,
      deliveryConnectorId: req.deliveryConnectorId,
      targetLabel: req.deliveryConnectorId,
      mode: "staged_in_whyiq",
      beforeHash: "",
      previewSummary: "",
      payloadPreview: {},
      error: `Unknown delivery connector "${req.deliveryConnectorId}".`,
    };
  }

  const cleanTitle = sanitizeForAgent(applyResolvedPlaceholders(req.title, req.resolvedPlaceholders)).slice(0, 140);
  const cleanBody = sanitizeForAgent(applyResolvedPlaceholders(req.summaryMarkdown, req.resolvedPlaceholders)).slice(0, 8000);

  // Honesty Gate: block unresolved [fill in: ...] placeholders before touching any provider.
  const unresolved = [
    ...extractPlaceholders(cleanTitle),
    ...extractPlaceholders(cleanBody),
  ].filter((v, i, arr) => arr.indexOf(v) === i);

  const beforeHash = contentHash(`${req.domain}|${req.reportId}|${cleanTitle}`);
  if (unresolved.length > 0) {
    return {
      ok: false,
      dryRun: req.dryRun,
      deliveryConnectorId: req.deliveryConnectorId,
      targetLabel: manifest.name,
      mode: "staged_in_whyiq",
      beforeHash,
      previewSummary: "Blocked by Honesty Gate: unresolved placeholder facts remain.",
      payloadPreview: { title: cleanTitle, unresolvedPlaceholders: unresolved },
      unresolvedPlaceholders: unresolved,
      error: "Resolve all [fill in: ...] placeholder slots before staging or sending.",
    };
  }

  const binding = listDomainBindings(req.ownerUserId, req.domain).find(
    (b) => b.connectorId === req.deliveryConnectorId && b.isEnabled,
  );
  const secret = binding ? readBindingSecretPayload(req.ownerUserId, binding.id) : null;
  const effectiveFetch: FetchLike = isComposioSecret(secret)
    ? createComposioProxyFetch({
        connectedAccountId: secret!.composio_account_id!,
        userId: secret!.composio_user_id,
        baseFetch: fetchFn,
      })
    : fetchFn;
  const isPlaceholder = !secret || secret.oauthState === "connected_placeholder";
  let rawToken = secret?.access_token?.trim() || secret?.apiKey?.trim() || "";
  if (binding && secret && !isComposioSecret(secret) && secret.refresh_token?.trim()) {
    const refreshed = await refreshOAuthTokenIfNeeded(
      req.ownerUserId,
      binding,
      secret,
      req.deliveryConnectorId,
      fetchFn,
    );
    if (refreshed) rawToken = refreshed;
  }

  let mode: "live_external" | "staged_in_whyiq" = "staged_in_whyiq";
  if (
    !isPlaceholder &&
    rawToken &&
    (req.deliveryConnectorId === "slack" ||
      req.deliveryConnectorId === "github" ||
      req.deliveryConnectorId === "wordpress")
  ) {
    mode = "live_external";
  }

  const targetLabel = binding?.propertyLabel || binding?.propertyId || `${manifest.name} (${req.domain})`;
  const payloadPreview: Record<string, unknown> = {
    destination: manifest.name,
    target: targetLabel,
    draftOnly: true,
    title: cleanTitle,
    bodyPreview: cleanBody.slice(0, 600),
    beforeHash,
  };

  if (req.dryRun) {
    return {
      ok: true,
      dryRun: true,
      deliveryConnectorId: req.deliveryConnectorId,
      targetLabel,
      mode,
      beforeHash,
      previewSummary:
        mode === "live_external"
          ? `Ready to deliver safely to ${manifest.name} (${targetLabel}) in draft/review mode.`
          : `No live token configured for ${manifest.name}. Approving will stage this safely in WhyIQ's Applied History & Rollback Ledger.`,
      payloadPreview,
    };
  }

  let externalRef: string | null = null;
  let deliveryError: string | null = null;

  if (mode === "live_external" && req.deliveryConnectorId === "slack") {
    try {
      if (rawToken.startsWith("https://hooks.slack.com/")) {
        const res = await fetchFn(rawToken, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: `*${cleanTitle}*\n\n${cleanBody.slice(0, 2800)}` }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) deliveryError = `Slack webhook returned HTTP ${res.status}.`;
        else externalRef = JSON.stringify({ provider: "slack_webhook" });
      } else {
        const channel = binding?.propertyId || "#general";
        const res = await effectiveFetch("https://slack.com/api/chat.postMessage", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${rawToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            channel,
            text: `*${cleanTitle}*\n\n${cleanBody.slice(0, 2800)}`,
          }),
          signal: AbortSignal.timeout(8000),
        });
        const data = (await res.json()) as { ok?: boolean; ts?: string; channel?: string; error?: string };
        if (!res.ok || !data.ok) {
          deliveryError = `Slack API error: ${data.error ?? `HTTP ${res.status}`}`;
        } else {
          externalRef = JSON.stringify({ provider: "slack", channel: data.channel ?? channel, ts: data.ts });
        }
      }
    } catch (err) {
      deliveryError = err instanceof Error ? err.message : "Slack request failed.";
    }
  } else if (mode === "live_external" && req.deliveryConnectorId === "github") {
    const repo = binding?.propertyId ?? "";
    if (!repo.includes("/")) {
      deliveryError = "Set GitHub target as owner/repo in the Inspector drawer first.";
    } else {
      try {
        const headers = {
          Authorization: `Bearer ${rawToken}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "WhyIQConnectionsHub/1.0",
        };
        const repoRes = await effectiveFetch(`https://api.github.com/repos/${repo}`, { headers, signal: AbortSignal.timeout(8000) });
        const repoData = (await repoRes.json()) as { default_branch?: string };
        if (!repoRes.ok || !repoData.default_branch) {
          deliveryError = `GitHub repo lookup failed (HTTP ${repoRes.status}).`;
        } else {
          const baseBranch = repoData.default_branch;
          const refRes = await effectiveFetch(`https://api.github.com/repos/${repo}/git/ref/heads/${encodeURIComponent(baseBranch)}`, { headers, signal: AbortSignal.timeout(8000) });
          const refData = (await refRes.json()) as { object?: { sha?: string } };
          const baseSha = refData.object?.sha;
          if (!refRes.ok || !baseSha) {
            deliveryError = `Could not resolve base branch "${baseBranch}".`;
          } else {
            const shortId = beforeHash.slice(0, 8);
            const branchName = `whyiq/connections-${shortId}-${Date.now().toString(36).slice(-4)}`;
            const createRef = await effectiveFetch(`https://api.github.com/repos/${repo}/git/refs`, {
              method: "POST",
              headers,
              body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: baseSha }),
              signal: AbortSignal.timeout(8000),
            });
            if (!createRef.ok) {
              deliveryError = `Could not create branch (HTTP ${createRef.status}).`;
            } else {
              const filePath = `docs/whyiq-proposals/${req.reportId}-${shortId}.md`;
              const putRes = await effectiveFetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
                method: "PUT",
                headers,
                body: JSON.stringify({
                  message: `WhyIQ proposal: ${cleanTitle}`,
                  content: Buffer.from(`# ${cleanTitle}\n\n${cleanBody}\n`, "utf8").toString("base64"),
                  branch: branchName,
                }),
                signal: AbortSignal.timeout(8000),
              });
              if (!putRes.ok) {
                deliveryError = `Could not commit proposal file (HTTP ${putRes.status}).`;
              } else {
                const prRes = await effectiveFetch(`https://api.github.com/repos/${repo}/pulls`, {
                  method: "POST",
                  headers,
                  body: JSON.stringify({
                    title: `[WhyIQ Draft] ${cleanTitle}`,
                    head: branchName,
                    base: baseBranch,
                    body: cleanBody.slice(0, 4000),
                    draft: true,
                  }),
                  signal: AbortSignal.timeout(8000),
                });
                const prData = (await prRes.json()) as { number?: number; html_url?: string };
                if (!prRes.ok || !prData.number) {
                  deliveryError = `Could not open Draft PR (HTTP ${prRes.status}).`;
                } else {
                  externalRef = JSON.stringify({ provider: "github", repo, pullNumber: prData.number, url: prData.html_url });
                }
              }
            }
          }
        }
      } catch (err) {
        deliveryError = err instanceof Error ? err.message : "GitHub request failed.";
      }
    }
  } else if (mode === "live_external" && req.deliveryConnectorId === "wordpress") {
    const basic = parseBasicCredentials(rawToken);
    const wpHost = (binding?.propertyId || req.domain).replace(/^https?:\/\//, "").split("/")[0];
    if (!basic) {
      deliveryError = "Provide WordPress credentials as username:application_password.";
    } else if (!isSafeExternalHost(wpHost)) {
      deliveryError = "Blocked unsafe or placeholder WordPress host.";
    } else {
      try {
        const auth = Buffer.from(`${basic.user}:${basic.pass}`).toString("base64");
        const wpRes = await fetchFn(`https://${wpHost}/wp-json/wp/v2/posts`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            title: cleanTitle,
            content: cleanBody,
            status: "draft",
          }),
          signal: AbortSignal.timeout(8000),
        });
        const wpData = (await wpRes.json()) as { id?: number; link?: string };
        if (!wpRes.ok || !wpData.id) {
          deliveryError = `WordPress draft failed (HTTP ${wpRes.status}).`;
        } else {
          externalRef = JSON.stringify({ provider: "wordpress", host: wpHost, postId: wpData.id, url: wpData.link });
        }
      } catch (err) {
        deliveryError = err instanceof Error ? err.message : "WordPress request failed.";
      }
    }
  }

  if (deliveryError) {
    return {
      ok: false,
      dryRun: false,
      deliveryConnectorId: req.deliveryConnectorId,
      targetLabel,
      mode,
      beforeHash,
      previewSummary: "",
      payloadPreview,
      error: deliveryError,
    };
  }

  const row = stageHubFix({
    userId: req.ownerUserId,
    domain: req.domain,
    fixId: `conn_${req.reportId}_${req.deliveryConnectorId}`,
    subElement: req.deliveryConnectorId,
    title: `${manifest.name}: ${cleanTitle}`,
    pageUrl: req.targetUrl || `https://${req.domain}/`,
    targetRef: externalRef,
    beforeSnapshot: JSON.stringify({ domain: req.domain, reportId: req.reportId, beforeHash }),
    beforeHash,
    afterSnapshot: cleanBody.slice(0, 4000),
  });

  return {
    ok: true,
    dryRun: false,
    deliveryConnectorId: req.deliveryConnectorId,
    targetLabel,
    mode,
    beforeHash,
    previewSummary:
      mode === "live_external"
        ? `Delivered in safe draft/review mode to ${manifest.name} (${targetLabel}) and recorded in Applied History.`
        : `Staged in WhyIQ Applied History & Rollback Ledger for ${manifest.name}.`,
    payloadPreview,
    ledgerId: row.id,
    externalRef,
  };
}

export async function rollbackConnectionDelivery(
  ownerUserId: string,
  ledgerId: string,
  fetchFn: FetchLike = fetch,
): Promise<{ ok: boolean; status: string; note: string; error?: string }> {
  const row = getHubFixById(ledgerId);
  if (!row || row.user_id !== ownerUserId) {
    return { ok: false, status: "not_found", note: "", error: "Ledger entry not found." };
  }
  if (row.status === "rolled_back") {
    return { ok: true, status: "rolled_back", note: "Already rolled back." };
  }

  let note = "Rolled back inside WhyIQ Applied History ledger.";
  if (row.target_ref) {
    try {
      const ref = JSON.parse(row.target_ref) as {
        provider?: string;
        channel?: string;
        ts?: string;
        repo?: string;
        pullNumber?: number;
        host?: string;
        postId?: number;
      };
      const binding = listDomainBindings(ownerUserId, row.domain).find(
        (b) => b.connectorId === row.sub_element,
      );
      const secret = binding ? readBindingSecretPayload(ownerUserId, binding.id) : null;
      const effectiveFetch: FetchLike = isComposioSecret(secret)
        ? createComposioProxyFetch({
            connectedAccountId: secret!.composio_account_id!,
            userId: secret!.composio_user_id,
            baseFetch: fetchFn,
          })
        : fetchFn;
      const rawToken = secret?.access_token?.trim() || secret?.apiKey?.trim() || "";

      if (ref.provider === "slack" && rawToken && ref.channel && ref.ts) {
        await effectiveFetch("https://slack.com/api/chat.delete", {
          method: "POST",
          headers: { Authorization: `Bearer ${rawToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ channel: ref.channel, ts: ref.ts }),
          signal: AbortSignal.timeout(8000),
        });
        note = "Deleted Slack message and rolled back ledger entry.";
      } else if (ref.provider === "github" && rawToken && ref.repo && ref.pullNumber) {
        await effectiveFetch(`https://api.github.com/repos/${ref.repo}/pulls/${ref.pullNumber}`, {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${rawToken}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
            "User-Agent": "WhyIQConnectionsHub/1.0",
          },
          body: JSON.stringify({ state: "closed" }),
          signal: AbortSignal.timeout(8000),
        });
        note = `Closed GitHub Draft PR #${ref.pullNumber} and rolled back ledger entry.`;
      } else if (ref.provider === "wordpress" && rawToken && ref.host && ref.postId && isSafeExternalHost(ref.host)) {
        const basic = parseBasicCredentials(rawToken);
        if (basic) {
          const auth = Buffer.from(`${basic.user}:${basic.pass}`).toString("base64");
          await fetchFn(`https://${ref.host}/wp-json/wp/v2/posts/${ref.postId}`, {
            method: "DELETE",
            headers: { Authorization: `Basic ${auth}` },
            signal: AbortSignal.timeout(8000),
          });
          note = `Trashed WordPress draft #${ref.postId} and rolled back ledger entry.`;
        }
      }
    } catch {
      note = "Ledger rolled back (external provider cleanup best-effort could not complete).";
    }
  }

  markHubFixRolledBack(ledgerId);
  return { ok: true, status: "rolled_back", note };
}
