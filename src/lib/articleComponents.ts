/**
 * Component Standard ของบทความ
 *
 * แก้ปัญหาจาก feedback PSEO (2026-08-19):
 * 1. บทความห้ามฝัง inline style — เขียนเฉพาะ semantic HTML + class มาตรฐาน `content-*`
 * 2. component ชนิดเดียวกันใช้โครง HTML เดียวกันทุกบทความ → คุมด้วย Global CSS ได้
 * 3. สี/ฟอนต์จาก Article Lab ถูก compile เป็น CSS ชุดเดียวแบบ deterministic
 *    (ไม่ให้ AI ทาสีเอง) — แนบเป็น <style> ในบทความ (โหมด embed) หรือให้ดาวน์โหลด
 *    ไปติดในธีมครั้งเดียว (โหมด clean)
 *
 * ห้ามเปลี่ยนชื่อ class โดยไม่อัพเดต: write prompt, articleCards parser,
 * push/scan detector และ CSS builder ในไฟล์นี้ให้ครบกันเสมอ
 */
import type { ArticleElementStyles } from '@/lib/articleTheme'
import { buildAuthorCardCss } from '@/lib/articleAuthorCard'
import { articleStructureCss } from '@/lib/article-structure'

export type ArticleStyleMode = 'embed' | 'clean'

// ── Spec ที่ส่งเข้า prompt ตอนเขียนบทความ ─────────────────────────────────────

