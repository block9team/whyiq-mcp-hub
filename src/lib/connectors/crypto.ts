// AES-256-GCM envelope encryption for connector OAuth refresh tokens and BYOK API keys.
// Zero external dependencies; uses Node.js `node:crypto` only.
//
// Master key resolution order:
//   1. CONNECTOR_ENCRYPTION_KEYS_JSON: JSON map `{ "v1": "<base64-32-byte-key>", ... }`
//      (uses CONNECTOR_ACTIVE_KEY_VERSION or the last key in the map for new writes)
//   2. Derived dev/test fallback from AUTH_SECRET using SHA-256 (version "auth-v1")
// Throws explicitly if neither is configured. Never hardcodes any secret.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import type { EncryptedSecretEnvelope } from "./types";

interface MasterKeyRing {
  activeVersion: string;
  keys: Map<string, Buffer>;
}

function loadMasterKeyRing(): MasterKeyRing {
  const rawRing = (process.env.HUB_ENCRYPTION_KEYS_JSON ?? process.env.CONNECTOR_ENCRYPTION_KEYS_JSON)?.trim();
  if (rawRing) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawRing) as Record<string, unknown>;
    } catch {
      throw new Error("HUB_ENCRYPTION_KEYS_JSON must be valid JSON.");
    }
    const keys = new Map<string, Buffer>();
    for (const [version, b64] of Object.entries(parsed)) {
      if (typeof b64 !== "string" || !b64.trim()) continue;
      const buf = Buffer.from(b64.trim(), "base64");
      if (buf.length !== 32) {
        throw new Error(`Master key "${version}" in HUB_ENCRYPTION_KEYS_JSON must decode to 32 bytes.`);
      }
      keys.set(version, buf);
    }
    if (keys.size === 0) {
      throw new Error("HUB_ENCRYPTION_KEYS_JSON contains no valid 32-byte keys.");
    }
    const requested = (process.env.HUB_ACTIVE_KEY_VERSION ?? process.env.CONNECTOR_ACTIVE_KEY_VERSION)?.trim();
    const versions = [...keys.keys()];
    const activeVersion = requested && keys.has(requested) ? requested : versions[versions.length - 1];
    return { activeVersion, keys };
  }

  const secret = (process.env.HUB_SECRET ?? process.env.AUTH_SECRET)?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Connector encryption requires HUB_ENCRYPTION_KEYS_JSON or HUB_SECRET.");
    }
    // Local dev convenience only (never used when NODE_ENV === "production").
    const devDerived = createHash("sha256")
      .update("mcp-hub-local-dev-key-only", "utf8")
      .digest();
    return {
      activeVersion: "dev-v1",
      keys: new Map([["dev-v1", devDerived]]),
    };
  }
  const derived = createHash("sha256")
    .update(`whyiq-connector-master-key:${secret}`, "utf8")
    .digest();
  return {
    activeVersion: "auth-v1",
    keys: new Map([["auth-v1", derived]]),
  };
}

function wrapDek(dek: Buffer, masterKey: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
  const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, wrapped]).toString("base64url");
}

function unwrapDek(wrappedB64: string, masterKey: Buffer): Buffer {
  const packed = Buffer.from(wrappedB64, "base64url");
  if (packed.length < 12 + 16 + 32) {
    throw new Error("Wrapped data key is malformed.");
  }
  const iv = packed.subarray(0, 12);
  const tag = packed.subarray(12, 28);
  const ciphertext = packed.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", masterKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function encryptSecretPayload(payload: Record<string, string>): EncryptedSecretEnvelope {
  const ring = loadMasterKeyRing();
  const masterKey = ring.keys.get(ring.activeVersion);
  if (!masterKey) {
    throw new Error(`Active encryption key version "${ring.activeVersion}" not found.`);
  }
  const dek = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dek, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedPayload: encrypted.toString("base64url"),
    encryptedDek: wrapDek(dek, masterKey),
    iv: iv.toString("base64url"),
    authTag: authTag.toString("base64url"),
    keyVersion: ring.activeVersion,
  };
}

export function decryptSecretPayload(envelope: EncryptedSecretEnvelope): Record<string, string> {
  const ring = loadMasterKeyRing();
  const masterKey = ring.keys.get(envelope.keyVersion);
  if (!masterKey) {
    throw new Error(`Unknown encryption key version "${envelope.keyVersion}".`);
  }
  const dek = unwrapDek(envelope.encryptedDek, masterKey);
  const iv = Buffer.from(envelope.iv, "base64url");
  const authTag = Buffer.from(envelope.authTag, "base64url");
  const ciphertext = Buffer.from(envelope.encryptedPayload, "base64url");

  const decipher = createDecipheriv("aes-256-gcm", dek, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  const parsed = JSON.parse(plaintext) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Decrypted connector secret payload is invalid.");
  }
  return parsed as Record<string, string>;
}

/** Produce a non-sensitive masked display hint (never reveals plaintext). */
export function maskSecret(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return "****";
  return `****${trimmed.slice(-4)}`;
}

/** Re-encrypt an envelope under the active master key version during rotation. */
export function rotateEncryptedEnvelope(envelope: EncryptedSecretEnvelope): EncryptedSecretEnvelope {
  const plaintext = decryptSecretPayload(envelope);
  return encryptSecretPayload(plaintext);
}
