/** Website Monitor layer 2: the Slack text of a broken-link report. Pure. */
import { normalizeSlackMemberId, type SlackMention } from "../slack";
import { areaLabel, brokenStatusText } from "./labels";
import type { LinkArea } from "./types";
import { pathOf } from "./url";

export const MAX_TARGETS_IN_MESSAGE = 10;
export const MAX_SOURCES_PER_TARGET = 3;
/** Slack cuts long messages; keep well under its limit. */
export const MAX_MESSAGE_CHARS = 3500;
/** A broken URL linked from this many menu/footer pages is one fix in the template, not many fixes. */
export const TEMPLATE_PAGE_THRESHOLD = 10;

export interface MessageSource {
  url: string;
  anchor: string | null;
  area: LinkArea | string;
}

export interface MessageTarget {
  url: string;
  httpStatus: number | null;
  error: string | null;
  inlinkCount: number;
  isNew: boolean;
  lastOkAt: Date | null;
  sources: MessageSource[];
}

export interface BrokenLinksReport {
  monitor: { id: string; name: string; url: string };
  targets: MessageTarget[];
  /** Distinct pages that link to at least one broken URL. */
  pagesAffected: number;
  newCount: number;
  fixedCount: number;
  pagesScanned: number;
}

/** Slack reads &, < and > as markup, so text that comes from a site is escaped. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A URL inside <...|text>: escaped, and a "|" would end the link early. */
function escUrl(u: string): string {
  return esc(u).replace(/\|/g, "%7C");
}