export const MARS_COMPONENT_SPEC = `
==================================================
COMPONENT STANDARD (บังคับ — โครง HTML ต้องตรงนี้ทุกบทความ)
==================================================
กติกาเหล็ก:
1. ห้ามใส่ style="..." (inline style) ทุกกรณี
2. ห้ามใส่แท็ก <style> — ระบบใส่ CSS ให้เองภายหลัง
3. ห้ามตั้ง class เอง — ใช้เฉพาะ class มาตรฐานด้านล่างนี้เท่านั้น
   (element พื้นฐาน h2-h6, p, ul/ol/li, strong, a ไม่ต้องมี class)
4. component ชนิดเดียวกันใช้โครงเดียวกันเสมอ ห้ามดัดแปลง

หัวข้อ section (สำหรับสารบัญ): ทุก <h2> ต้องมี id ภาษาอังกฤษ เช่น <h2 id="what-is-x">

CTA (กล่องชวนติดต่อ — เบอร์/ลิงก์ด้านล่างเป็นตัวอย่างสมมติ ห้ามใช้จริง ให้ใช้ข้อมูลจากบล็อก CTA เท่านั้น):
<div class="content-cta">
  <p class="content-cta__headline">ข้อความชวน</p>
  <p class="content-cta__subtext">รายละเอียดสั้น ๆ</p>
  <div class="content-cta__buttons">
    <a class="content-cta__button" href="tel:0812345678">โทร 081-234-5678</a>
    <a class="content-cta__button content-cta__button--secondary" href="https://line.me/...">LINE</a>
  </div>
</div>
(หมายเหตุ: ยังมี CTA แบบ "แบนเนอร์รูป" อีกแบบ — ห้ามวาดเอง ถ้าบล็อก CTA ในพรอมป์บอกว่าเป็นโหมดแบนเนอร์
ให้วาง marker <!-- CTA_BANNER --> บนบรรทัดของตัวเองตามจุดที่บล็อก CTA สั่งเท่านั้น ระบบจะแทนที่ marker ด้วยรูปแบนเนอร์เอง)

สรุปประเด็นสำคัญ (ต่อจากย่อหน้าเปิดเรื่อง ก่อน <h2> แรก — 3-5 ข้อ ข้อละ 1 ประโยคสั้น, หัวกล่องเป็น <p> ไม่ใช่ <h2>, บทความไทยหัวกล่องใช้คำว่า "สรุปประเด็นสำคัญ" ไม่ใช่ Key Takeaways):
<div class="content-takeaways">
  <p class="content-takeaways__title">สรุปประเด็นสำคัญ</p>
  <ul><li>ประเด็นที่ 1</li><li>ประเด็นที่ 2</li><li>ประเด็นที่ 3</li></ul>
</div>

FAQ (ใช้ <details> — กดเปิด/ปิดได้โดยไม่ต้องมี JavaScript, ห้ามมี wrapper ครอบ):
หัวส่วน FAQ เป็น <h2> เสมอ และทุกคำถามอยู่ใน <span class="content-faq__q"> ภายใน <summary> (ห้ามใส่ h3 หรือหัวข้ออื่นใน <summary>)
<h2 id="faq">คำถามที่พบบ่อย</h2>
<details class="content-faq__item">
  <summary class="content-faq__question"><span class="content-faq__q">คำถาม?</span></summary>
  <div class="content-faq__answer"><p>คำตอบ</p></div>
</details>

รูปภาพ:
<figure class="content-figure">
  <img src="..." alt="คำบรรยายรูปที่บรรยายภาพจริง">
  <figcaption>คำอธิบายรูป (ถ้ามี)</figcaption>
</figure>

ตาราง (ต้องมี wrapper กันตารางล้นจอมือถือ และโครงตามมาตรฐาน W3C ให้โปรแกรมอ่านหน้าจอของผู้พิการทางสายตาอ่านได้):
แถวหัวคอลัมน์อยู่ใน <thead> และทุกช่องเป็น <th scope="col"> (ห้ามใช้ <td><strong> เป็นหัวตาราง) แถวข้อมูลอยู่ใน <tbody> และเป็น <td>
<div class="content-table-wrap"><table class="content-table">
  <thead><tr><th scope="col">หัวคอลัมน์ 1</th><th scope="col">หัวคอลัมน์ 2</th></tr></thead>
  <tbody><tr><td>ข้อมูล</td><td>ข้อมูล</td></tr></tbody>
</table></div>

รายการ:
<ul><li>รายการทั่วไป</li></ul>
รายการที่เป็น bullet ใน brief/outline/ต้นฉบับ ใช้ <ul> เสมอ ห้ามเปลี่ยน bullet เป็นเลขข้อ 1 2 3 — ใช้ <ol> เฉพาะขั้นตอนที่ต้องทำตามลำดับ หรือรายการที่ต้นฉบับใส่เลขมาเอง

กล่องเน้นข้อความสำคัญ:
<div class="content-highlight"><p>ประเด็นสำคัญ</p></div>

กล่องคำเตือน/ข้อควรระวัง:
<div class="content-notice"><p>คำเตือน</p></div>

ข้อดี-ข้อเสีย:
<div class="content-pros-cons">
  <div class="content-pros"><h4>ข้อดี</h4><ul><li>...</li></ul></div>
  <div class="content-cons"><h4>ข้อควรพิจารณา</h4><ul><li>...</li></ul></div>
</div>

คำพูดอ้างอิง:
<blockquote class="content-quote"><p>...</p></blockquote>
`

// ── CTA — 3 โหมด (ปุ่มมาตรฐาน / ออกแบบเอง / แบนเนอร์รูป) ─────────────────────
// นิยามรวมไว้ที่นี่ — route.ts และ ClientDetailTabs.tsx import ไปใช้ ห้าม redefine กันดริฟต์

export type CtaMode = 'buttons' | 'custom' | 'banner'

export interface CtaCustomDesign {
  boxBg: string          // พื้นกล่อง
  boxText: string        // สี headline/subtext
  boxBorderColor: string
  boxBorderWidth: number // px 0-6
  boxRadius: number      // px 0-32
  buttonBg: string
  buttonText: string
  buttonBorderColor: string
  buttonRadius: number   // px 0-32
}

export interface CtaBanner { id: string; imageUrl: string; href: string; alt: string }

// ── Multi-CTA — หลาย CTA ต่อโปรเจกต์ เลือกจำนวนต่อบทความได้ (owner สั่ง 2026-09-28) ──
// นิยามรวมไว้ที่นี่ — route.ts และ ClientDetailTabs.tsx import ไปใช้ ห้าม redefine กันดริฟต์
export interface CtaItemChannel {
  type: string; label: string; value: string
  icon?: string; imageUrl?: string; buttonStyle?: 'filled' | 'outline' | 'ghost'
}

