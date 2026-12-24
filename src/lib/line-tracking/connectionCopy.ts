import { CONNECTOR_META } from "./connectors";
import type { ConnectionType } from "./enums";
import { parseJson } from "./json";

/**
 * What a duplicated project takes over from one connector: the non-secret fields only, or
 * null when nothing may be copied. Keys that are not a listed field are dropped too, since
 * nothing says they are safe to share. The Google Sheet is never copied: two projects
 * writing into one sheet would mix their leads.
 */
export function connectionCopyConfig(type: ConnectionType, configJson: string | null): string | null {
  if (type === "GOOGLE_SHEET") return null;
  const source = parseJson<Record<string, unknown>>(configJson, {});
  const copy: Record<string, unknown> = {};
  for (const field of CONNECTOR_META[type].fields) {
    if (field.secret || field.key === "relayToken") continue;
    if (source?.[field.key] !== undefined) copy[field.key] = source[field.key];
  }
  return JSON.stringify(copy);
}
