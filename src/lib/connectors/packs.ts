// Multi-tool Agency Client Onboarding Pack store (single branded 72h link).
// Stores SHA-256 hash of the token in SQLite; raw token is returned once on creation.

import { createHash, randomBytes } from "node:crypto";
import { getDb } from "../db";
import { getConnectorManifest } from "./registry";
import { normalizeConnectorDomain } from "./store";

const initializedPackDbs = new WeakSet<object>();

export function ensureOnboardingPackSchema(): void {
  const db = getDb();
  if (initializedPackDbs.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS onboarding_packs (
      token_hash         TEXT PRIMARY KEY,
      owner_user_id      TEXT NOT NULL,
      domain             TEXT NOT NULL,
      agency_name        TEXT NOT NULL,
      connector_ids_json TEXT NOT NULL,
      expires_at         INTEGER NOT NULL,
      created_at         INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_onboarding_packs_owner
      ON onboarding_packs(owner_user_id, domain);
  `);
  initializedPackDbs.add(db);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createOnboardingPack(input: {
  ownerUserId: string;
  domain: string;
  agencyName?: string;
  connectorIds: string[];
  ttlMs?: number;
}): { token: string; expiresAt: number; domain: string; agencyName: string; connectorIds: string[] } {
  ensureOnboardingPackSchema();
  const domain = normalizeConnectorDomain(input.domain);
  if (!domain) {
    throw new Error("A valid domain is required.");
  }
  const uniqueIds = [...new Set(input.connectorIds.map((id) => id.trim().toLowerCase()))]
    .filter((id) => Boolean(getConnectorManifest(id)))
    .slice(0, 12);
  if (uniqueIds.length === 0) {
    throw new Error("Select at least one valid connector.");
  }
  const agencyName = (input.agencyName ?? "").trim().slice(0, 80) || "Your Agency";
  const now = Date.now();
  const expiresAt = now + (input.ttlMs ?? 72 * 3600_000);
  const token = randomBytes(24).toString("base64url");

  const db = getDb();
  db.prepare(
    `INSERT INTO onboarding_packs (
      token_hash, owner_user_id, domain, agency_name, connector_ids_json, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(hashToken(token), input.ownerUserId, domain, agencyName, JSON.stringify(uniqueIds), expiresAt, now);

  return { token, expiresAt, domain, agencyName, connectorIds: uniqueIds };
}

export interface OnboardingPackView {
  domain: string;
  agencyName: string;
  connectorIds: string[];
  expiresAt: number;
}

export function lookupOnboardingPack(rawToken: string): {
  status: "valid" | "expired" | "not_found";
  pack?: OnboardingPackView;
} {
  const token = (rawToken ?? "").trim();
  if (!token) return { status: "not_found" };
  ensureOnboardingPackSchema();
  const db = getDb();
  const row = db
    .prepare(
      `SELECT domain, agency_name, connector_ids_json, expires_at
       FROM onboarding_packs WHERE token_hash = ?`,
    )
    .get(hashToken(token)) as
    | { domain: string; agency_name: string; connector_ids_json: string; expires_at: number }
    | undefined;
  if (!row) return { status: "not_found" };
  if (row.expires_at <= Date.now()) return { status: "expired" };
  let connectorIds: string[] = [];
  try {
    const parsed = JSON.parse(row.connector_ids_json) as unknown;
    if (Array.isArray(parsed)) {
      connectorIds = parsed.filter((x): x is string => typeof x === "string" && Boolean(getConnectorManifest(x)));
    }
  } catch {
    connectorIds = [];
  }
  return {
    status: "valid",
    pack: {
      domain: row.domain,
      agencyName: row.agency_name,
      connectorIds,
      expiresAt: row.expires_at,
    },
  };
}
