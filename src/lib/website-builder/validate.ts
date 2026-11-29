/**
 * Pure input validation for the Website Builder APIs. No DB, no network, no auth.
 * Every reader takes `unknown` and returns { ok: true, value } or { ok: false, error } (Thai).
 */
import {
  CONNECTION_ROLES, CUSTOMER_STATUSES, DEFAULT_SETTINGS, PROJECT_LANGUAGES,
  type BrandColor, type ConnectionRole, type CustomerStatus, type ProjectLanguage, type WbSettings,
} from "./types";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export const LIMITS = {
  name: 120,
  short: 300,
  notes: 5000,
  summary: 8000,
  sourceNotes: 60000,
  listItems: 30,
  listItemChars: 300,
  colorName: 60,
  colorValue: 40,
  password: 200,
} as const;

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const good = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });

function isObj(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}

/** Reads one text field. undefined = not sent. Too long is an error (never silently cut). */
function text(obj: Record<string, unknown>, key: string, label: string, max: number): Result<string | undefined> {
  const v = obj[key];
  if (v === undefined) return good(undefined);
  if (v === null) return good("");
  if (typeof v !== "string") return fail(`${label} ต้องเป็นข้อความ`);
  const s = v.trim();
  if (s.length > max) return fail(`${label} ยาวเกิน ${max} ตัวอักษร`);
  return good(s);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmail(s: string): boolean {
  return s.length <= 254 && EMAIL_RE.test(s);
}

/**
 * Site address of a WordPress / customer site: https origin plus an optional sub-directory.
 * Trims, adds https:// when no scheme, turns http into https, strips trailing slash, query and hash,
 * rejects credentials inside the URL. `allowLocalHttp` keeps http only for 127.0.0.1 / localhost
 * (local test WordPress sites; the caller decides, see net.ts isLocalDevWpAllowed).
 */
export function normalizeSiteUrl(raw: unknown, opts: { allowLocalHttp?: boolean } = {}): Result<string> {
  if (typeof raw !== "string") return fail("URL เว็บไม่ถูกต้อง");
  let s = raw.trim();
  if (!s) return fail("กรุณาระบุ URL เว็บ");
  if (s.length > LIMITS.short) return fail(`URL เว็บยาวเกิน ${LIMITS.short} ตัวอักษร`);
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s);
  if (scheme) {
    const sc = scheme[1].toLowerCase();
    if (sc !== "http" && sc !== "https") return fail("URL เว็บต้องขึ้นต้นด้วย https://");
  } else {
    s = `https://${s}`;
  }
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return fail("URL เว็บไม่ถูกต้อง");
  }
  if (u.username || u.password) return fail("URL เว็บห้ามมีชื่อผู้ใช้/รหัสผ่านฝังมา");
  if (!u.hostname) return fail("URL เว็บไม่ถูกต้อง");
  const localHost = u.hostname === "127.0.0.1" || u.hostname === "localhost";
  if (u.protocol === "http:" && !(opts.allowLocalHttp && localHost)) {
    u = new URL(`https://${u.host}${u.pathname}`);
  }
  const path = u.pathname.replace(/\/+$/, "");
  return good(`${u.origin}${path}`);
}

/** Any http(s) page URL (kept as typed apart from trimming): used for source URLs. */
function readHttpUrl(v: string): string | null {
  try {
    const u = new URL(v);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return v;
  } catch {
    return null;
  }
}

/** Array of short strings: ≤30 items, each ≤300 chars. Empty items are dropped. */
function stringList(obj: Record<string, unknown>, key: string, label: string): Result<string[] | undefined> {
  const v = obj[key];
  if (v === undefined) return good(undefined);
  if (v === null) return good([]);
  if (!Array.isArray(v)) return fail(`${label} ต้องเป็นรายการ`);
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") return fail(`${label} ต้องเป็นรายการข้อความ`);
    const s = item.trim();
    if (!s) continue;
    if (s.length > LIMITS.listItemChars) return fail(`${label} แต่ละรายการยาวเกิน ${LIMITS.listItemChars} ตัวอักษร`);
    out.push(s);
  }
  if (out.length > LIMITS.listItems) return fail(`${label} มีได้ไม่เกิน ${LIMITS.listItems} รายการ`);
  return good(out);
}

// ── Customer ────────────────────────────────────────────────────────────────
export interface CustomerInput {
  name: string;
  industry: string | null;
  website: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  notes: string | null;
  status?: CustomerStatus;
}

