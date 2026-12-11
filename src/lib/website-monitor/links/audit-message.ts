/** Website Monitor, site audit: the Slack text sent after an audit. Pure. */
import type { SlackMention } from "../slack";
import type { AuditMessageInput } from "./audit-model";
import { AUDIT_RULE_BY_ID } from "./audit-types";
import { areaLabel, brokenStatusText } from "./labels";
import {
  MAX_MESSAGE_CHARS,
  MAX_SOURCES_PER_TARGET,
  TEMPLATE_PAGE_THRESHOLD,
  ownerLine,
  sortTargets,
  type MessageSource,
  type MessageTarget,
} from "./message";
import { pathOf } from "./url";

export const MAX_RULES_IN_AUDIT_MESSAGE = 6;
export const MAX_URLS_PER_RULE = 3;
export const MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE = 5;

const CUT_NOTE = "… ดูทั้งหมดในรายงาน";

// message.ts does not export its line formatting (esc, escUrl, shortPath, sourceLine, targetBlock):
// the same format is re-created below. Keep it in step with message.ts.
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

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

function scoreChange(now: number, prev: number | null): string {
  if (prev === null) return "";
  if (now > prev) return ` (ขึ้น ${now - prev})`;
  if (now < prev) return ` (ลง ${prev - now})`;
  return " (เท่าเดิม)";
}

function errorsChange(now: number, prev: number | null): string {
  if (prev === null || now === prev) return "";
  return now > prev ? ` (เพิ่ม ${now - prev})` : ` (ลด ${prev - now})`;
}

/**
 * The Slack text of one site audit: score and counts, the new problems by rule, the broken links with where to fix them,
 * how many were fixed, and the link to the report. At most MAX_MESSAGE_CHARS: whole lines are cut from the lists only.
 */
export function auditMessage(input: AuditMessageInput, appUrl: string | null, mentions: SlackMention[] = []): string {
  const { monitor } = input;
  const head: string[] = [
    `:mag: *SITE AUDIT* ${esc(monitor.name)} (${esc(monitor.url)})`,
    `Health score *${input.healthScore}*${scoreChange(input.healthScore, input.previousHealthScore)} · ` +
      `Errors ${input.errors}${errorsChange(input.errors, input.previousErrors)} · Warnings ${input.warnings} · ` +
      `Notices ${input.notices} · ตรวจ ${input.internalUrls} URL`,
  ];

  const newErrors = input.newByRule.some((r) => r.level === "error" && r.count > 0);
  const broken = input.broken && input.broken.targets.length > 0 ? input.broken : null;
  const hasNewBroken = !!broken && (broken.newCount > 0 || broken.targets.some((t) => t.isNew));
  if (newErrors || hasNewBroken) {
    const owner = ownerLine(mentions);
    if (owner) head.push(owner);
  }

  // Tail: never cut.
  const tail: string[] = [];
  if (input.fixedIssues > 0) tail.push(`แก้แล้วรอบนี้ ${input.fixedIssues} รายการ`);
  if (input.truncated) tail.push("สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
  if (appUrl) {
    const host = appUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    tail.push(`<https://${host}/website-monitor/links/${monitor.id}|เปิดรายงานใน Mars>`);
  }

  // Lists: each item is a block of whole lines that is kept or cut as one.
  const items: string[] = [];
  // The pages that link to a broken URL are listed with their links in the broken links section: not twice.
  const rules = input.newByRule.filter((r) => r.count > 0 && !(broken && r.rule === "links_to_broken"));
  const shownRules = rules.slice(0, MAX_RULES_IN_AUDIT_MESSAGE);
  if (rules.length > 0) {
    items.push("");
    items.push("*ปัญหาใหม่รอบนี้*");
    for (const r of shownRules) {
      const title = AUDIT_RULE_BY_ID[r.rule]?.title ?? r.rule;
      const icon = r.level === "error" ? ":red_circle:" : ":large_orange_circle:";
      const lines = [`${icon} ${esc(title)}: ${r.count} URL`];
      const urls = r.urls.slice(0, MAX_URLS_PER_RULE);
      for (const u of urls) lines.push(`    <${escUrl(u)}|${esc(shortPath(u))}>`);
      if (r.count > urls.length) lines.push(`    … และอีก ${r.count - urls.length}`);
      items.push(lines.join("\n"));
    }
  }
  if (broken) {
    const sorted = sortTargets(broken.targets);
    items.push("");
    items.push("*ลิงก์เสีย (ต้องแก้ที่หน้าไหน)*");
    const shown = sorted.slice(0, MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE);
    shown.forEach((t, i) => items.push(targetBlock(i + 1, t)));
    if (sorted.length > shown.length) items.push(`และอีก ${sorted.length - shown.length} ลิงก์`);
  }
  if (rules.length === 0 && !broken) {
    items.push("");
    items.push(
      input.errors > 0 ? `ไม่พบปัญหาใหม่ในรอบนี้ ยังมี Errors ${input.errors} รายการที่ยังไม่ได้แก้` : "ไม่พบปัญหาใหม่ในรอบนี้ ไม่พบปัญหาระดับ Error",
    );
  }
  const tailBlock = tail.length ? ["", ...tail] : [];

  const fixedPart = [...head, ...tailBlock].join("\n");
  let used = fixedPart.length + CUT_NOTE.length + 2;
  const kept: string[] = [];
  let cut = false;
  for (const it of items) {
    // Section headings and blank lines stay with the block that follows; they are dropped when nothing follows them.
    const add = it.length + 1;
    if (used + add > MAX_MESSAGE_CHARS) {
      cut = true;
      break;
    }
    kept.push(it);
    used += add;
  }
  // Remove a heading or blank line left at the end without its content.
  while (kept.length && (kept[kept.length - 1] === "" || kept[kept.length - 1].startsWith("*"))) kept.pop();
  if (kept.length < items.length) cut = true;
  if (cut) kept.push(CUT_NOTE);

  return [...head, ...kept, ...tailBlock].join("\n");
}
