// SQLite store for WhyIQ's multi-stack connectors, bindings, 72h invites, and spend ledger.
// Uses the idempotent WeakSet<object> ensureSchema pattern from autopilot/store.ts.

import { randomBytes, randomUUID } from "crypto";
import { getDb } from "../db";
import { decryptSecretPayload, encryptSecretPayload, maskSecret } from "./crypto";
import { getConnectorManifest, listBuiltInConnectorIds } from "./registry";
import type {
  ConnectorAuthTier,
  ConnectorAutomationMode,
  ConnectorBindingView,
  ConnectorConnMode,
  ConnectorCredentialRow,
  ConnectorMetricItem,
  ConnectorSyncCadence,
  ConnectorSyncSnapshotView,
} from "./types";

const initializedConnectorDbs = new WeakSet<object>();

export function ensureConnectorSchema(): void {
  const db = getDb();
  if (initializedConnectorDbs.has(db)) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS connector_credentials (
      id                TEXT PRIMARY KEY,
      owner_user_id     TEXT NOT NULL,
      connector_id      TEXT NOT NULL,
      auth_tier         TEXT NOT NULL,
      conn_mode         TEXT NOT NULL,
      account_label     TEXT,
      secret_hint       TEXT,
      encrypted_payload TEXT NOT NULL,
      encrypted_dek     TEXT NOT NULL,
      iv                TEXT NOT NULL,
      auth_tag          TEXT NOT NULL,
      key_version       TEXT NOT NULL,
      granted_scopes    TEXT NOT NULL DEFAULT '[]',
      status            TEXT NOT NULL DEFAULT 'active',
      last_error        TEXT,
      last_tested_at    INTEGER,
      created_at        INTEGER NOT NULL,
      updated_at        INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_connector_credentials_owner
      ON connector_credentials(owner_user_id, connector_id);

    CREATE TABLE IF NOT EXISTS domain_connector_bindings (
      id                TEXT PRIMARY KEY,
      owner_user_id     TEXT NOT NULL,
      domain            TEXT NOT NULL,
      connector_id      TEXT NOT NULL,
      credential_id     TEXT REFERENCES connector_credentials(id) ON DELETE SET NULL,
      property_id       TEXT NOT NULL,
      property_label    TEXT,
      conn_mode         TEXT NOT NULL DEFAULT 'byok',
      is_enabled        INTEGER NOT NULL DEFAULT 1,
      sync_cadence      TEXT NOT NULL DEFAULT 'weekly',
      automation_mode   TEXT NOT NULL DEFAULT 'stage',
      enabled_feeds     TEXT NOT NULL DEFAULT '[]',
      monthly_cap_cents INTEGER NOT NULL DEFAULT 0,
      last_synced_at    INTEGER,
      last_sync_status  TEXT,
      created_at        INTEGER NOT NULL,
      updated_at        INTEGER NOT NULL,
      UNIQUE (owner_user_id, domain, connector_id, property_id)
    );
    CREATE INDEX IF NOT EXISTS idx_domain_connector_bindings_owner
      ON domain_connector_bindings(owner_user_id, domain);

    CREATE TABLE IF NOT EXISTS connection_invites (
      id                   TEXT PRIMARY KEY,
      owner_user_id        TEXT NOT NULL,
      domain               TEXT NOT NULL,
      connector_id         TEXT NOT NULL,
      token_hash           TEXT NOT NULL UNIQUE,
      recipient_hint       TEXT,
      created_by_user_id   TEXT NOT NULL,
      expires_at           INTEGER NOT NULL,
      consumed_at          INTEGER,
      revoked_at           INTEGER,
      resulting_binding_id TEXT,
      created_at           INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_connection_invites_lookup
      ON connection_invites(owner_user_id, domain, connector_id);

    CREATE TABLE IF NOT EXISTS connector_spend_ledger (
      id                   TEXT PRIMARY KEY,
      owner_user_id        TEXT NOT NULL,
      binding_id           TEXT REFERENCES domain_connector_bindings(id) ON DELETE CASCADE,
      connector_id         TEXT NOT NULL,
      billing_month        TEXT NOT NULL,
      source_bucket        TEXT NOT NULL,
      estimated_cost_cents INTEGER NOT NULL,
      actual_cost_cents    INTEGER,
      status               TEXT NOT NULL,
      operation_kind       TEXT NOT NULL,
      idempotency_key      TEXT UNIQUE,
      created_at           INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_connector_spend_month
      ON connector_spend_ledger(owner_user_id, billing_month, connector_id);

    CREATE TABLE IF NOT EXISTS connector_sync_snapshots (
      id              TEXT PRIMARY KEY,
      owner_user_id   TEXT NOT NULL,
      domain          TEXT NOT NULL,
      connector_id    TEXT NOT NULL,
      binding_id      TEXT,
      status          TEXT NOT NULL,
      summary         TEXT NOT NULL,
      metrics_json    TEXT NOT NULL DEFAULT '[]',
      highlights_json TEXT NOT NULL DEFAULT '[]',
      error_text      TEXT,
      synced_at       INTEGER NOT NULL,
      UNIQUE (owner_user_id, domain, connector_id)
    );
    CREATE INDEX IF NOT EXISTS idx_connector_sync_owner_domain
      ON connector_sync_snapshots(owner_user_id, domain);

    CREATE TABLE IF NOT EXISTS hub_fix_ledger (
      id              TEXT PRIMARY KEY,
      user_id         TEXT NOT NULL,
      domain          TEXT NOT NULL,
      fix_id          TEXT NOT NULL,
      sub_element     TEXT NOT NULL,
      title           TEXT NOT NULL,
      page_url        TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'staged',
      target_ref      TEXT,
      before_snapshot TEXT,
      before_hash     TEXT,
      after_snapshot  TEXT,
      staged_at       INTEGER NOT NULL,
      rolled_back_at  INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_hub_fix_ledger_user_domain
      ON hub_fix_ledger(user_id, domain, staged_at);

    CREATE TABLE IF NOT EXISTS oauth_pending_states (
      state      TEXT PRIMARY KEY,
      provider   TEXT NOT NULL,
      domain     TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);

  initializedConnectorDbs.add(db);
}

export function normalizeConnectorDomain(raw: string | null | undefined): string {
  if (!raw) return "";
  let s = raw.trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]?.split("?")[0] ?? "";
  s = s.replace(/:\d+$/, "");
  return s;
}

function safeParseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function clampMonthlyCapCents(cents: number | null | undefined): number {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return 0;
  return Math.max(0, Math.min(1_000_000, Math.round(cents))); // $0 to $10,000
}

export interface UpsertCredentialInput {
  ownerUserId: string;
  connectorId: string;
  authTier: ConnectorAuthTier;
  connMode: ConnectorConnMode;
  secretPayload: Record<string, string>;
  accountLabel?: string | null;
  grantedScopes?: string[];
  rawHintSource?: string | null;
}

export function upsertConnectorCredential(input: UpsertCredentialInput): ConnectorCredentialRow {
  ensureConnectorSchema();
  const db = getDb();
  const now = Date.now();
  const envelope = encryptSecretPayload(input.secretPayload);
  const hint = maskSecret(input.rawHintSource ?? input.secretPayload.apiKey ?? input.secretPayload.token);
  const id = `cred_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

  db.prepare(
    `INSERT INTO connector_credentials (
      id, owner_user_id, connector_id, auth_tier, conn_mode, account_label, secret_hint,
      encrypted_payload, encrypted_dek, iv, auth_tag, key_version, granted_scopes,
      status, last_error, last_tested_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?)`,
  ).run(
    id,
    input.ownerUserId,
    input.connectorId,
    input.authTier,
    input.connMode,
    input.accountLabel?.trim() || null,
    hint,
    envelope.encryptedPayload,
    envelope.encryptedDek,
    envelope.iv,
    envelope.authTag,
    envelope.keyVersion,
    JSON.stringify(input.grantedScopes ?? []),
    now,
    now,
    now,
  );

  return db.prepare(`SELECT * FROM connector_credentials WHERE id = ?`).get(id) as ConnectorCredentialRow;
}

export function readDecryptedCredentialForUser(
  ownerUserId: string,
  credentialId: string,
): Record<string, string> | null {
  ensureConnectorSchema();
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM connector_credentials WHERE id = ? AND owner_user_id = ?`)
    .get(credentialId, ownerUserId) as ConnectorCredentialRow | undefined;
  if (!row) return null;
  return decryptSecretPayload({
    encryptedPayload: row.encrypted_payload,
    encryptedDek: row.encrypted_dek,
    iv: row.iv,
    authTag: row.auth_tag,
    keyVersion: row.key_version,
  });
}

export function updateCredentialSecretPayload(
  ownerUserId: string,
  credentialId: string,
  secretPayload: Record<string, string>,
): void {
  ensureConnectorSchema();
  const db = getDb();
  const envelope = encryptSecretPayload(secretPayload);
  db.prepare(
    `UPDATE connector_credentials
     SET encrypted_payload = ?,
         encrypted_dek = ?,
         iv = ?,
         auth_tag = ?,
         key_version = ?,
         updated_at = ?
     WHERE id = ? AND owner_user_id = ?`,
  ).run(
    envelope.encryptedPayload,
    envelope.encryptedDek,
    envelope.iv,
    envelope.authTag,
    envelope.keyVersion,
    Date.now(),
    credentialId,
    ownerUserId,
  );
}

export function createPendingOAuthState(
  provider: string,
  domain: string,
  ttlMs = 600_000,
): string {
  ensureConnectorSchema();
  const db = getDb();
  const now = Date.now();
  const state = randomBytes(16).toString("hex");
  db.prepare(`DELETE FROM oauth_pending_states WHERE expires_at <= ?`).run(now);
  db.prepare(
    `INSERT INTO oauth_pending_states (state, provider, domain, expires_at) VALUES (?, ?, ?, ?)`,
  ).run(state, provider.trim().toLowerCase(), normalizeConnectorDomain(domain), now + ttlMs);
  return state;
}

export function consumePendingOAuthState(
  state: string,
  provider: string,
  domain: string,
): boolean {
  if (!state || !provider) return false;
  ensureConnectorSchema();
  const db = getDb();
  const now = Date.now();
  const info = db
    .prepare(
      `DELETE FROM oauth_pending_states
       WHERE state = ? AND provider = ? AND domain = ? AND expires_at > ?`,
    )
    .run(state, provider.trim().toLowerCase(), normalizeConnectorDomain(domain), now);
  return info.changes === 1;
}

export interface UpsertBindingInput {
  ownerUserId: string;
  domain: string;
  connectorId: string;
  credentialId?: string | null;
  propertyId?: string;
  propertyLabel?: string | null;
  connMode: ConnectorConnMode;
  isEnabled?: boolean;
  syncCadence?: ConnectorSyncCadence;
  automationMode?: ConnectorAutomationMode;
  enabledFeeds?: string[];
  monthlyCapCents?: number;
}

interface RawJoinedBindingRow {
  id: string;
  domain: string;
  connector_id: string;
  credential_id: string | null;
  property_id: string;
  property_label: string | null;
  conn_mode: ConnectorConnMode;
  is_enabled: number;
  sync_cadence: ConnectorSyncCadence;
  automation_mode: ConnectorAutomationMode;
  enabled_feeds: string;
  monthly_cap_cents: number;
  last_synced_at: number | null;
  last_sync_status: string | null;
  created_at: number;
  updated_at: number;
  cred_status: "active" | "expired" | "revoked" | "error" | null;
  cred_hint: string | null;
  cred_account_label: string | null;
  cred_last_tested_at: number | null;
}

function mapJoinedBinding(row: RawJoinedBindingRow): ConnectorBindingView {
  const manifest = getConnectorManifest(row.connector_id);
  const isBuiltin = manifest?.authTier === "built_in";
  return {
    id: row.id,
    domain: row.domain,
    connectorId: row.connector_id,
    credentialId: row.credential_id,
    propertyId: row.property_id,
    propertyLabel: row.property_label,
    connMode: row.conn_mode,
    authStatus: isBuiltin ? "builtin" : row.cred_status ?? "active",
    secretHint: row.cred_hint,
    accountLabel: row.cred_account_label,
    isEnabled: Boolean(row.is_enabled),
    syncCadence: row.sync_cadence,
    automationMode: row.automation_mode,
    enabledFeeds: safeParseJsonArray(row.enabled_feeds),
    monthlyCapCents: row.monthly_cap_cents,
    lastSyncedAt: row.last_synced_at,
    lastSyncStatus: row.last_sync_status,
    lastTestedAt: row.cred_last_tested_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function upsertDomainBinding(input: UpsertBindingInput): ConnectorBindingView {
  ensureConnectorSchema();
  const db = getDb();
  const manifest = getConnectorManifest(input.connectorId);
  if (!manifest) {
    throw new Error(`Unknown connector id: ${input.connectorId}`);
  }
  const domain = normalizeConnectorDomain(input.domain);
  if (!domain) {
    throw new Error("A valid domain is required.");
  }
  const propertyId = (input.propertyId?.trim() || domain).slice(0, 200);
  const now = Date.now();
  const defaultFeeds = manifest.feeds.filter((f) => f.defaultOn).map((f) => f.id);
  const enabledFeeds = input.enabledFeeds ?? defaultFeeds;
  const automationMode =
    input.automationMode && manifest.allowedModes.includes(input.automationMode)
      ? input.automationMode
      : manifest.defaultAutomationMode;
  const capCents = clampMonthlyCapCents(input.monthlyCapCents ?? 0);

  const existing = db
    .prepare(
      `SELECT id FROM domain_connector_bindings
       WHERE owner_user_id = ? AND domain = ? AND connector_id = ? AND property_id = ?`,
    )
    .get(input.ownerUserId, domain, input.connectorId, propertyId) as { id: string } | undefined;

  let bindingId: string;
  if (existing) {
    bindingId = existing.id;
    db.prepare(
      `UPDATE domain_connector_bindings
       SET credential_id = COALESCE(?, credential_id),
           property_label = COALESCE(?, property_label),
           conn_mode = ?,
           is_enabled = ?,
           sync_cadence = COALESCE(?, sync_cadence),
           automation_mode = ?,
           enabled_feeds = ?,
           monthly_cap_cents = ?,
           updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
    ).run(
      input.credentialId ?? null,
      input.propertyLabel?.trim() || null,
      input.connMode,
      input.isEnabled === false ? 0 : 1,
      input.syncCadence ?? null,
      automationMode,
      JSON.stringify(enabledFeeds),
      capCents,
      now,
      bindingId,
      input.ownerUserId,
    );
  } else {
    bindingId = `bnd_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    db.prepare(
      `INSERT INTO domain_connector_bindings (
        id, owner_user_id, domain, connector_id, credential_id, property_id, property_label,
        conn_mode, is_enabled, sync_cadence, automation_mode, enabled_feeds, monthly_cap_cents,
        last_synced_at, last_sync_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    ).run(
      bindingId,
      input.ownerUserId,
      domain,
      input.connectorId,
      input.credentialId ?? null,
      propertyId,
      input.propertyLabel?.trim() || domain,
      input.connMode,
      input.isEnabled === false ? 0 : 1,
      input.syncCadence ?? "weekly",
      automationMode,
      JSON.stringify(enabledFeeds),
      capCents,
      now,
      now,
    );
  }

  return getBindingByIdForUser(input.ownerUserId, bindingId)!;
}

const JOINED_SELECT = `
  SELECT
    b.*,
    c.status AS cred_status,
    c.secret_hint AS cred_hint,
    c.account_label AS cred_account_label,
    c.last_tested_at AS cred_last_tested_at
  FROM domain_connector_bindings b
  LEFT JOIN connector_credentials c ON c.id = b.credential_id
`;

export function listDomainBindings(ownerUserId: string, domain: string): ConnectorBindingView[] {
  ensureConnectorSchema();
  const db = getDb();
  const norm = normalizeConnectorDomain(domain);
  const rows = db
    .prepare(`${JOINED_SELECT} WHERE b.owner_user_id = ? AND b.domain = ? ORDER BY b.created_at ASC`)
    .all(ownerUserId, norm) as RawJoinedBindingRow[];

  const mapped = rows.map(mapJoinedBinding);
  const presentIds = new Set(mapped.map((m) => m.connectorId));

  // Built-in WhyIQ connectors are always available virtually without requiring a connect click
  for (const builtinId of listBuiltInConnectorIds()) {
    if (presentIds.has(builtinId)) continue;
    const manifest = getConnectorManifest(builtinId);
    if (!manifest) continue;
    mapped.push({
      id: `builtin_${builtinId}`,
      domain: norm,
      connectorId: builtinId,
      credentialId: null,
      propertyId: norm || "workspace",
      propertyLabel: norm || "Workspace",
      connMode: "builtin",
      authStatus: "builtin",
      secretHint: null,
      accountLabel: "Included in WhyIQ",
      isEnabled: true,
      syncCadence: "weekly",
      automationMode: manifest.defaultAutomationMode,
      enabledFeeds: manifest.feeds.filter((f) => f.defaultOn).map((f) => f.id),
      monthlyCapCents: 0,
      lastSyncedAt: null,
      lastSyncStatus: "builtin",
      lastTestedAt: null,
      createdAt: 0,
      updatedAt: 0,
    });
  }
  return mapped;
}

export function getBindingByIdForUser(
  ownerUserId: string,
  bindingId: string,
): ConnectorBindingView | null {
  ensureConnectorSchema();
  const db = getDb();
  const row = db
    .prepare(`${JOINED_SELECT} WHERE b.id = ? AND b.owner_user_id = ?`)
    .get(bindingId, ownerUserId) as RawJoinedBindingRow | undefined;
  return row ? mapJoinedBinding(row) : null;
}

export interface UpdateBindingPatch {
  isEnabled?: boolean;
  syncCadence?: ConnectorSyncCadence;
  automationMode?: ConnectorAutomationMode;
  enabledFeeds?: string[];
  monthlyCapCents?: number;
  propertyId?: string;
  propertyLabel?: string | null;
}

export function updateDomainBinding(
  ownerUserId: string,
  bindingId: string,
  patch: UpdateBindingPatch,
): ConnectorBindingView | null {
  ensureConnectorSchema();
  const current = getBindingByIdForUser(ownerUserId, bindingId);
  if (!current) return null;
  const manifest = getConnectorManifest(current.connectorId);
  const nextAutomation =
    patch.automationMode && manifest?.allowedModes.includes(patch.automationMode)
      ? patch.automationMode
      : current.automationMode;
  const nextCadence: ConnectorSyncCadence =
    patch.syncCadence === "daily" || patch.syncCadence === "weekly" || patch.syncCadence === "manual"
      ? patch.syncCadence
      : current.syncCadence;
  const nextEnabled = typeof patch.isEnabled === "boolean" ? patch.isEnabled : current.isEnabled;
  const nextFeeds = Array.isArray(patch.enabledFeeds)
    ? patch.enabledFeeds.filter((f): f is string => typeof f === "string")
    : current.enabledFeeds;
  const nextCap =
    typeof patch.monthlyCapCents === "number"
      ? clampMonthlyCapCents(patch.monthlyCapCents)
      : current.monthlyCapCents;
  const nextPropertyId =
    typeof patch.propertyId === "string" && patch.propertyId.trim()
      ? patch.propertyId.trim().slice(0, 240)
      : current.propertyId;
  const nextPropertyLabel =
    patch.propertyLabel !== undefined
      ? patch.propertyLabel?.trim().slice(0, 240) || null
      : current.propertyLabel;

  const db = getDb();
  db.prepare(
    `UPDATE domain_connector_bindings
     SET is_enabled = ?, sync_cadence = ?, automation_mode = ?, enabled_feeds = ?, monthly_cap_cents = ?, property_id = ?, property_label = ?, updated_at = ?
     WHERE id = ? AND owner_user_id = ?`,
  ).run(
    nextEnabled ? 1 : 0,
    nextCadence,
    nextAutomation,
    JSON.stringify(nextFeeds),
    nextCap,
    nextPropertyId,
    nextPropertyLabel,
    Date.now(),
    bindingId,
    ownerUserId,
  );

  return getBindingByIdForUser(ownerUserId, bindingId);
}

export function updateBindingProperty(
  ownerUserId: string,
  bindingId: string,
  propertyId: string,
  propertyLabel?: string | null,
): ConnectorBindingView | null {
  return updateDomainBinding(ownerUserId, bindingId, {
    propertyId,
    propertyLabel: propertyLabel ?? propertyId,
  });
}

export function readBindingSecretPayload(
  ownerUserId: string,
  bindingId: string,
): Record<string, string> | null {
  ensureConnectorSchema();
  const binding = getBindingByIdForUser(ownerUserId, bindingId);
  if (!binding?.credentialId) return null;
  try {
    return readDecryptedCredentialForUser(ownerUserId, binding.credentialId);
  } catch {
    return null;
  }
}

export interface UpsertSyncSnapshotInput {
  bindingId?: string | null;
  status: "ok" | "error" | "not_configured";
  summary: string;
  metrics?: ConnectorMetricItem[];
  rawHighlights?: string[];
  error?: string | null;
  syncedAt?: number;
}

export function upsertSyncSnapshot(
  ownerUserId: string,
  domain: string,
  connectorId: string,
  input: UpsertSyncSnapshotInput,
): ConnectorSyncSnapshotView {
  ensureConnectorSchema();
  const normDomain = normalizeConnectorDomain(domain) || domain.trim().toLowerCase();
  const syncedAt = input.syncedAt ?? Date.now();
  const metrics = input.metrics ?? [];
  const highlights = input.rawHighlights ?? [];
  const id = `csync_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const db = getDb();

  db.prepare(
    `INSERT INTO connector_sync_snapshots (
       id, owner_user_id, domain, connector_id, binding_id, status, summary, metrics_json, highlights_json, error_text, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (owner_user_id, domain, connector_id) DO UPDATE SET
       binding_id = excluded.binding_id,
       status = excluded.status,
       summary = excluded.summary,
       metrics_json = excluded.metrics_json,
       highlights_json = excluded.highlights_json,
       error_text = excluded.error_text,
       synced_at = excluded.synced_at`,
  ).run(
    id,
    ownerUserId,
    normDomain,
    connectorId,
    input.bindingId ?? null,
    input.status,
    input.summary,
    JSON.stringify(metrics),
    JSON.stringify(highlights),
    input.error ?? null,
    syncedAt,
  );

  if (input.bindingId && !input.bindingId.startsWith("builtin_")) {
    db.prepare(
      `UPDATE domain_connector_bindings
       SET last_synced_at = ?, last_sync_status = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
    ).run(syncedAt, input.status, syncedAt, input.bindingId, ownerUserId);
  }

  return {
    bindingId: input.bindingId ?? "",
    connectorId,
    domain: normDomain,
    status: input.status,
    summary: input.summary,
    metrics,
    rawHighlights: highlights,
    syncedAt,
    error: input.error ?? null,
  };
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function listSyncSnapshotsForDomain(
  ownerUserId: string,
  domain: string,
): Record<string, ConnectorSyncSnapshotView> {
  ensureConnectorSchema();
  const normDomain = normalizeConnectorDomain(domain) || domain.trim().toLowerCase();
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT binding_id, connector_id, domain, status, summary, metrics_json, highlights_json, error_text, synced_at
       FROM connector_sync_snapshots
       WHERE owner_user_id = ? AND domain = ?`,
    )
    .all(ownerUserId, normDomain) as Array<{
    binding_id: string | null;
    connector_id: string;
    domain: string;
    status: "ok" | "error" | "not_configured";
    summary: string;
    metrics_json: string;
    highlights_json: string;
    error_text: string | null;
    synced_at: number;
  }>;

  const map: Record<string, ConnectorSyncSnapshotView> = {};
  for (const r of rows) {
    map[r.connector_id] = {
      bindingId: r.binding_id ?? "",
      connectorId: r.connector_id,
      domain: r.domain,
      status: r.status,
      summary: r.summary,
      metrics: safeParseJson<ConnectorMetricItem[]>(r.metrics_json, []),
      rawHighlights: safeParseJson<string[]>(r.highlights_json, []),
      syncedAt: r.synced_at,
      error: r.error_text,
    };
  }
  return map;
}

export function deleteDomainBinding(ownerUserId: string, bindingId: string): boolean {
  ensureConnectorSchema();
  const db = getDb();
  const existing = db
    .prepare(`SELECT credential_id FROM domain_connector_bindings WHERE id = ? AND owner_user_id = ?`)
    .get(bindingId, ownerUserId) as { credential_id: string | null } | undefined;
  if (!existing) return false;

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM domain_connector_bindings WHERE id = ? AND owner_user_id = ?`).run(
      bindingId,
      ownerUserId,
    );
    if (existing.credential_id) {
      const stillUsed = db
        .prepare(`SELECT COUNT(*) AS cnt FROM domain_connector_bindings WHERE credential_id = ?`)
        .get(existing.credential_id) as { cnt: number };
      if (stillUsed.cnt === 0) {
        db.prepare(
          `UPDATE connector_credentials SET status = 'revoked', updated_at = ? WHERE id = ? AND owner_user_id = ?`,
        ).run(Date.now(), existing.credential_id, ownerUserId);
      }
    }
  });
  tx();
  return true;
}

export function stampBindingTestResult(
  ownerUserId: string,
  bindingId: string,
  status: string,
  ok: boolean,
): ConnectorBindingView | null {
  ensureConnectorSchema();
  const current = getBindingByIdForUser(ownerUserId, bindingId);
  if (!current) return null;
  const db = getDb();
  const now = Date.now();
  db.prepare(
    `UPDATE domain_connector_bindings SET last_sync_status = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?`,
  ).run(status, now, bindingId, ownerUserId);
  if (current.credentialId) {
    db.prepare(
      `UPDATE connector_credentials
       SET status = ?, last_error = ?, last_tested_at = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ?`,
    ).run(ok ? "active" : "error", ok ? null : status, now, now, current.credentialId, ownerUserId);
  }
  return getBindingByIdForUser(ownerUserId, bindingId);
}

export function eraseConnectorsForUser(ownerUserId: string): void {
  ensureConnectorSchema();
  const db = getDb();
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM hub_fix_ledger WHERE user_id = ?`).run(ownerUserId);
    db.prepare(`DELETE FROM connector_sync_snapshots WHERE owner_user_id = ?`).run(ownerUserId);
    db.prepare(`DELETE FROM connector_spend_ledger WHERE owner_user_id = ?`).run(ownerUserId);
    db.prepare(`DELETE FROM connection_invites WHERE owner_user_id = ?`).run(ownerUserId);
    db.prepare(`DELETE FROM domain_connector_bindings WHERE owner_user_id = ?`).run(ownerUserId);
    db.prepare(`DELETE FROM connector_credentials WHERE owner_user_id = ?`).run(ownerUserId);
  });
  tx();
}

export interface HubLedgerRow {
  id: string;
  user_id: string;
  domain: string;
  fix_id: string;
  sub_element: string;
  title: string;
  page_url: string;
  status: string;
  target_ref: string | null;
  before_snapshot: string | null;
  before_hash: string | null;
  after_snapshot: string | null;
  staged_at: number;
  rolled_back_at: number | null;
}

export function stageHubFix(input: {
  userId: string;
  domain: string;
  fixId: string;
  subElement: string;
  title: string;
  pageUrl: string;
  targetRef?: string | null;
  beforeSnapshot?: string | null;
  beforeHash?: string | null;
  afterSnapshot?: string | null;
}): HubLedgerRow {
  ensureConnectorSchema();
  const db = getDb();
  const id = `hfix_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const now = Date.now();
  const normDomain = normalizeConnectorDomain(input.domain) || input.domain.trim().toLowerCase();
  db.prepare(
    `INSERT INTO hub_fix_ledger
      (id, user_id, domain, fix_id, sub_element, title, page_url, status, target_ref, before_snapshot, before_hash, after_snapshot, staged_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'staged', ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    normDomain,
    input.fixId,
    input.subElement,
    input.title,
    input.pageUrl,
    input.targetRef ?? null,
    input.beforeSnapshot ?? null,
    input.beforeHash ?? null,
    input.afterSnapshot ?? null,
    now,
  );
  return getHubFixById(id)!;
}

export function getHubFixById(id: string): HubLedgerRow | null {
  ensureConnectorSchema();
  return (
    (getDb().prepare(`SELECT * FROM hub_fix_ledger WHERE id = ?`).get(id) as HubLedgerRow | undefined) ??
    null
  );
}

export function listHubLedger(userId: string, domain: string): HubLedgerRow[] {
  ensureConnectorSchema();
  const normDomain = normalizeConnectorDomain(domain) || domain.trim().toLowerCase();
  return getDb()
    .prepare(`SELECT * FROM hub_fix_ledger WHERE user_id = ? AND LOWER(domain) = ? ORDER BY staged_at DESC`)
    .all(userId, normDomain) as HubLedgerRow[];
}

export function markHubFixRolledBack(id: string): HubLedgerRow | null {
  ensureConnectorSchema();
  getDb()
    .prepare(`UPDATE hub_fix_ledger SET status = 'rolled_back', rolled_back_at = ? WHERE id = ?`)
    .run(Date.now(), id);
  return getHubFixById(id);
}

export function listKnownDomains(ownerUserId: string): string[] {
  ensureConnectorSchema();
  const rows = getDb()
    .prepare(`SELECT DISTINCT domain FROM domain_connector_bindings WHERE owner_user_id = ? ORDER BY domain ASC`)
    .all(ownerUserId) as Array<{ domain: string }>;
  return rows.map((r) => r.domain).filter(Boolean);
}