export function readCustomerInput(raw: unknown, mode: "create"): Result<CustomerInput>;
export function readCustomerInput(raw: unknown, mode: "update"): Result<Partial<CustomerInput>>;
export function readCustomerInput(raw: unknown, mode: "create" | "update" = "create"): Result<Partial<CustomerInput>> {
  if (!isObj(raw)) return fail("ข้อมูลไม่ถูกต้อง");
  const out: Partial<CustomerInput> = {};

  const name = text(raw, "name", "ชื่อลูกค้า", LIMITS.name);
  if (!name.ok) return name;
  if (name.value !== undefined) {
    if (!name.value) return fail("กรุณาระบุชื่อลูกค้า");
    out.name = name.value;
  } else if (mode === "create") {
    return fail("กรุณาระบุชื่อลูกค้า");
  }

  for (const [key, label, max] of [
    ["industry", "ประเภทธุรกิจ", LIMITS.name],
    ["contactName", "ชื่อผู้ติดต่อ", LIMITS.name],
    ["contactPhone", "เบอร์โทร", 40],
    ["notes", "บันทึก", LIMITS.notes],
  ] as const) {
    const r = text(raw, key, label, max);
    if (!r.ok) return r;
    if (r.value !== undefined) out[key] = r.value || null;
    else if (mode === "create") out[key] = null;
  }

  const email = text(raw, "contactEmail", "อีเมล", 254);
  if (!email.ok) return email;
  if (email.value !== undefined) {
    if (email.value && !isEmail(email.value)) return fail("รูปแบบอีเมลไม่ถูกต้อง");
    out.contactEmail = email.value || null;
  } else if (mode === "create") out.contactEmail = null;

  const website = text(raw, "website", "เว็บไซต์", LIMITS.short);
  if (!website.ok) return website;
  if (website.value !== undefined) {
    if (website.value) {
      const n = normalizeSiteUrl(website.value);
      if (!n.ok) return fail("URL เว็บไซต์ไม่ถูกต้อง");
      out.website = n.value;
    } else out.website = null;
  } else if (mode === "create") out.website = null;

  if (raw.status !== undefined) {
    if (typeof raw.status !== "string" || !(CUSTOMER_STATUSES as readonly string[]).includes(raw.status)) {
      return fail("สถานะลูกค้าไม่ถูกต้อง");
    }
    out.status = raw.status as CustomerStatus;
  }
  return good(out);
}

// ── Company profile ─────────────────────────────────────────────────────────
export interface ProfileInput {
  businessSummary: string;
  services: string[];
  targetAudience: string;
  toneOfVoice: string;
  sellingPoints: string[];
  brandColors: BrandColor[];
  brandFonts: string[];
  logoAssetId: string | null;
  sourceNotes: string;
  sourceUrls: string[];
}

export function readProfileInput(raw: unknown): Result<ProfileInput> {
  if (!isObj(raw)) return fail("ข้อมูลไม่ถูกต้อง");
  const t = (key: string, label: string, max: number): Result<string> => {
    const r = text(raw, key, label, max);
    return r.ok ? good(r.value ?? "") : r;
  };
  const businessSummary = t("businessSummary", "สรุปธุรกิจ", LIMITS.summary);
  if (!businessSummary.ok) return businessSummary;
  const targetAudience = t("targetAudience", "กลุ่มเป้าหมาย", LIMITS.notes);
  if (!targetAudience.ok) return targetAudience;
  const toneOfVoice = t("toneOfVoice", "น้ำเสียงแบรนด์", LIMITS.notes);
  if (!toneOfVoice.ok) return toneOfVoice;
  const sourceNotes = t("sourceNotes", "บันทึกแหล่งข้อมูล", LIMITS.sourceNotes);
  if (!sourceNotes.ok) return sourceNotes;

  const services = stringList(raw, "services", "บริการ");
  if (!services.ok) return services;
  const sellingPoints = stringList(raw, "sellingPoints", "จุดขาย");
  if (!sellingPoints.ok) return sellingPoints;
  const brandFonts = stringList(raw, "brandFonts", "ฟอนต์แบรนด์");
  if (!brandFonts.ok) return brandFonts;
  const sourceUrlsRaw = stringList(raw, "sourceUrls", "URL แหล่งข้อมูล");
  if (!sourceUrlsRaw.ok) return sourceUrlsRaw;
  const sourceUrls: string[] = [];
  for (const u of sourceUrlsRaw.value ?? []) {
    const ok = readHttpUrl(u);
    if (!ok) return fail(`URL แหล่งข้อมูลไม่ถูกต้อง: ${u.slice(0, 60)}`);
    sourceUrls.push(ok);
  }

  const brandColors: BrandColor[] = [];
  if (raw.brandColors !== undefined && raw.brandColors !== null) {
    if (!Array.isArray(raw.brandColors)) return fail("สีแบรนด์ต้องเป็นรายการ");
    for (const item of raw.brandColors) {
      if (!isObj(item)) return fail("สีแบรนด์ไม่ถูกต้อง");
      const name = typeof item.name === "string" ? item.name.trim() : "";
      const value = typeof item.value === "string" ? item.value.trim() : "";
      if (!name && !value) continue;
      if (!value) return fail("สีแบรนด์ต้องมีรหัสสี");
      if (name.length > LIMITS.colorName) return fail(`ชื่อสียาวเกิน ${LIMITS.colorName} ตัวอักษร`);
      if (value.length > LIMITS.colorValue) return fail(`รหัสสียาวเกิน ${LIMITS.colorValue} ตัวอักษร`);
      brandColors.push({ name, value });
    }
    if (brandColors.length > LIMITS.listItems) return fail(`สีแบรนด์มีได้ไม่เกิน ${LIMITS.listItems} สี`);
  }

  let logoAssetId: string | null = null;
  if (raw.logoAssetId !== undefined && raw.logoAssetId !== null && raw.logoAssetId !== "") {
    if (typeof raw.logoAssetId !== "string" || raw.logoAssetId.length > 64 || !/^[A-Za-z0-9_-]+$/.test(raw.logoAssetId)) {
      return fail("รหัสโลโก้ไม่ถูกต้อง");
    }
    logoAssetId = raw.logoAssetId;
  }

  return good({
    businessSummary: businessSummary.value,
    services: services.value ?? [],
    targetAudience: targetAudience.value,
    toneOfVoice: toneOfVoice.value,
    sellingPoints: sellingPoints.value ?? [],
    brandColors,
    brandFonts: brandFonts.value ?? [],
    logoAssetId,
    sourceNotes: sourceNotes.value,
    sourceUrls,
  });
}

