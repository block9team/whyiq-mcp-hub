// Atomic spend guard for metered connectors (DataForSEO, Ahrefs, Semrush).
// Uses SQLite IMMEDIATE transactions so concurrent calls cannot race past
// either the $2/mo free WhyIQ Managed starter allowance or manual $/mo hard caps.

import { randomUUID } from "crypto";
import { getDb } from "../db";
import { ensureConnectorSchema } from "./store";
import type {
  MonthlySpendSummary,
  SpendReservationRequest,
  SpendReservationResult,
} from "./types";

/** $2.00 / month free WhyIQ Managed starter allowance per workspace. */
export const FREE_MANAGED_ALLOWANCE_CENTS = 200;

export function currentBillingMonthUtc(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function reserveConnectorSpend(
  req: SpendReservationRequest,
  billingMonth = currentBillingMonthUtc(),
): SpendReservationResult {
  ensureConnectorSchema();
  const cost = Math.round(req.estimatedCostCents);
  if (!Number.isFinite(cost) || cost < 0) {
    return {
      allowed: false,
      reason: "invalid_amount",
      freeRemainingCents: 0,
      paidRemainingCents: 0,
      capCents: 0,
    };
  }

  const db = getDb();
  const runTx = db.transaction((): SpendReservationResult => {
    if (req.idempotencyKey) {
      const existing = db
        .prepare(`SELECT id, source_bucket FROM connector_spend_ledger WHERE idempotency_key = ?`)
        .get(req.idempotencyKey) as { id: string; source_bucket: "free_managed_allowance" | "paid_managed" | "byok_estimated" } | undefined;
      if (existing) {
        return {
          allowed: false,
          reason: "duplicate_idempotency_key",
          ledgerId: existing.id,
          sourceBucket: existing.source_bucket,
          freeRemainingCents: 0,
          paidRemainingCents: 0,
          capCents: 0,
        };
      }
    }

    let capCents = 0;
    if (req.bindingId) {
      const binding = db
        .prepare(
          `SELECT monthly_cap_cents FROM domain_connector_bindings
           WHERE id = ? AND owner_user_id = ?`,
        )
        .get(req.bindingId, req.ownerUserId) as { monthly_cap_cents: number } | undefined;
      capCents = binding?.monthly_cap_cents ?? 0;
    }

    const freeRow = db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(actual_cost_cents, estimated_cost_cents)), 0) AS used
         FROM connector_spend_ledger
         WHERE owner_user_id = ? AND billing_month = ?
           AND source_bucket = 'free_managed_allowance'
           AND status IN ('reserved', 'settled')`,
      )
      .get(req.ownerUserId, billingMonth) as { used: number };
    const freeUsed = freeRow.used ?? 0;
    const freeRemaining = Math.max(0, FREE_MANAGED_ALLOWANCE_CENTS - freeUsed);

    const paidRow = db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(actual_cost_cents, estimated_cost_cents)), 0) AS used
         FROM connector_spend_ledger
         WHERE owner_user_id = ? AND billing_month = ? AND connector_id = ?
           AND source_bucket IN ('paid_managed', 'byok_estimated')
           AND status IN ('reserved', 'settled')`,
      )
      .get(req.ownerUserId, billingMonth, req.connectorId) as { used: number };
    const paidUsed = paidRow.used ?? 0;

    // Decide bucket: WhyIQ Managed draws from $2/mo free pool first
    let bucket: "free_managed_allowance" | "paid_managed" | "byok_estimated";
    if (req.connMode === "managed") {
      if (cost <= freeRemaining) {
        bucket = "free_managed_allowance";
      } else {
        bucket = "paid_managed";
        if (paidUsed + cost > capCents) {
          const blockedId = `spd_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
          db.prepare(
            `INSERT INTO connector_spend_ledger (
              id, owner_user_id, binding_id, connector_id, billing_month, source_bucket,
              estimated_cost_cents, actual_cost_cents, status, operation_kind, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, 'paid_managed', ?, 0, 'blocked', ?, ?, ?)`,
          ).run(
            blockedId,
            req.ownerUserId,
            req.bindingId,
            req.connectorId,
            billingMonth,
            cost,
            req.operationKind,
            req.idempotencyKey ?? null,
            Date.now(),
          );
          return {
            allowed: false,
            reason: "hard_cap_reached",
            ledgerId: blockedId,
            freeRemainingCents: freeRemaining,
            paidRemainingCents: Math.max(0, capCents - paidUsed),
            capCents,
          };
        }
      }
    } else if (req.connMode === "mcp") {
      // Official Remote MCP uses customer's own login at $0 ledger cost
      bucket = "byok_estimated";
    } else {
      bucket = "byok_estimated";
      if (paidUsed + cost > capCents) {
        const blockedId = `spd_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
        db.prepare(
          `INSERT INTO connector_spend_ledger (
            id, owner_user_id, binding_id, connector_id, billing_month, source_bucket,
            estimated_cost_cents, actual_cost_cents, status, operation_kind, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, ?, 'byok_estimated', ?, 0, 'blocked', ?, ?, ?)`,
        ).run(
          blockedId,
          req.ownerUserId,
          req.bindingId,
          req.connectorId,
          billingMonth,
          cost,
          req.operationKind,
          req.idempotencyKey ?? null,
          Date.now(),
        );
        return {
          allowed: false,
          reason: "hard_cap_reached",
          ledgerId: blockedId,
          freeRemainingCents: freeRemaining,
          paidRemainingCents: Math.max(0, capCents - paidUsed),
          capCents,
        };
      }
    }

    const ledgerId = `spd_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    db.prepare(
      `INSERT INTO connector_spend_ledger (
        id, owner_user_id, binding_id, connector_id, billing_month, source_bucket,
        estimated_cost_cents, actual_cost_cents, status, operation_kind, idempotency_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'reserved', ?, ?, ?)`,
    ).run(
      ledgerId,
      req.ownerUserId,
      req.bindingId,
      req.connectorId,
      billingMonth,
      bucket,
      cost,
      req.operationKind,
      req.idempotencyKey ?? null,
      Date.now(),
    );

    return {
      allowed: true,
      ledgerId,
      sourceBucket: bucket,
      freeRemainingCents: bucket === "free_managed_allowance" ? Math.max(0, freeRemaining - cost) : freeRemaining,
      paidRemainingCents:
        bucket === "free_managed_allowance"
          ? Math.max(0, capCents - paidUsed)
          : Math.max(0, capCents - paidUsed - cost),
      capCents,
    };
  });

  return runTx.immediate();
}

export function settleConnectorSpend(ledgerId: string, actualCostCents: number): void {
  ensureConnectorSchema();
  const db = getDb();
  const actual = Math.max(0, Math.round(actualCostCents));
  db.prepare(
    `UPDATE connector_spend_ledger
     SET actual_cost_cents = ?, status = 'settled'
     WHERE id = ? AND status = 'reserved'`,
  ).run(actual, ledgerId);
}

export function refundConnectorSpend(ledgerId: string): void {
  ensureConnectorSchema();
  const db = getDb();
  db.prepare(
    `UPDATE connector_spend_ledger
     SET actual_cost_cents = 0, status = 'refunded'
     WHERE id = ? AND status = 'reserved'`,
  ).run(ledgerId);
}

export function getMonthlySpendSummary(
  ownerUserId: string,
  domain?: string,
  billingMonth = currentBillingMonthUtc(),
): MonthlySpendSummary {
  ensureConnectorSchema();
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT connector_id, source_bucket,
              COALESCE(SUM(COALESCE(actual_cost_cents, estimated_cost_cents)), 0) AS used
       FROM connector_spend_ledger
       WHERE owner_user_id = ? AND billing_month = ? AND status IN ('reserved', 'settled')
       GROUP BY connector_id, source_bucket`,
    )
    .all(ownerUserId, billingMonth) as Array<{
    connector_id: string;
    source_bucket: string;
    used: number;
  }>;

  const capRows = (domain
    ? db
        .prepare(
          `SELECT connector_id, MAX(monthly_cap_cents) AS cap_cents
           FROM domain_connector_bindings
           WHERE owner_user_id = ? AND domain = ?
           GROUP BY connector_id`,
        )
        .all(ownerUserId, domain)
    : db
        .prepare(
          `SELECT connector_id, MAX(monthly_cap_cents) AS cap_cents
           FROM domain_connector_bindings
           WHERE owner_user_id = ?
           GROUP BY connector_id`,
        )
        .all(ownerUserId)) as Array<{ connector_id: string; cap_cents: number }>;

  const byConnector: MonthlySpendSummary["byConnector"] = {};
  let freeUsedCents = 0;
  let paidUsedCents = 0;
  let byokEstimatedCents = 0;

  for (const cr of capRows) {
    byConnector[cr.connector_id] = {
      freeUsedCents: 0,
      paidUsedCents: 0,
      byokEstimatedCents: 0,
      capCents: cr.cap_cents ?? 0,
      capReached: false,
    };
  }

  for (const r of rows) {
    const entry = (byConnector[r.connector_id] ??= {
      freeUsedCents: 0,
      paidUsedCents: 0,
      byokEstimatedCents: 0,
      capCents: 0,
      capReached: false,
    });
    if (r.source_bucket === "free_managed_allowance") {
      entry.freeUsedCents += r.used;
      freeUsedCents += r.used;
    } else if (r.source_bucket === "paid_managed") {
      entry.paidUsedCents += r.used;
      paidUsedCents += r.used;
    } else {
      entry.byokEstimatedCents += r.used;
      byokEstimatedCents += r.used;
    }
  }

  let totalCapCents = 0;
  for (const entry of Object.values(byConnector)) {
    totalCapCents += entry.capCents;
    const paidTotal = entry.paidUsedCents + entry.byokEstimatedCents;
    entry.capReached = entry.capCents > 0 ? paidTotal >= entry.capCents : paidTotal > 0;
  }

  return {
    billingMonth,
    freeAllowanceCents: FREE_MANAGED_ALLOWANCE_CENTS,
    freeUsedCents,
    paidUsedCents,
    byokEstimatedCents,
    totalCapCents,
    byConnector,
  };
}
