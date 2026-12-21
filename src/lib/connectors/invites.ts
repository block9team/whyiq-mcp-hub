// Single-use 72-hour teammate delegation invite links.
// Stores ONLY SHA-256 token hashes in SQLite; raw token is returned once on creation.

import { createHash, randomBytes, randomUUID } from "crypto";
import { getDb } from "../db";
import { getConnectorManifest } from "./registry";
import { ensureConnectorSchema, normalizeConnectorDomain } from "./store";
import type { ConnectionInviteView } from "./types";

export const INVITE_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

interface RawInviteRow {
  id: string;
  owner_user_id: string;
  domain: string;
  connector_id: string;
  token_hash: string;
  recipient_hint: string | null;
  created_by_user_id: string;
  expires_at: number;
  consumed_at: number | null;
  revoked_at: number | null;
  resulting_binding_id: string | null;
  created_at: number;
}

function toView(row: RawInviteRow): ConnectionInviteView {
  const manifest = getConnectorManifest(row.connector_id);
  return {
    id: row.id,
    domain: row.domain,
    connectorId: row.connector_id,
    connectorName: manifest?.name ?? row.connector_id,
    recipientHint: row.recipient_hint,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

export function createConnectionInvite(input: {
  ownerUserId: string;
  createdByUserId: string;
  domain: string;
  connectorId: string;
  recipientHint?: string | null;
  publicOrigin?: string;
}): { invite: ConnectionInviteView; rawToken: string; inviteUrl: string } {
  ensureConnectorSchema();
  const manifest = getConnectorManifest(input.connectorId);
  if (!manifest || !manifest.supportsDelegatedInvite) {
    throw new Error(`Connector "${input.connectorId}" does not support delegated invites.`);
  }
  const domain = normalizeConnectorDomain(input.domain);
  if (!domain) {
    throw new Error("A valid domain is required for connection invites.");
  }

  const rawToken = `wiq_inv_${randomBytes(24).toString("base64url")}`;
  const tokenHash = hashInviteToken(rawToken);
  const id = `inv_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const now = Date.now();
  const expiresAt = now + INVITE_TTL_MS;

  const db = getDb();
  db.prepare(
    `INSERT INTO connection_invites (
      id, owner_user_id, domain, connector_id, token_hash, recipient_hint,
      created_by_user_id, expires_at, consumed_at, revoked_at, resulting_binding_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
  ).run(
    id,
    input.ownerUserId,
    domain,
    input.connectorId,
    tokenHash,
    input.recipientHint?.trim() || null,
    input.createdByUserId,
    expiresAt,
    now,
  );

  const origin = (input.publicOrigin ?? process.env.NEXT_PUBLIC_BASE_URL ?? "https://www.whyiq.ai").replace(/\/+$/, "");
  const inviteUrl = `${origin}/connect/invite/${encodeURIComponent(rawToken)}`;
  const row = db.prepare(`SELECT * FROM connection_invites WHERE id = ?`).get(id) as RawInviteRow;
  return { invite: toView(row), rawToken, inviteUrl };
}

export type InviteLookupStatus = "valid" | "expired" | "consumed" | "revoked" | "not_found";

export function lookupConnectionInvite(
  rawToken: string,
  now = Date.now(),
): {
  status: InviteLookupStatus;
  invite?: ConnectionInviteView;
  ownerUserId?: string;
} {
  ensureConnectorSchema();
  const token = rawToken.trim();
  if (!token) return { status: "not_found" };
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM connection_invites WHERE token_hash = ?`)
    .get(hashInviteToken(token)) as RawInviteRow | undefined;
  if (!row) return { status: "not_found" };
  const view = toView(row);
  if (row.revoked_at) return { status: "revoked", invite: view };
  if (row.consumed_at) return { status: "consumed", invite: view };
  if (now >= row.expires_at) return { status: "expired", invite: view };
  return { status: "valid", invite: view, ownerUserId: row.owner_user_id };
}

export function consumeConnectionInvite(
  rawToken: string,
  resultingBindingId: string,
  now = Date.now(),
): { ok: true; invite: ConnectionInviteView; ownerUserId: string } | { ok: false; status: InviteLookupStatus } {
  ensureConnectorSchema();
  const db = getDb();
  const tokenHash = hashInviteToken(rawToken.trim());

  const runTx = db.transaction(() => {
    const row = db
      .prepare(`SELECT * FROM connection_invites WHERE token_hash = ?`)
      .get(tokenHash) as RawInviteRow | undefined;
    if (!row) return { ok: false as const, status: "not_found" as const };
    if (row.revoked_at) return { ok: false as const, status: "revoked" as const };
    if (row.consumed_at) return { ok: false as const, status: "consumed" as const };
    if (now >= row.expires_at) return { ok: false as const, status: "expired" as const };

    db.prepare(
      `UPDATE connection_invites SET consumed_at = ?, resulting_binding_id = ? WHERE id = ?`,
    ).run(now, resultingBindingId, row.id);

    const updated = db.prepare(`SELECT * FROM connection_invites WHERE id = ?`).get(row.id) as RawInviteRow;
    return { ok: true as const, invite: toView(updated), ownerUserId: row.owner_user_id };
  });

  return runTx.immediate();
}

export function revokeConnectionInvite(ownerUserId: string, inviteId: string): boolean {
  ensureConnectorSchema();
  const db = getDb();
  const res = db
    .prepare(
      `UPDATE connection_invites SET revoked_at = ? WHERE id = ? AND owner_user_id = ? AND consumed_at IS NULL`,
    )
    .run(Date.now(), inviteId, ownerUserId);
  return res.changes > 0;
}

export function listActiveInvites(ownerUserId: string, domain: string): ConnectionInviteView[] {
  ensureConnectorSchema();
  const db = getDb();
  const norm = normalizeConnectorDomain(domain);
  const rows = db
    .prepare(
      `SELECT * FROM connection_invites
       WHERE owner_user_id = ? AND domain = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC`,
    )
    .all(ownerUserId, norm, Date.now()) as RawInviteRow[];
  return rows.map(toView);
}