// ── Project ─────────────────────────────────────────────────────────────────
export interface ProjectInput {
  customerId: string;
  name: string;
  language: ProjectLanguage;
  siteType: string | null;
  brief: string | null;
  /** Only DRAFT and ARCHIVED may be set by hand. */
  status?: "DRAFT" | "ARCHIVED";
  expectedRevision?: number;
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function readProjectInput(raw: unknown, mode: "create"): Result<ProjectInput>;
export function readProjectInput(raw: unknown, mode: "update"): Result<Partial<Omit<ProjectInput, "customerId">>>;
export function readProjectInput(raw: unknown, mode: "create" | "update" = "create"): Result<Partial<ProjectInput>> {
  if (!isObj(raw)) return fail("ข้อมูลไม่ถูกต้อง");
  const out: Partial<ProjectInput> = {};

  if (mode === "create") {
    if (typeof raw.customerId !== "string" || !ID_RE.test(raw.customerId)) return fail("กรุณาเลือกลูกค้า");
    out.customerId = raw.customerId;
  }

  const name = text(raw, "name", "ชื่อโปรเจกต์", LIMITS.name);
  if (!name.ok) return name;
  if (name.value !== undefined) {
    if (!name.value) return fail("กรุณาระบุชื่อโปรเจกต์");
    out.name = name.value;
  } else if (mode === "create") return fail("กรุณาระบุชื่อโปรเจกต์");

  if (raw.language !== undefined) {
    if (typeof raw.language !== "string" || !(PROJECT_LANGUAGES as readonly string[]).includes(raw.language)) {
      return fail("ภาษาของเว็บไม่ถูกต้อง");
    }
    out.language = raw.language as ProjectLanguage;
  } else if (mode === "create") out.language = DEFAULT_SETTINGS.defaultLanguage;

  const siteType = text(raw, "siteType", "ประเภทเว็บไซต์", 60);
  if (!siteType.ok) return siteType;
  if (siteType.value !== undefined) out.siteType = siteType.value || null;
  else if (mode === "create") out.siteType = null;

  const brief = text(raw, "brief", "บรีฟ", LIMITS.notes);
  if (!brief.ok) return brief;
  if (brief.value !== undefined) out.brief = brief.value || null;
  else if (mode === "create") out.brief = null;

  if (raw.status !== undefined) {
    if (mode === "create") return fail("กำหนดสถานะตอนสร้างโปรเจกต์ไม่ได้");
    if (raw.status !== "DRAFT" && raw.status !== "ARCHIVED") return fail("เปลี่ยนสถานะเองได้เฉพาะ ฉบับร่าง ↔ เก็บแล้ว");
    out.status = raw.status;
  }

  if (raw.expectedRevision !== undefined && raw.expectedRevision !== null) {
    const n = raw.expectedRevision;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) return fail("revision ไม่ถูกต้อง");
    out.expectedRevision = n;
  }
  return good(out);
}