/** CTA 1 ชุด — โครงเดิมของ CtaSettings (ก่อนมี items[]) + id/name */
export interface CtaItem {
  id: string
  name?: string
  headline: string
  subtext: string
  channels: CtaItemChannel[]
  alignment: 'left' | 'center' | 'right'
  buttonLayout: 'row' | 'column'
  mode?: CtaMode              // undefined = 'buttons' (record เก่า)
  custom?: CtaCustomDesign    // ใช้เมื่อ mode === 'custom'
  banners?: CtaBanner[]       // ใช้เมื่อ mode === 'banner' สูงสุด 5 รูป
}

export interface CtaSettingsNormalized {
  enabled: boolean
  perArticle: number // 1-5
  items: CtaItem[]
}

/**
 * แปลง Project.ctaSetting (JSON ที่ parse แล้ว) ให้เป็นรูป items[] เสมอ
 * - shape ใหม่ (มี items[]) → ใช้ตรง ๆ, perArticle clamp 1-5
 * - shape เก่า (ไม่มี items — CTA ชุดเดียวแบบเดิม) → ห่อเป็น 1 item, perArticle default
 *   ตาม "พฤติกรรมเดิม" ของแต่ละโหมด (โหมดปุ่ม/ออกแบบเอง = 3 จุด, โหมดแบนเนอร์ = 2 จุด)
 *   เพื่อให้โปรเจกต์เก่าที่ยังไม่แตะ UI ใหม่ได้ผลลัพธ์เหมือนเดิมทุกประการ
 */
export function normalizeCtaItems(raw: unknown): CtaSettingsNormalized {
  if (!raw || typeof raw !== 'object') return { enabled: false, perArticle: 1, items: [] }
  const r = raw as Record<string, unknown>
  if (Array.isArray(r.items) && r.items.length > 0) {
    const perArticle = Math.min(5, Math.max(1, Number(r.perArticle) || 1))
    return { enabled: !!r.enabled, perArticle, items: r.items as CtaItem[] }
  }
  // legacy — ตัวมันเองคือ item เดียว
  const legacyItem: CtaItem = {
    id: 'legacy',
    name: '',
    headline: (r.headline as string) ?? '',
    subtext: (r.subtext as string) ?? '',
    channels: Array.isArray(r.channels) ? (r.channels as CtaItemChannel[]) : [],
    alignment: (r.alignment as CtaItem['alignment']) ?? 'center',
    buttonLayout: (r.buttonLayout as CtaItem['buttonLayout']) ?? 'row',
    mode: r.mode as CtaMode | undefined,
    custom: r.custom as CtaCustomDesign | undefined,
    banners: r.banners as CtaBanner[] | undefined,
  }
  const legacyPerArticle = legacyItem.mode === 'banner' ? 2 : 3
  return { enabled: !!r.enabled, perArticle: legacyPerArticle, items: [legacyItem] }
}

// ── CSS builder — compile ค่าจาก Article Lab เป็น stylesheet เดียว ─────────────

export interface ArticleCssOptions {
  themeColor: string      // headings, CTA background
  textColor: string       // body text
  borderColor: string     // เส้นแบ่ง/กรอบ
  accentColor: string     // links, ปุ่มรอง
  backgroundColor: string // พื้นหลังบทความ ('' หรือ transparent = ใช้ของธีมเว็บ)
  elementStyles?: ArticleElementStyles | null
  typography?: {
    fontFamily?: string | null; fontSize?: string | null; lineHeight?: string | null
    letterSpacing?: string | null; headingFont?: string | null; headingWeight?: string | null
    paragraphMargin?: string | null
  } | null
  cta?: {
    mode?: CtaMode; custom?: CtaCustomDesign | null
    /** หลาย CTA — สร้าง override CSS แบบ scope ต่อ item (.content-cta--c-<id>) เพิ่มจากค่า default ด้านบน
     *  ไม่ส่งมา = ไม่มีผลอะไรเพิ่ม (backward compatible กับ caller เดิมที่ยังไม่รู้จัก items) */
    items?: Array<{ id: string; mode?: CtaMode; custom?: CtaCustomDesign | null }>
  } | null
}