function bangkokDate(d: Date): string {
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

function shortPath(url: string): string {
  const p = pathOf(url);
  return p.length > 60 ? `${p.slice(0, 57)}...` : p;
}

/**
 * The line that tags the owners: "<@U012ABCDEF> พี่กิ๊กครับ". Same wording rules as ownerLine in slack.ts, which is not
 * exported (copied here on purpose; keep the two in step): "พี่" + name + "ครับ", a Latin name gets a space on each side,
 * a name that already starts with "พี่" or "คุณ" is used as typed, invalid ids and repeats are dropped.
 */
export function ownerLine(mentions: SlackMention[]): string | null {
  const latin = /[A-Za-z0-9]/;
  const seen = new Set<string>();
  const parts: string[] = [];
  let lastName = "";
  for (const m of mentions) {
    const id = normalizeSlackMemberId(m.memberId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = (m.name || "").trim();
    lastName = name;
    const called = !name
      ? ""
      : name.startsWith("พี่") || name.startsWith("คุณ")
        ? name
        : latin.test(name[0])
          ? `พี่ ${name}`
          : `พี่${name}`;
    parts.push(called ? `<@${id}> ${esc(called)}` : `<@${id}>`);
  }
  if (!parts.length) return null;
  return `${parts.join(" ")}${lastName && latin.test(lastName[lastName.length - 1]) ? " " : ""}ครับ`;
}

/** New ones first, then the most linked-to. */
export function sortTargets<T extends { isNew: boolean; inlinkCount: number }>(list: T[]): T[] {
  return [...list].sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.inlinkCount - a.inlinkCount);
}

function sourceLine(s: MessageSource): string {
  const anchor = s.anchor ? ` ข้อความลิงก์ "${esc(s.anchor)}"` : "";
  return `    ต้องแก้ที่: <${escUrl(s.url)}|${esc(shortPath(s.url))}>${anchor} (${areaLabel(s.area)})`;
}

function targetBlock(index: number, t: MessageTarget): string {
  const lines = [`${index}. \`${esc(brokenStatusText(t.httpStatus, t.error))}\` <${escUrl(t.url)}>${t.isNew ? "  [ใหม่]" : ""}`];
  if (t.lastOkAt) lines.push(`    เคยเปิดได้ล่าสุด ${bangkokDate(t.lastOkAt)}: URL นี้ถูกเปลี่ยนหรือถูกลบ`);
  const real = t.sources.filter((s) => s.url);
  if (real.length === 0) {
    lines.push("    ไม่มีหน้าไหนลิงก์มา (พบจาก sitemap หรือเคยเปิดได้มาก่อน)");
    return lines.join("\n");
  }
  const template = real.filter((s) => s.area === "menu" || s.area === "footer");
  const asTemplate = t.inlinkCount >= TEMPLATE_PAGE_THRESHOLD && template.length >= TEMPLATE_PAGE_THRESHOLD && template.length * 2 >= real.length;
  if (asTemplate) {
    lines.push(`    อยู่ในเมนู/ส่วนท้ายของเว็บ (${t.inlinkCount} หน้า) แก้ที่เมนูหรือ template ครั้งเดียว`);
    const others = real.filter((s) => s.area !== "menu" && s.area !== "footer");
    for (const s of others.slice(0, MAX_SOURCES_PER_TARGET - 1)) lines.push(sourceLine(s));
    const more = t.inlinkCount - template.length - Math.min(others.length, MAX_SOURCES_PER_TARGET - 1);
    if (more > 0) lines.push(`    ...และอีก ${more} หน้า`);
    return lines.join("\n");
  }
  for (const s of real.slice(0, MAX_SOURCES_PER_TARGET)) lines.push(sourceLine(s));
  const more = t.inlinkCount - Math.min(real.length, MAX_SOURCES_PER_TARGET);
  if (more > 0) lines.push(`    ...และอีก ${more} หน้า`);
  return lines.join("\n");
}

function openLink(monitorId: string, appUrl: string | null): string | null {
  if (!appUrl) return null;
  const host = appUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return `<https://${host}/website-monitor/${monitorId}|Open in Mars>`;
}

/** The report of a scan that ended with broken links. At most 10 URLs and 3 pages each, about 3500 characters. */
export function brokenLinksMessage(report: BrokenLinksReport, appUrl: string | null, mentions: SlackMention[] = []): string {
  const { monitor } = report;
  const head = `:link: *BROKEN LINKS* ${esc(monitor.name)} (${esc(monitor.url)})`;
  const extra = [report.newCount > 0 ? `ใหม่ ${report.newCount}` : "", report.fixedCount > 0 ? `แก้แล้ว ${report.fixedCount}` : ""].filter(Boolean);
  const summary =
    `พบลิงก์เสีย ${report.targets.length} ลิงก์ ใน ${report.pagesAffected} หน้า` +
    (extra.length ? ` (${extra.join(", ")})` : "") +
    ` จากการสแกน ${report.pagesScanned} หน้า`;
  const tail: string[] = [];
  const owner = ownerLine(mentions);
  if (owner) tail.push(owner);
  const link = openLink(monitor.id, appUrl);
  if (link) tail.push(link);

  const sorted = sortTargets(report.targets);
  const fixed = [head, summary];
  let used = [...fixed, ...tail].join("\n").length + 40;
  const blocks: string[] = [];
  for (let i = 0; i < sorted.length && blocks.length < MAX_TARGETS_IN_MESSAGE; i++) {
    const block = targetBlock(i + 1, sorted[i]);
    if (blocks.length > 0 && used + block.length + 1 > MAX_MESSAGE_CHARS) break;
    blocks.push(block);
    used += block.length + 1;
  }
  const rest = sorted.length - blocks.length;
  const lines = [...fixed, ...blocks];
  if (rest > 0) lines.push(`และอีก ${rest} ลิงก์`);
  lines.push(...tail);
  return lines.join("\n");
}

/** One short message: the last scan had broken links and this one has none. */
export function allFixedMessage(
  monitor: { id: string; name: string; url: string },
  pagesScanned: number,
  appUrl: string | null,
): string {
  const lines = [
    `:white_check_mark: *BROKEN LINKS* ${esc(monitor.name)} (${esc(monitor.url)})`,
    `แก้ลิงก์เสียครบแล้ว ไม่พบลิงก์เสียจากการสแกน ${pagesScanned} หน้า`,
  ];
  const link = openLink(monitor.id, appUrl);
  if (link) lines.push(link);
  return lines.join("\n");
}
