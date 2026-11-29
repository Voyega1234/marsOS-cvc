/** Design token ids and kit mapping (COMPONENT_SCHEMA §4, T1 to T5). */
import { sha256TextHex } from "./sha256";
import type { TokenId } from "./types";

export type TokenKind = "color" | "type" | "space";

/** `<kind>.<role>`, for example color.primary, type.h1, space.section. */
export const TOKEN_ID_RE = /^(color|type|space)\.([A-Za-z][A-Za-z0-9]{0,39})$/;

export interface ParsedToken {
  kind: TokenKind;
  role: string;
}

export function parseTokenId(id: unknown): ParsedToken | null {
  if (typeof id !== "string") return null;
  const m = TOKEN_ID_RE.exec(id);
  if (!m) return null;
  const kind = m[1];
  const role = m[2];
  if (!role || (kind !== "color" && kind !== "type" && kind !== "space")) return null;
  return { kind, role };
}

export function isTokenId(id: unknown): id is TokenId {
  return parseTokenId(id) !== null;
}

/**
 * T1: custom kit item id = first 7 hex of sha256("marsos:" + kind + ":" + role).
 * Only colour and typography become kit items; spacing compiles to literals (T5).
 */
export function kitItemId(kind: "color" | "type", role: string): string {
  return sha256TextHex(`marsos:${kind}:${role}`).slice(0, 7);
}

/**
 * Tokens that write to Elementor's four system colours / typographies (T1). Only the roles
 * that the §8 example fixes are listed; the others are custom items.
 */
export const SYSTEM_KIT_ITEMS: Readonly<Record<string, string>> = {
  "color.primary": "primary",
  "color.text": "text",
  "color.accent": "accent",
  "type.lead": "secondary",
  "type.body": "text",
  "type.button": "accent",
};

export interface KitRef {
  group: "colors" | "typography";
  id: string;
  system: boolean;
}

/** Kit item a colour/type token resolves to. Null for spacing tokens or malformed ids. */
export function kitRefForToken(tokenId: string): KitRef | null {
  const parsed = parseTokenId(tokenId);
  if (!parsed || parsed.kind === "space") return null;
  const group = parsed.kind === "color" ? "colors" : "typography";
  const systemId = Object.prototype.hasOwnProperty.call(SYSTEM_KIT_ITEMS, tokenId) ? SYSTEM_KIT_ITEMS[tokenId] : undefined;
  if (systemId) return { group, id: systemId, system: true };
  return { group, id: kitItemId(parsed.kind, parsed.role), system: false };
}

/** "globals/colors?id=primary", the `__globals__` value format used in §8. */
export function globalsReference(tokenId: string): string | null {
  const ref = kitRefForToken(tokenId);
  return ref ? `globals/${ref.group}?id=${ref.id}` : null;
}
