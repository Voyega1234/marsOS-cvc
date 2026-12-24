// Encryption at rest for connector credentials (lt_project_connection.configJson of the
// CREDENTIAL rows only). The whole config JSON is stored as one "enc:v1:<iv>:<data>" string,
// with the same key (WP_ENCRYPTION_KEY) and cipher as the WordPress passwords. Rows saved
// before this are plain JSON and are still read as they are.

import { decrypt, encrypt } from "../../crypto";

const ENC_PREFIX = "enc:v1:";

export const UNREADABLE_CONNECTION_MESSAGE =
  "อ่านค่าการเชื่อมต่อที่บันทึกไว้ไม่ได้ (ตรวจ WP_ENCRYPTION_KEY ของเซิร์ฟเวอร์) ระบบจึงไม่บันทึกทับ แจ้งผู้ดูแลระบบ";

export type ReadConfigResult = { ok: true; json: string } | { ok: false };

let warnedNoKey = false;
const reportedUnreadable = new Set<string>();

export function hasEncryptionKey(): boolean {
  return Boolean(process.env.WP_ENCRYPTION_KEY);
}

function isEmptyConfig(json: string): boolean {
  const t = json.trim();
  return t === "" || t === "{}";
}

/** A stored row that still holds readable credentials in plain text. */
export function needsSealing(stored: string | null | undefined): boolean {
  return !!stored && !stored.startsWith(ENC_PREFIX) && !isEmptyConfig(stored);
}

/** Encrypt a config JSON string for storage. Without a key the save is kept as plain text. */
export function sealConnectionConfig(configJson: string): string {
  if (isEmptyConfig(configJson)) return configJson;
  if (!hasEncryptionKey()) {
    if (!warnedNoKey) {
      warnedNoKey = true;
      console.warn("[line-tracking] WP_ENCRYPTION_KEY is not set: connector config is saved without encryption");
    }
    return configJson;
  }
  return ENC_PREFIX + encrypt(configJson);
}

function isJsonObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    // Not JSON: the caller treats this as unreadable and reports it.
    return false;
  }
}

/** Strict read: separates an empty config from one that cannot be opened. */
export function readConnectionConfig(stored: string | null | undefined, label?: string): ReadConfigResult {
  if (!stored) return { ok: true, json: "{}" };
  if (!stored.startsWith(ENC_PREFIX)) return { ok: true, json: stored };
  let reason = "WP_ENCRYPTION_KEY is not set";
  if (hasEncryptionKey()) {
    reason = "decryption failed (wrong key or damaged value)";
    try {
      const json = decrypt(stored.slice(ENC_PREFIX.length));
      // A wrong key can occasionally pass the padding check and return noise.
      if (isJsonObject(json)) return { ok: true, json };
    } catch {
      // Reported below; the error itself is left out so no stored value reaches the log.
    }
  }
  const key = label ?? stored;
  if (!reportedUnreadable.has(key)) {
    reportedUnreadable.add(key);
    console.error(`[line-tracking] cannot read connector config${label ? ` for ${label}` : ""}: ${reason}`);
  }
  return { ok: false };
}

/** Lenient read for runtime paths (webhooks included): never throws, unreadable is "{}". */
export function openConnectionConfig(stored: string | null | undefined, label?: string): string {
  const result = readConnectionConfig(stored, label);
  return result.ok ? result.json : "{}";
}

/**
 * Merge a settings-form patch over the stored config. A blank field keeps the stored secret.
 * Refuses when the stored config cannot be opened, so it is never replaced by a partial one.
 */
export function mergeConnectionPatch(
  stored: string | null | undefined,
  patch: Record<string, unknown>,
  label?: string,
): { ok: true; merged: Record<string, unknown> } | { ok: false } {
  const current = readConnectionConfig(stored, label);
  if (!current.ok) return { ok: false };
  // Unparseable legacy text reads as empty, as before.
  const existing: Record<string, unknown> = isJsonObject(current.json) ? JSON.parse(current.json) : {};
  const merged: Record<string, unknown> = { ...existing };
  for (const [k, v] of Object.entries(patch)) {
    const kept = existing[k];
    if (v === "" && typeof kept === "string" && kept.length > 0) continue;
    merged[k] = v;
  }
  return { ok: true, merged };
}