// ── WordPress connection ───────────────────────────────────────────────────
export interface ConnectionInput {
  name: string;
  role: ConnectionRole;
  customerId: string | null;
  siteUrl: string;
  username: string;
  appPassword: string;
}

export type ConnectionMode = "create" | "update" | "password";

/**
 * create: name, role, customerId?, siteUrl, username, appPassword (all checked)
 * update: name / role / customerId only (anything else is ignored)
 * password: appPassword only
 */
export function readConnectionInput(raw: unknown, mode: "create", opts?: { allowLocalHttp?: boolean }): Result<ConnectionInput>;
export function readConnectionInput(raw: unknown, mode: "update" | "password", opts?: { allowLocalHttp?: boolean }): Result<Partial<ConnectionInput>>;
export function readConnectionInput(
  raw: unknown, mode: ConnectionMode = "create", opts: { allowLocalHttp?: boolean } = {},
): Result<Partial<ConnectionInput>> {
  if (!isObj(raw)) return fail("ข้อมูลไม่ถูกต้อง");
  const out: Partial<ConnectionInput> = {};

  if (mode === "password" || mode === "create") {
    const pw = typeof raw.appPassword === "string" ? raw.appPassword.replace(/\s+/g, "") : "";
    if (!pw) return fail("กรุณาระบุ Application Password");
    if (pw.length > LIMITS.password) return fail(`Application Password ยาวเกิน ${LIMITS.password} ตัวอักษร`);
    out.appPassword = pw;
    if (mode === "password") return good(out);
  }

  const name = text(raw, "name", "ชื่อการเชื่อมต่อ", LIMITS.name);
  if (!name.ok) return name;
  if (name.value !== undefined) {
    if (!name.value) return fail("กรุณาระบุชื่อการเชื่อมต่อ");
    out.name = name.value;
  } else if (mode === "create") return fail("กรุณาระบุชื่อการเชื่อมต่อ");

  if (raw.role !== undefined) {
    if (typeof raw.role !== "string" || !(CONNECTION_ROLES as readonly string[]).includes(raw.role)) {
      return fail("ประเภทการเชื่อมต่อไม่ถูกต้อง");
    }
    out.role = raw.role as ConnectionRole;
  } else if (mode === "create") out.role = "DESTINATION";

  if (raw.customerId !== undefined) {
    if (raw.customerId === null || raw.customerId === "") out.customerId = null;
    else if (typeof raw.customerId === "string" && ID_RE.test(raw.customerId)) out.customerId = raw.customerId;
    else return fail("ลูกค้าไม่ถูกต้อง");
  } else if (mode === "create") out.customerId = null;

  if (mode === "create") {
    const site = normalizeSiteUrl(raw.siteUrl, { allowLocalHttp: opts.allowLocalHttp });
    if (!site.ok) return site;
    out.siteUrl = site.value;
    const username = text(raw, "username", "ชื่อผู้ใช้ WordPress", LIMITS.name);
    if (!username.ok) return username;
    if (!username.value) return fail("กรุณาระบุชื่อผู้ใช้ WordPress");
    out.username = username.value;
  }
  return good(out);
}

// ── Settings ────────────────────────────────────────────────────────────────
function intInRange(v: unknown, min: number, max: number, label: string): Result<number> {
  if (typeof v !== "number" || !Number.isInteger(v)) return fail(`${label} ต้องเป็นจำนวนเต็ม`);
  if (v < min || v > max) return fail(`${label} ต้องอยู่ระหว่าง ${min} ถึง ${max}`);
  return good(v);
}

/** Whole settings object (all four keys required on PUT). */
export function readSettingsInput(raw: unknown): Result<WbSettings> {
  if (!isObj(raw)) return fail("ข้อมูลไม่ถูกต้อง");
  if (typeof raw.defaultLanguage !== "string" || !(PROJECT_LANGUAGES as readonly string[]).includes(raw.defaultLanguage)) {
    return fail("ภาษาเริ่มต้นไม่ถูกต้อง");
  }
  const days = intInRange(raw.previewLinkDays, 1, 90, "อายุลิงก์พรีวิว (วัน)");
  if (!days.ok) return days;
  const variants = intInRange(raw.maxHomepageVariants, 1, 3, "จำนวนแบบหน้าแรกสูงสุด");
  if (!variants.ok) return variants;
  const autosave = intInRange(raw.autosaveSeconds, 5, 120, "ช่วงบันทึกอัตโนมัติ (วินาที)");
  if (!autosave.ok) return autosave;
  return good({
    defaultLanguage: raw.defaultLanguage as ProjectLanguage,
    previewLinkDays: days.value,
    maxHomepageVariants: variants.value,
    autosaveSeconds: autosave.value,
  });
}