// ตรวจค่าสีก่อนแปะลง CSS — กัน custom design ที่ผู้ใช้กรอกมั่วหลุดเข้า stylesheet
const isValidCssColor = (v: unknown): v is string =>
  typeof v === 'string' && (/^#[0-9a-f]{3,8}$/i.test(v) || v === 'transparent')

const ELEMENT_SELECTOR: Record<string, string> = {
  h1: '.content-article h1',
  h2: '.content-article h2',
  h3: '.content-article h3',
  h4: '.content-article h4',
  h5: '.content-article h5',
  h6: '.content-article h6',
  body: '.content-article p, .content-article li',
  link: '.content-article a',
  author: '.content-article .content-author',
  faq: '.content-article .content-faq__item',
}

export function buildArticleCss(opts: ArticleCssOptions): string {
  const t = opts.typography
  const theme = opts.themeColor || '#1d48f3'
  const text = opts.textColor || '#000000'
  const border = opts.borderColor || '#e2e8f0'
  const accent = opts.accentColor || theme
  const bg = opts.backgroundColor && opts.backgroundColor !== '#ffffff' ? opts.backgroundColor : ''

  // Default typography — IBM Plex Sans Thai (เจ้าของเลือกจากหน้าเทียบ 2026-08-19)
  // ใช้เมื่อ client ไม่ได้ตั้งฟอนต์เองใน Article Lab — ตั้งเองเมื่อไหร่ค่านั้นชนะ
  const GOOGLE_DEFAULT_STACK = "'IBM Plex Sans Thai','Noto Sans Thai',sans-serif"
  const useGoogleDefault = !t?.fontFamily

  // ฟอนต์จาก element styles → @import ครั้งเดียว
  const fonts = new Set<string>()
  for (const st of Object.values(opts.elementStyles ?? {})) {
    if (st?.font) fonts.add(st.font)
  }
  if (useGoogleDefault) { fonts.add('IBM Plex Sans Thai'); fonts.add('Noto Sans Thai') }
  const importLine = fonts.size > 0
    ? `@import url('https://fonts.googleapis.com/css2?${Array.from(fonts).map(f => `family=${f.replace(/ /g, '+')}:wght@400;500;700`).join('&')}&display=swap');\n`
    : ''

  const lines: string[] = []
  lines.push(`.content-article{${bg ? `background:${bg};` : ''}color:${text};font-family:${t?.fontFamily || GOOGLE_DEFAULT_STACK};${t?.fontSize ? `font-size:${t.fontSize};` : ''}line-height:${t?.lineHeight || '1.7'};${t?.letterSpacing && t.letterSpacing !== 'normal' ? `letter-spacing:${t.letterSpacing};` : ''}}`)
  lines.push(`.content-article h1,.content-article h2,.content-article h3,.content-article h4,.content-article h5,.content-article h6{color:${theme};${t?.headingFont ? `font-family:${t.headingFont};` : ''}font-weight:${t?.headingWeight || '700'};line-height:1.35;margin:1.6em 0 .6em;}`)
  lines.push(`.content-article h1{margin-top:0;}`)
  lines.push(`.content-article p{margin:0 0 ${t?.paragraphMargin || '1.2em'};}`)
  lines.push(`.content-article a{color:${accent};text-decoration:underline;text-underline-offset:2px;}`)
  lines.push(`.content-article img{max-width:100%;height:auto;}`)

  // Components
  lines.push(`.content-article .content-figure{margin:2.2em 0;text-align:center;}`)
  lines.push(`.content-article .content-figure img{border-radius:12px;}`)
  lines.push(`.content-article .content-figure figcaption{margin-top:.6em;font-size:.85em;opacity:.65;}`)
  lines.push(`.content-article .content-table-wrap{overflow-x:auto;margin:1.6em 0;}`)
  lines.push(`.content-article .content-table{width:100%;border-collapse:collapse;font-size:.95em;}`)
  lines.push(`.content-article .content-table th{background:${theme};color:#fff;text-align:left;padding:.65em .9em;}`)
  lines.push(`.content-article .content-table td{border:1px solid ${border};padding:.6em .9em;vertical-align:top;}`)
  lines.push(`.content-article .content-highlight{border-left:4px solid ${theme};background:color-mix(in srgb, ${theme} 7%, transparent);padding:1em 1.2em;border-radius:0 10px 10px 0;margin:1.6em 0;}`)
  lines.push(`.content-article .content-notice{border:1px solid #f59e0b55;background:#f59e0b12;padding:1em 1.2em;border-radius:10px;margin:1.6em 0;}`)
  lines.push(`.content-article .content-quote{border-left:4px solid ${border};margin:1.6em 0;padding:.4em 1.2em;font-style:italic;opacity:.85;}`)
  lines.push(`.content-article .content-pros-cons{display:grid;grid-template-columns:1fr 1fr;gap:1em;margin:1.6em 0;}`)
  lines.push(`@media(max-width:640px){.content-article .content-pros-cons{grid-template-columns:1fr;}}`)
  lines.push(`.content-article .content-pros,.content-article .content-cons{border:1px solid ${border};border-radius:12px;padding:1em 1.2em;}`)
  lines.push(`.content-article .content-pros h4{color:#059669;margin-top:0;}`)
  lines.push(`.content-article .content-cons h4{color:#d97706;margin-top:0;}`)

  // TOC (ระบบ generate ให้)
  lines.push(`.content-article .content-toc{border:1px solid ${border};border-radius:12px;padding:1em 1.4em;margin:1.6em 0;}`)
  lines.push(`.content-article .content-toc ol{margin:.5em 0 0;padding-left:1.2em;}`)
  lines.push(`.content-article .content-toc a{text-decoration:none;}`)

  // CTA
  lines.push(`.content-article .content-cta{background:${theme};color:#fff;border-radius:16px;padding:1.6em;margin:2.2em 0;text-align:center;}`)
  lines.push(`.content-article .content-cta__headline{font-size:1.25em;font-weight:700;margin:0 0 .3em;color:#fff;}`)
  lines.push(`.content-article .content-cta__subtext{margin:0 0 1em;opacity:.85;color:#fff;}`)
  lines.push(`.content-article .content-cta__buttons{display:flex;gap:.7em;justify-content:center;flex-wrap:wrap;}`)
  lines.push(`.content-article .content-cta__button{display:inline-block;background:#fff;color:${theme};font-weight:700;padding:.65em 1.5em;border-radius:10px;text-decoration:none;}`)
  lines.push(`.content-article .content-cta__button--secondary{background:transparent;color:#fff;border:1.5px solid #ffffff88;}`)

  // CTA แบนเนอร์รูป — โหมด banner (เป็น <a><img>, ไม่มีกล่อง .content-cta ครอบ)
  lines.push(`.content-article .content-cta--banner{display:block;padding:0;background:transparent;margin:2.2em 0;text-align:center;}`)
  lines.push(`.content-article .content-cta--banner img{max-width:100%;height:auto;border-radius:16px;display:inline-block;}`)

  // CTA โหมดออกแบบเอง — ทับค่า default ข้างบน (มาทีหลัง = ชนะ)
  const c = opts.cta?.mode === 'custom' ? opts.cta.custom : null
  if (c) {
    const boxBg = isValidCssColor(c.boxBg) ? c.boxBg : theme
    const boxText = isValidCssColor(c.boxText) ? c.boxText : '#fff'
    const boxBorderColor = isValidCssColor(c.boxBorderColor) ? c.boxBorderColor : 'transparent'
    const boxBorderWidth = Number.isFinite(c.boxBorderWidth) ? Math.min(6, Math.max(0, c.boxBorderWidth)) : 0
    const boxRadius = Number.isFinite(c.boxRadius) ? Math.min(32, Math.max(0, c.boxRadius)) : 16
    const buttonBg = isValidCssColor(c.buttonBg) ? c.buttonBg : '#fff'
    const buttonText = isValidCssColor(c.buttonText) ? c.buttonText : theme
    const buttonBorderColor = isValidCssColor(c.buttonBorderColor) ? c.buttonBorderColor : 'transparent'
    const buttonRadius = Number.isFinite(c.buttonRadius) ? Math.min(32, Math.max(0, c.buttonRadius)) : 10
    lines.push(`.content-article .content-cta{background:${boxBg};color:${boxText};border:${boxBorderWidth}px solid ${boxBorderColor};border-radius:${boxRadius}px;}`)
    lines.push(`.content-article .content-cta__headline{color:${boxText};}`)
    lines.push(`.content-article .content-cta__subtext{color:${boxText};}`)
    lines.push(`.content-article .content-cta__button{background:${buttonBg};color:${buttonText};border:1.5px solid ${buttonBorderColor};border-radius:${buttonRadius}px;}`)
    lines.push(`.content-article .content-cta__button--secondary{background:transparent;color:${boxText};border-color:${boxText};}`)
  }

  // CTA หลายชุด — override CSS แบบ scope ต่อ item (.content-cta--c-<id>) สำหรับ item ที่โหมด custom
  // เพิ่มต่อท้าย ไม่แตะ selector .content-cta เดิม — caller เดิมที่ไม่ส่ง items จะได้ CSS เหมือนเดิมทุกตัวอักษร
  for (const item of opts.cta?.items ?? []) {
    if (item.mode !== 'custom' || !item.custom || !item.id) continue
    const ic = item.custom
    const cid = String(item.id).replace(/[^a-zA-Z0-9_-]/g, '')
    if (!cid) continue
    const iBoxBg = isValidCssColor(ic.boxBg) ? ic.boxBg : theme
    const iBoxText = isValidCssColor(ic.boxText) ? ic.boxText : '#fff'
    const iBoxBorderColor = isValidCssColor(ic.boxBorderColor) ? ic.boxBorderColor : 'transparent'
    const iBoxBorderWidth = Number.isFinite(ic.boxBorderWidth) ? Math.min(6, Math.max(0, ic.boxBorderWidth)) : 0
    const iBoxRadius = Number.isFinite(ic.boxRadius) ? Math.min(32, Math.max(0, ic.boxRadius)) : 16
    const iButtonBg = isValidCssColor(ic.buttonBg) ? ic.buttonBg : '#fff'
    const iButtonText = isValidCssColor(ic.buttonText) ? ic.buttonText : theme
    const iButtonBorderColor = isValidCssColor(ic.buttonBorderColor) ? ic.buttonBorderColor : 'transparent'
    const iButtonRadius = Number.isFinite(ic.buttonRadius) ? Math.min(32, Math.max(0, ic.buttonRadius)) : 10
    const sel = `.content-article .content-cta--c-${cid}`
    lines.push(`${sel}{background:${iBoxBg};color:${iBoxText};border:${iBoxBorderWidth}px solid ${iBoxBorderColor};border-radius:${iBoxRadius}px;}`)
    lines.push(`${sel} .content-cta__headline{color:${iBoxText};}`)
    lines.push(`${sel} .content-cta__subtext{color:${iBoxText};}`)
    lines.push(`${sel} .content-cta__button{background:${iButtonBg};color:${iButtonText};border:1.5px solid ${iButtonBorderColor};border-radius:${iButtonRadius}px;}`)
    lines.push(`${sel} .content-cta__button--secondary{background:transparent;color:${iBoxText};border-color:${iBoxText};}`)
  }

  // FAQ (details/summary)
  lines.push(`.content-article .content-faq__item{border:1px solid ${border};border-radius:12px;margin:.7em 0;overflow:hidden;}`)
  lines.push(`.content-article .content-faq__question{cursor:pointer;list-style:none;font-weight:600;padding:.9em 1.2em;display:flex;justify-content:space-between;align-items:center;gap:1em;}`)
  lines.push(`.content-article .content-faq__question::-webkit-details-marker{display:none;}`)
  lines.push(`.content-article .content-faq__question::after{content:"+";font-weight:700;color:${theme};flex-shrink:0;}`)
  lines.push(`.content-article .content-faq__item[open] .content-faq__question::after{content:"−";}`)
  lines.push(`.content-article .content-faq__answer{padding:0 1.2em .9em;}`)
  // คำถาม FAQ ใน summary (span / h3 ของบทความเก่า) + กล่องสรุปประเด็นสำคัญ (มาตรฐานโครงบทความ ดู article-structure.ts)
  lines.push(...articleStructureCss(theme, border))

  // Author box — 3 สไตล์ให้เลือก (ดู articleAuthorCard.ts) ใส่ CSS ครบทุกแบบเสมอ
  lines.push(...buildAuthorCardCss({ theme, text, border, accent }))

  // ค่าราย element จาก Article Lab ทับท้ายสุด (ชนะค่า default ข้างบน)
  const fontFallback = "', sans-serif"
  for (const [key, st] of Object.entries(opts.elementStyles ?? {})) {
    if (!st || (!st.color && !st.background && !st.font)) continue
    const sel = ELEMENT_SELECTOR[key]
    if (!sel) continue
    const decls: string[] = []
    if (st.color) decls.push(`color:${st.color}`)
    if (st.background) decls.push(`background-color:${st.background}`)
    if (st.font) decls.push(`font-family:'${st.font}${fontFallback}`)
    lines.push(`${sel}{${decls.join(';')};}`)
  }

  return importLine + lines.join('\n')
}

// ── ประกอบ/ถอดสไตล์ ──────────────────────────────────────────────────────────

/** ครอบเนื้อหาด้วย wrapper มาตรฐาน + แนบ CSS (โหมด embed) — idempotent */
export function wrapArticleHtml(html: string, css: string | null): string {
  let body = html.trim()
  // ถ้ามี wrapper อยู่แล้ว (เช่น regenerate) ถอดของเดิมก่อน
  const wrapped = body.match(/^([\s\S]*?)<div class="content-article">([\s\S]*)<\/div>\s*$/)
  if (wrapped && !wrapped[1].includes('<div class="content-article">')) {
    body = (wrapped[1] + wrapped[2]).trim()
  }
  body = stripStyleTags(body)
  const styleBlock = css ? `<style>\n${css}\n</style>\n` : ''
  return `${styleBlock}<div class="content-article">\n${body}\n</div>`
}

/** ตัดแท็ก <style> ทั้งหมด (ใช้ตอน push โหมด clean และกัน AI แอบใส่มา) */
export function stripStyleTags(html: string): string {
  return html.replace(/<style\b[\s\S]*?<\/style>\s*/gi, '')
}

/**
 * Collapse newlines inside <style> and JSON-LD <script> blocks before sending HTML to WordPress.
 * WordPress (wpautop / Elementor text editor / TinyMCE) turns every newline into `<br />`,
 * even inside <style> — `<br />.content-article .x{…}` is an invalid selector, so the browser
 * drops every CSS rule (FAQ cards etc. render unstyled) and JSON-LD stops being valid JSON.
 * Newlines in CSS/JSON are plain whitespace, so a single space is equivalent.
 */
export function flattenEmbeddedNewlines(html: string): string {
  const flat = (inner: string) => inner.replace(/\s*[\r\n]+\s*/g, ' ').trim()
  return html
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, open: string, inner: string, close: string) => open + flat(inner) + close)
    // JSON-LD only — real JS may rely on newlines (// comments, ASI)
    .replace(/(<script\b[^>]*type=["']application\/ld\+json["'][^>]*>)([\s\S]*?)(<\/script>)/gi, (_m, open: string, inner: string, close: string) => open + flat(inner) + close)
}

/** ตัด <h1> ตัวแรก — สำหรับเว็บที่แสดง H1 จาก post title อยู่แล้ว */
export function stripLeadingH1(html: string): string {
  return html.replace(/<h1\b[^>]*>[\s\S]*?<\/h1>\s*/i, '')
}
