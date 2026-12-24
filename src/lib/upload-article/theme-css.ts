// ─── Upload Article — CSS เสริมจากธีมละเอียด (FAQ card / ตาราง) ─────────────────
// ไฟล์นี้ pure ไม่มี dependency ฝั่ง server — ใช้ได้ทั้ง build-html และ live preview ในหน้า Generate
// ทุกค่าที่มาจากผู้ใช้หรือ AI ต้องผ่าน sanitizeThemeDetail ก่อนต่อเป็น CSS เสมอ (กัน CSS injection)

import { buildArticleCss, type ArticleCssOptions } from '@/lib/articleComponents'
import { applyFaqDisplayMarkup, FAQ_HEADING_CSS, FAQ_OPEN_CLASS } from '@/lib/article-structure'
import {
  UPLOAD_GOOGLE_FONTS,
  type UploadTheme,
  type UploadFaqIcon,
  type UploadFaqStyle,
  type UploadTableStyle,
  type UploadThemeDetail,
  type UploadArticleStyle,
  type UploadArticleStructure,
  type UploadBoxStyle,
  type UploadFontFace,
  type UploadHeadingOrnament,
  type UploadReference,
  type UploadTextStyle,
} from './types'
import type { UploadCtaItem, UploadCtaSettings } from './cta'
import { FONT_FACE_MAX } from './font-faces'
import { cleanReferenceUrl, isReferenceBlocked, referenceDomain, refKey } from './references'

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const RGB_RE = /^rgba?\(\s*\d{1,3}(?:\.\d+)?%?\s*,\s*\d{1,3}(?:\.\d+)?%?\s*,\s*\d{1,3}(?:\.\d+)?%?\s*(?:,\s*(?:0|1|0?\.\d+|\d{1,3}%)\s*)?\)$/i
const LEN_RE = /^(?:-?\d+(?:\.\d+)?(?:px|em|rem|%)?\s*){1,4}$/
const FONT_SIZE_RE = /^\d+(?:\.\d+)?(?:px|em|rem|%)$/
const ICONS: UploadFaqIcon[] = ['plus', 'chevron', 'caret', 'arrow', 'none']

export function safeColor(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  if (!s) return undefined
  if (s.toLowerCase() === 'transparent') return 'transparent'
  if (HEX_RE.test(s) || RGB_RE.test(s)) return s
  return undefined
}

function safeLen(v: unknown): string | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return `${Math.max(0, Math.min(80, v))}px`
  if (typeof v !== 'string') return undefined
  const s = v.trim().replace(/\s+/g, ' ')
  return s && s.length <= 40 && LEN_RE.test(s) ? s : undefined
}

function safeNum(v: unknown, min: number, max: number): number | undefined {
  const n = typeof v === 'string' ? parseFloat(v) : v
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined
  return Math.max(min, Math.min(max, Math.round(n * 10) / 10))
}

function pickEnum<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : undefined
}

/** ค่านี้ใช้กับ <ul> เท่านั้น — จุดนำหน้าต้องไม่กลายเป็นเลขข้อ (ธีมที่สแกนไว้ก่อนแก้อาจเก็บ decimal มาจาก <ol>) */
function bulletStyle(v: unknown): 'none' | 'disc' | 'circle' | 'square' | undefined {
  if (typeof v === 'string' && /^(?:decimal|lower-|upper-|thai)/i.test(v)) return 'disc'
  return pickEnum(v, ['none', 'disc', 'circle', 'square'] as const)
}

/** บทความที่ Generate ก่อนแก้ฝัง CSS "<ul> เป็นเลขข้อ" ไว้ใน HTML แล้ว — แก้ตอน push ให้กลับเป็นจุด (แตะเฉพาะกฎที่ระบบเขียนเอง) */
export function fixBulletListCss(html: string): string {
  return html.replace(/(\.content-article ul(?::not\(:is\([^(){}]*\) \*\))?\{list-style-type:)decimal;/g, '$1disc;')
}

/** ตัด key ที่เป็น undefined ทิ้ง — คืน undefined ถ้าไม่เหลืออะไร */
function compact<T extends object>(o: T): T | undefined {
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
  return Object.keys(out).length ? out : undefined
}

export function sanitizeFaqStyle(raw: unknown): UploadFaqStyle | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const size = typeof r.questionFontSize === 'string' && FONT_SIZE_RE.test(r.questionFontSize.trim()) ? r.questionFontSize.trim() : undefined
  return compact<UploadFaqStyle>({
    layout: pickEnum(r.layout, ['card', 'divider', 'plain'] as const),
    display: pickEnum(r.display, ['accordion', 'open'] as const),
    itemBackground: safeColor(r.itemBackground),
    itemBorderColor: safeColor(r.itemBorderColor),
    itemBorderWidth: safeNum(r.itemBorderWidth, 0, 6),
    itemRadius: safeNum(r.itemRadius, 0, 40),
    itemGap: safeNum(r.itemGap, 0, 48),
    itemShadow: typeof r.itemShadow === 'boolean' ? r.itemShadow : undefined,
    questionBackground: safeColor(r.questionBackground),
    questionColor: safeColor(r.questionColor),
    questionFontSize: size,
    questionWeight: safeNum(r.questionWeight, 300, 900),
    questionPadding: safeLen(r.questionPadding),
    openQuestionBackground: safeColor(r.openQuestionBackground),
    openQuestionColor: safeColor(r.openQuestionColor),
    answerBackground: safeColor(r.answerBackground),
    answerColor: safeColor(r.answerColor),
    answerPadding: safeLen(r.answerPadding),
    icon: pickEnum(r.icon, ICONS),
    iconPosition: pickEnum(r.iconPosition, ['left', 'right'] as const),
    iconColor: safeColor(r.iconColor),
    measured: r.measured === true ? true : undefined,
  })
}

export function sanitizeTableStyle(raw: unknown): UploadTableStyle | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  return compact<UploadTableStyle>({
    headerBackground: safeColor(r.headerBackground),
    headerColor: safeColor(r.headerColor),
    borderColor: safeColor(r.borderColor),
    stripeBackground: safeColor(r.stripeBackground),
  })
}

const FLUID_WORDS = new Set(['px', 'em', 'rem', 'vw', 'vh', 'clamp', 'min', 'max', 'calc', 'auto'])

/** ความยาวแบบยืดตามจอ เช่น clamp(30px,2.25vw,42px) — รับแค่ตัวเลข เครื่องหมายคำนวณ และหน่วย/ฟังก์ชันที่รู้จัก */
function safeFluid(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.trim().replace(/\s+/g, ' ')
  if (!s || s.length > 120 || !/^[\d\s.,+\-*/()%a-z]+$/i.test(s)) return undefined
  // กันคอมเมนต์ CSS และวงเล็บไม่สมดุลที่ลามไปกฎถัดไป
  if (s.includes('/*') || s.includes('*/')) return undefined
  let depth = 0
  for (const ch of s) {
    if (ch === '(') depth++
    else if (ch === ')' && --depth < 0) return undefined
  }
  if (depth !== 0) return undefined
  return (s.toLowerCase().match(/[a-z]+/g) || []).every((w) => FLUID_WORDS.has(w)) ? s : undefined
}

function safeStack(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim() || v.length > 200 || !DRAFT_FONT_RE.test(v)) return undefined
  // เครื่องหมายคำพูดคี่ = สตริงไม่ปิด ลามเข้า CSS ถัดไป
  if ((v.match(/'/g) || []).length % 2 || (v.match(/"/g) || []).length % 2) return undefined
  return v.trim().replace(/\s+/g, ' ')
}

function sanitizeText(raw: unknown): UploadTextStyle | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  return compact<UploadTextStyle>({
    fontFamily: safeStack(r.fontFamily),
    fontSize: safeFluid(r.fontSize),
    fontWeight: safeNum(r.fontWeight, 100, 950),
    lineHeight: safeFluid(r.lineHeight),
    letterSpacing: safeFluid(r.letterSpacing),
    color: safeColor(r.color),
    marginTop: safeFluid(r.marginTop),
    marginBottom: safeFluid(r.marginBottom),
  })
}

function sanitizeBox(raw: unknown): UploadBoxStyle | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  return compact<UploadBoxStyle>({
    background: safeColor(r.background),
    borderColor: safeColor(r.borderColor),
    borderWidth: safeFluid(r.borderWidth),
    radius: safeFluid(r.radius),
    padding: safeFluid(r.padding),
    margin: safeFluid(r.margin),
  })
}

function sanitizeOrnament(raw: unknown): UploadHeadingOrnament | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const width = safeFluid(r.width)
  const height = safeFluid(r.height)
  const color = safeColor(r.color)
  if (!width || !height || !color) return undefined
  return compact<UploadHeadingOrnament>({ width, height, color, marginBottom: safeFluid(r.marginBottom) })
}

function sanitizeHeading(raw: unknown): (UploadTextStyle & { ornament?: UploadHeadingOrnament }) | undefined {
  const text = sanitizeText(raw)
  const ornament = raw && typeof raw === 'object' ? sanitizeOrnament((raw as Record<string, unknown>).ornament) : undefined
  return compact({ ...(text || {}), ornament })
}

function sanitizeFontFaces(raw: unknown): UploadFontFace[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: UploadFontFace[] = []
  for (const item of raw.slice(0, FONT_FACE_MAX)) {
    if (!item || typeof item !== 'object') continue
    const f = item as Record<string, unknown>
    const family = typeof f.family === 'string' ? f.family.trim() : ''
    const url = typeof f.url === 'string' ? f.url.trim() : ''
    if (!family || family.length > 80 || !/^[\w À-ɏ฀-๿-]+$/.test(family)) continue
    if (!/^https:\/\/[^\s"'()<>{};\\]+$/.test(url) || url.length > 500) continue
    const weight = typeof f.weight === 'string' && /^(?:normal|bold|\d{1,3}(?:\s+\d{1,3})?)$/.test(f.weight.trim()) ? f.weight.trim() : undefined
    const style = typeof f.style === 'string' && /^(?:normal|italic|oblique)$/.test(f.style.trim()) ? f.style.trim() : undefined
    const format = typeof f.format === 'string' && /^[\w-]{1,20}$/.test(f.format.trim()) ? f.format.trim() : undefined
    const range = typeof f.unicodeRange === 'string' && f.unicodeRange.length <= 1000 && /^[uU+0-9a-fA-F?,\s-]+$/.test(f.unicodeRange) ? f.unicodeRange.trim() : undefined
    const from = f.from === 'team' ? ('team' as const) : undefined
    out.push(compact<UploadFontFace>({ family, url, weight, style, format, unicodeRange: range, from }) as UploadFontFace)
  }
  return out.length ? out : undefined
}

function sanitizeArticleStyle(raw: unknown): UploadArticleStyle | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const li = r.li && typeof r.li === 'object' ? (r.li as Record<string, unknown>) : {}
  const link = r.link && typeof r.link === 'object' ? (r.link as Record<string, unknown>) : {}
  const strong = r.strong && typeof r.strong === 'object' ? (r.strong as Record<string, unknown>) : {}
  const img = r.img && typeof r.img === 'object' ? (r.img as Record<string, unknown>) : {}
  const container = r.container && typeof r.container === 'object' ? (r.container as Record<string, unknown>) : null
  const style = compact<UploadArticleStyle>({
    container: container ? compact({ ...(sanitizeBox(container) || {}), width: safeFluid(container.width) }) : undefined,
    p: sanitizeText(r.p),
    h2: sanitizeHeading(r.h2),
    h3: sanitizeHeading(r.h3),
    h4: sanitizeText(r.h4),
    ul: sanitizeBox(r.ul),
    li: compact({
      ...(sanitizeText(r.li) || {}),
      paddingLeft: safeFluid(li.paddingLeft),
      marginLeft: safeFluid(li.marginLeft),
      markerColor: safeColor(li.markerColor),
      listStyle: bulletStyle(li.listStyle),
    }),
    link: compact({
      color: safeColor(link.color),
      decoration: pickEnum(link.decoration, ['none', 'underline'] as const),
      fontWeight: safeNum(link.fontWeight, 100, 950),
    }),
    strong: compact({
      fontFamily: safeStack(strong.fontFamily),
      fontWeight: safeNum(strong.fontWeight, 100, 950),
      color: safeColor(strong.color),
    }),
    img: compact({ radius: safeFluid(img.radius) }),
    pageBackground: safeColor(r.pageBackground),
    fontFaces: sanitizeFontFaces(r.fontFaces),
    // ธงจากการสแกนเว็บ Wix (wix-article.ts) — รับเฉพาะ true ค่าอื่นไม่เก็บ
    headingStrongInherit: r.headingStrongInherit === true ? true : undefined,
    listTight: r.listTight === true ? true : undefined,
  })
  if (!style) return undefined
  const source = typeof r.source === 'string' ? r.source.replace(/[<>{}]/g, '').trim().slice(0, 300) : undefined
  return source ? { source, ...style } : style
}

function sanitizeStructure(raw: unknown): UploadArticleStructure | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const flag = (v: unknown) => (typeof v === 'boolean' ? v : undefined)
  const title = typeof r.referencesTitle === 'string' ? r.referencesTitle.replace(/[<>{}]/g, '').trim().slice(0, 60) : undefined
  return compact<UploadArticleStructure>({
    posts: safeNum(r.posts, 0, 100),
    toc: flag(r.toc),
    takeaways: flag(r.takeaways),
    references: flag(r.references),
    referencesTitle: title || undefined,
    conclusionBeforeFaq: flag(r.conclusionBeforeFaq),
    faqPlain: flag(r.faqPlain),
    latinThaiSpacing: flag(r.latinThaiSpacing),
  })
}

function sanitizeReferences(raw: unknown): UploadReference[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const out: UploadReference[] = []
  for (const item of raw) {
    if (out.length >= 200) break
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const title = typeof r.title === 'string' ? r.title.replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, 300) : ''
    // เก็บลิงก์ที่แกะ Google / ตัด utm แล้ว — ข้อมูลเก่าที่ห่อไว้หายเองตอนบันทึกครั้งถัดไป
    const url = typeof r.url === 'string' ? cleanReferenceUrl(r.url) ?? '' : ''
    const key = refKey(url)
    if (!title || !key || !/^https?:\/\/[^\s"'<>]+$/i.test(url) || url.length > 800 || seen.has(key)) continue
    seen.add(key)
    const from = pickEnum(r.from, ['site', 'team', 'import'] as const)
    out.push(from ? { title, url, from } : { title, url })
  }
  return out.length ? out : undefined
}

function sanitizeReferencesBlocked(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out = new Set<string>()
  for (const item of raw) {
    if (out.size >= 50) break
    const domain = typeof item === 'string' && item.length <= 300 ? referenceDomain(item) : null
    if (domain) out.add(domain)
  }
  return out.size ? Array.from(out) : undefined
}

export function sanitizeThemeDetail(raw: unknown): UploadThemeDetail | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const source = typeof r.source === 'string' ? r.source.replace(/[<>{}]/g, '').trim().slice(0, 200) : undefined
  return compact<UploadThemeDetail>({
    source: source || undefined,
    faq: sanitizeFaqStyle(r.faq),
    table: sanitizeTableStyle(r.table),
    article: sanitizeArticleStyle(r.article),
    structure: sanitizeStructure(r.structure),
    references: sanitizeReferences(r.references),
    referencesBlocked: sanitizeReferencesBlocked(r.referencesBlocked),
  })
}

/** ความสว่างสัมพัทธ์ของสี hex (คืน null ถ้าไม่ใช่ hex) */
function luminance(color: string): number | null {
  let h = color.trim().replace(/^#/, '')
  if (!/^[0-9a-f]+$/i.test(h)) return null
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('')
  else if (h.length === 6 || h.length === 8) h = h.slice(0, 6)
  else return null
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function isLight(color: string): boolean {
  const l = luminance(color)
  return l === null ? true : l > 0.45
}

function lowContrast(a: string, b: string): boolean {
  const la = luminance(a)
  const lb = luminance(b)
  if (la === null || lb === null) return false
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05) < 3
}

const Q = '.content-article .content-faq__question'
const ITEM = '.content-article .content-faq__item'
// คำถามของ FAQ แบบเปิดตลอด (h3) — ใช้สี/ขนาด/ระยะเดียวกับแถบคำถาม
const HEADING = '.content-article .content-faq__heading'

function iconCss(icon: UploadFaqIcon, color: string | undefined, left: boolean): string[] {
  const out: string[] = []
  const c = color ? `color:${color};` : ''
  const order = left ? 'order:-1;' : ''
  if (left) out.push(`${Q}{justify-content:flex-start;}`)
  if (icon === 'none') {
    out.push(`${Q}::after{content:none;display:none;}`)
    return out
  }
  if (icon === 'chevron') {
    // ลูกศรหัก สร้างจากขอบ 2 ด้าน หมุนเมื่อเปิด
    out.push(`${Q}::after{content:"";width:.5em;height:.5em;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg) translate(-2px,-2px);transition:transform .2s;${c}${order}}`)
    out.push(`${ITEM}[open] .content-faq__question::after{content:"";transform:rotate(-135deg) translate(-2px,-2px);}`)
    return out
  }
  const closed = icon === 'caret' ? '▸' : icon === 'arrow' ? '↓' : '+'
  const open = icon === 'caret' ? '▾' : icon === 'arrow' ? '↑' : '−'
  out.push(`${Q}::after{content:"${closed}";${c}${order}}`)
  out.push(`${ITEM}[open] .content-faq__question::after{content:"${open}";}`)
  return out
}

/** CSS ทับค่า default ของ buildArticleCss — รับเฉพาะค่าที่ sanitize แล้ว */
export function themeDetailCss(detail: UploadThemeDetail | undefined): string {
  const d = sanitizeThemeDetail(detail)
  if (!d) return ''
  const lines: string[] = []
  const f = d.faq
  if (f) {
    const item: string[] = []
    const layout = f.layout || 'card'
    const bw = f.itemBorderWidth ?? 1
    if (layout === 'card') {
      if (f.itemBorderColor) item.push(`border:${bw}px solid ${f.itemBorderColor};`)
      else if (f.itemBorderWidth !== undefined) item.push(`border-width:${bw}px;`)
      if (f.itemRadius !== undefined) item.push(`border-radius:${f.itemRadius}px;`)
      if (f.itemShadow) item.push('box-shadow:0 2px 10px rgba(0,0,0,.08);')
      else if (f.itemShadow === false) item.push('box-shadow:none;')
    } else if (layout === 'divider') {
      item.push(`border:0;border-radius:0;border-bottom:${bw || 1}px solid ${f.itemBorderColor || 'rgba(0,0,0,.12)'};`)
    } else {
      item.push('border:0;border-radius:0;')
    }
    if (f.itemBackground) item.push(`background:${f.itemBackground};`)
    if (f.itemGap !== undefined) item.push(`margin:${f.itemGap}px 0;`)
    if (item.length) lines.push(`${ITEM}{${item.join('')}}`)

    const q: string[] = []
    if (f.questionBackground) q.push(`background:${f.questionBackground};`)
    if (f.questionColor) q.push(`color:${f.questionColor};`)
    if (f.questionFontSize) q.push(`font-size:${f.questionFontSize};`)
    if (f.questionWeight) q.push(`font-weight:${f.questionWeight};`)
    if (f.questionPadding) q.push(`padding:${f.questionPadding};`)
    if (layout !== 'card' && !f.questionPadding) q.push('padding-left:0;padding-right:0;')
    if (q.length) lines.push(`${Q},${HEADING}{${q.join('')}}`)

    const oq: string[] = []
    if (f.openQuestionBackground) oq.push(`background:${f.openQuestionBackground};`)
    if (f.openQuestionColor) oq.push(`color:${f.openQuestionColor};`)
    if (oq.length) lines.push(`${ITEM}[open] .content-faq__question{${oq.join('')}}`)

    if (f.icon || f.iconColor || f.iconPosition) {
      lines.push(...iconCss(f.icon || 'plus', f.iconColor, f.iconPosition === 'left'))
    }
    // ค่าที่วัดจาก CSS จริง: เว็บไม่ได้ตั้งสีไอคอน = ไอคอนสีเดียวกับคำถาม (ตอนเปิดพื้นเข้มก็ยังเห็น)
    if (f.measured && !f.iconColor) lines.push(`${Q}::after{color:inherit;}`)

    const a: string[] = []
    if (f.answerBackground) a.push(`background:${f.answerBackground};`)
    if (f.answerColor) a.push(`color:${f.answerColor};`)
    if (f.answerPadding) a.push(`padding:${f.answerPadding};`)
    else if (f.answerBackground) a.push('padding-top:.9em;')
    if (layout !== 'card' && !f.answerPadding) a.push('padding-left:0;padding-right:0;')
    if (a.length) lines.push(`.content-article .content-faq__answer{${a.join('')}}`)
    // ค่าที่วัดจาก CSS จริง: สีและระยะของคำตอบต้องถึงย่อหน้าข้างใน ไม่ถูกสีตัวอักษรของบทความทับ
    // (โปรเจกต์ที่ไม่มี measured ได้ CSS เท่าเดิมทุกไบต์)
    if (f.measured) {
      const ANSWER = `${ITEM} .content-faq__answer`
      if (f.answerColor) lines.push(`${ANSWER} :is(p,li,strong,b){color:inherit;}`)
      const link = d.article?.link?.color
      if (f.answerBackground && link && lowContrast(f.answerBackground, link)) lines.push(`${ANSWER} a{color:inherit;}`)
      if (f.answerPadding) lines.push(`${ANSWER} > :last-child{margin-bottom:0;}`)
    }
  }
  const t = d.table
  if (t) {
    const th: string[] = []
    // หัวตาราง default = พื้นสีธีม + ตัวขาว — ถ้าระบุแค่ฝั่งเดียวหรือสีกลืนกัน ต้องแก้อีกฝั่งให้อ่านออก
    let headBg = t.headerBackground
    let headColor = t.headerColor
    if (!headBg && headColor) headBg = isLight(headColor) ? 'rgba(0,0,0,.35)' : 'rgba(0,0,0,.04)'
    if (headBg && (!headColor || lowContrast(headBg, headColor))) {
      const light = headBg.startsWith('rgba(0,0,0,') ? headBg === 'rgba(0,0,0,.04)' : isLight(headBg)
      headColor = light ? '#111111' : '#ffffff'
    }
    if (headBg) th.push(`background:${headBg};`)
    if (headColor) th.push(`color:${headColor};`)
    if (th.length) lines.push(`.content-article .content-table th{${th.join('')}}`)
    if (t.borderColor) lines.push(`.content-article .content-table th,.content-article .content-table td{border:1px solid ${t.borderColor};}`)
    if (t.stripeBackground) lines.push(`.content-article .content-table tr:nth-child(even) td{background:${t.stripeBackground};}`)
  }
  lines.push(...articleStyleCss(d))
  return lines.join('\n')
}

/** กล่องสำเร็จรูปของระบบคุมหน้าตาเอง — กฎจากการสแกนต้องไม่ลามเข้าไป (เช่น ตัวหนังสือเข้มบนกล่อง CTA) */
const SKIP = ':not(:is(.content-cta,.content-toc,.content-takeaways,.content-author,.content-highlight,.content-notice,.content-pros,.content-cons,.content-quote,.content-table) *)'

function textDecls(t: UploadTextStyle | undefined): string {
  if (!t) return ''
  return [
    t.fontFamily && `font-family:${t.fontFamily};`,
    t.fontSize && `font-size:${t.fontSize};`,
    t.fontWeight && `font-weight:${t.fontWeight};`,
    t.lineHeight && `line-height:${t.lineHeight};`,
    t.letterSpacing && `letter-spacing:${t.letterSpacing};`,
    t.color && `color:${t.color};`,
    t.marginTop && `margin-top:${t.marginTop};`,
    t.marginBottom && `margin-bottom:${t.marginBottom};`,
  ]
    .filter(Boolean)
    .join('')
}

function boxDecls(b: UploadBoxStyle | undefined, opts?: { noMargin?: boolean }): string {
  if (!b) return ''
  const border = b.borderWidth === '0' ? 'border:0;' : b.borderWidth && b.borderColor ? `border:${b.borderWidth} solid ${b.borderColor};` : ''
  return [
    b.background && `background:${b.background};`,
    border,
    b.radius && `border-radius:${b.radius};`,
    b.padding && `padding:${b.padding};`,
    !opts?.noMargin && b.margin && `margin:${b.margin};`,
  ]
    .filter(Boolean)
    .join('')
}

function ornamentDecls(o: UploadHeadingOrnament | undefined): string {
  if (!o) return ''
  return `content:"";display:block;width:${o.width};height:${o.height};background:${o.color};${o.marginBottom ? `margin-bottom:${o.marginBottom};` : ''}`
}

/** หน้าตาบทความจากการสแกน — ไม่มี detail.article/structure = ไม่เพิ่มบรรทัดเลย โปรเจกต์เก่าได้ CSS เท่าเดิมทุกไบต์ */
function articleStyleCss(d: UploadThemeDetail): string[] {
  const out: string[] = []
  const a = d.article
  const s = d.structure
  const add = (selector: string, decls: string) => {
    if (decls) out.push(`${selector}{${decls}}`)
  }
  if (a) {
    // ฐานของทั้งบทความ: list ตาราง กล่องสำเร็จรูป ได้ฟอนต์/ขนาด/สีเดียวกับเนื้อหา · line-height ต้องไม่มีหน่วย ไม่งั้นหัวข้อในกล่องบรรทัดเบียด
    const lh = a.p?.lineHeight && /^[\d.]+$/.test(a.p.lineHeight) ? a.p.lineHeight : undefined
    add('.content-article', textDecls(a.p && { fontFamily: a.p.fontFamily, fontSize: a.p.fontSize, color: a.p.color, lineHeight: lh }))
    add('.content-article h1', textDecls(a.h2 && { fontFamily: a.h2.fontFamily, fontWeight: a.h2.fontWeight, color: a.h2.color }))
    add(`.content-article p${SKIP}`, textDecls(a.p))
    add(`.content-article h2${SKIP}`, textDecls(a.h2))
    add(`.content-article h3${SKIP},.content-article .content-faq__heading`, textDecls(a.h3))
    add(`.content-article h4${SKIP}`, textDecls(a.h4))
    add(`.content-article h2${SKIP}::before`, ornamentDecls(a.h2?.ornament))
    add(`.content-article h3${SKIP}::before,.content-article .content-faq__heading::before`, ornamentDecls(a.h3?.ornament))
    add(`.content-article ul${SKIP},.content-article ol${SKIP}`, boxDecls(a.ul))
    if (a.ul) out.push(`.content-article li ul,.content-article li ol{background:transparent;border:0;border-radius:0;padding:0 0 0 1.2em;margin:.5em 0 0;}`)
    if (a.li?.listStyle) out.push(`.content-article ul${SKIP}{list-style-type:${a.li.listStyle};}`)
    add(
      `.content-article li${SKIP}`,
      textDecls(a.li) +
        (a.li?.paddingLeft ? `padding-left:${a.li.paddingLeft};` : '') +
        (a.li?.marginLeft ? `margin-left:${a.li.marginLeft};` : ''),
    )
    if (a.li?.markerColor) out.push(`.content-article li${SKIP}::marker{color:${a.li.markerColor};}`)
    add(
      `.content-article a${SKIP}`,
      [a.link?.color && `color:${a.link.color};`, a.link?.decoration && `text-decoration:${a.link.decoration};`, a.link?.fontWeight && `font-weight:${a.link.fontWeight};`].filter(Boolean).join(''),
    )
    add(
      `.content-article strong${SKIP},.content-article b${SKIP}`,
      textDecls(a.strong && { fontFamily: a.strong.fontFamily, fontWeight: a.strong.fontWeight, color: a.strong.color }),
    )
    // เว็บ Wix เท่านั้น (ธงมาจาก wix-article.ts) — โปรเจกต์ที่ไม่มีธงได้ CSS เท่าเดิมทุกไบต์
    // ตัวหนาในหัวข้อ (Word ครอบหัวข้อด้วย <strong>) ต้องไม่โดนฟอนต์ตัวหนาของย่อหน้าทับฟอนต์หัวข้อ
    if (a.headingStrongInherit) {
      out.push(`.content-article :is(h1,h2,h3,h4,.content-faq__heading) :is(strong,b)${SKIP}{font-family:inherit;font-weight:inherit;color:inherit;}`)
    }
    // ประโยคนำติดกับรายการ: ย่อหน้าที่อยู่ก่อนรายการไม่เว้นระยะ
    if (a.listTight) out.push(`.content-article p${SKIP}:has(+ul),.content-article p${SKIP}:has(+ol){margin-bottom:0;}`)
    if (a.img?.radius) out.push(`.content-article img${SKIP},.content-article .content-figure img{border-radius:${a.img.radius};}`)
    // กล่องเนื้อหาและพื้นหน้า: ตรงเฉพาะบทความที่อยู่ติด <body> ของกรอบพรีวิว/ไฟล์ดาวน์โหลด บนเว็บจริงธีมของเว็บทำให้เอง
    const c = a.container
    const frame = 'body>.content-article,.article-export-wrap>.content-article'
    if (c) {
      add(frame, `box-sizing:border-box;width:100%;${c.width ? `max-width:${c.width};` : ''}margin:0 auto;${boxDecls(c, { noMargin: true })}`)
      if (c.width) out.push(`.article-export-wrap:has(>.content-article){max-width:${c.width};}`)
    }
    if (a.pageBackground) {
      out.push(`html:has(body>.content-article),body:has(>.content-article),html:has(.article-export-wrap>.content-article),body:has(.article-export-wrap>.content-article){background:${a.pageBackground};}`)
    }
  }
  if (s?.faqPlain) {
    out.push(`.content-article .content-faq__item{border:0;border-radius:0;background:transparent;box-shadow:none;margin:0;padding:0;}`)
    out.push(`.content-article .content-faq__heading,.content-article .content-faq__answer{padding:0;background:transparent;}`)
  }
  if (s?.references) out.push(`.content-article .content-references{margin-top:1.6em;}`)
  return out
}

const DRAFT_FONT_RE = /^[\w\sÀ-ɏ฀-๿'",-]*$/

function sanitizeDraftColor(v: string | undefined): string {
  return typeof v === 'string' && (v === '' || HEX_RE.test(v) || RGB_RE.test(v)) ? v : ''
}

export function sanitizeDraftFont(v: string | undefined): string | undefined {
  if (typeof v !== 'string') return undefined
  if ((v.match(/'/g) || []).length % 2 || (v.match(/"/g) || []).length % 2) return undefined // เครื่องหมายคำพูดคี่
  return v.length <= 200 && DRAFT_FONT_RE.test(v) ? v : undefined
}

/**
 * sanitize ธีมฉบับร่าง (ยังไม่บันทึก) ก่อนสร้าง CSS พรีวิวสดในหน้า Generate — เกณฑ์เดียวกับฝั่ง server ตอน PATCH
 * กันผู้ใช้พิมพ์ CSS/HTML แปลกปลอมลงช่องสี/ฟอนต์แล้วโดนต่อเป็น CSS จริงในพรีวิวก่อนผ่านการตรวจของ server
 */
export function sanitizeThemeDraft(theme: UploadTheme): UploadTheme {
  return {
    ...theme,
    theme: sanitizeDraftColor(theme.theme),
    text: sanitizeDraftColor(theme.text),
    border: sanitizeDraftColor(theme.border),
    accent: sanitizeDraftColor(theme.accent),
    background: sanitizeDraftColor(theme.background),
    pageBackground: sanitizeDraftColor(theme.pageBackground),
    fontFamily: sanitizeDraftFont(theme.fontFamily),
    headingFont: sanitizeDraftFont(theme.headingFont),
    detail: sanitizeThemeDetail(theme.detail),
  }
}

/** @import เฉพาะฟอนต์ Google ที่เลือกไว้ (ฟอนต์อื่น/inherit ไม่ต้องโหลด) */
export function googleFontImport(stacks: Array<string | undefined>): string {
  const families = new Set<string>()
  for (const stack of stacks) {
    const first = (stack || '').split(',')[0].replace(/['"]/g, '').trim()
    if (UPLOAD_GOOGLE_FONTS.includes(first)) families.add(first)
  }
  if (families.size === 0) return ''
  const q = Array.from(families).map((f) => `family=${f.replace(/ /g, '+')}:wght@400;500;700`).join('&')
  return `@import url('https://fonts.googleapis.com/css2?${q}&display=swap');\n`
}

const UPLOAD_EXTRA_CSS = `.content-article .content-faq__question{text-align:left;}\n.content-article .content-faq__q{flex:1 1 auto;min-width:0;text-align:left;}`

/** CSS เพิ่มของกล่อง CTA (Project Setting > CTA): จัดซ้าย/ขวา, ปุ่มแนวตั้ง, ปุ่มแบบข้อความ, โลโก้ในปุ่ม, แบนเนอร์ไม่มีกรอบ */
const UPLOAD_CTA_EXTRA_CSS = [
  '.content-article .content-cta__button{display:inline-flex;align-items:center;gap:.45em;}',
  '.content-article .content-cta__button--ghost{background:transparent;border:0;text-decoration:underline;color:inherit;}',
  '.content-article .content-cta__icon{width:1.25em;height:1.25em;border-radius:999px;object-fit:cover;margin:0;}',
  '.content-article .content-cta--left{text-align:left;}',
  '.content-article .content-cta--left .content-cta__buttons{justify-content:flex-start;}',
  '.content-article .content-cta--right{text-align:right;}',
  '.content-article .content-cta--right .content-cta__buttons{justify-content:flex-end;}',
  '.content-article .content-cta--column .content-cta__buttons{flex-direction:column;align-items:center;}',
  '.content-article .content-cta--column.content-cta--left .content-cta__buttons{align-items:flex-start;}',
  '.content-article .content-cta--column.content-cta--right .content-cta__buttons{align-items:flex-end;}',
  '.content-article .content-cta--banner{border:0;background:transparent;padding:0;}',
  '.content-article .content-cta--banner a{display:block;}',
].join('\n')

const CTA_CSS_COLOR_RE = /^#[0-9a-f]{3,8}$/i
const isValidCtaCssColor = (v: unknown): v is string => typeof v === 'string' && (CTA_CSS_COLOR_RE.test(v) || v === 'transparent')

/** CSS เฉพาะ CTA แบบ "ออกแบบเอง" 1 แบบ — เจาะจงด้วย .content-cta--u-<id> กัน CTA แบบอื่นในหน้าเดียวกันโดนทับสี
 * (buildArticleCss คุมได้แค่ CTA เดียวต่อบทความ ตอนนี้มีได้หลายแบบพร้อมกันจึงต้องสโคปเอง) */
function ctaItemScopedCss(item: UploadCtaItem): string {
  if (item.mode !== 'custom' || !item.custom) return ''
  const c = item.custom
  const sel = `.content-article .content-cta.content-cta--u-${item.id}`
  const boxBg = isValidCtaCssColor(c.boxBg) ? c.boxBg : '#1d48f3'
  const boxText = isValidCtaCssColor(c.boxText) ? c.boxText : '#fff'
  const boxBorderColor = isValidCtaCssColor(c.boxBorderColor) ? c.boxBorderColor : 'transparent'
  const boxBorderWidth = Number.isFinite(c.boxBorderWidth) ? Math.min(6, Math.max(0, c.boxBorderWidth)) : 0
  const boxRadius = Number.isFinite(c.boxRadius) ? Math.min(32, Math.max(0, c.boxRadius)) : 16
  const buttonBg = isValidCtaCssColor(c.buttonBg) ? c.buttonBg : '#fff'
  const buttonText = isValidCtaCssColor(c.buttonText) ? c.buttonText : boxBg
  const buttonBorderColor = isValidCtaCssColor(c.buttonBorderColor) ? c.buttonBorderColor : 'transparent'
  const buttonRadius = Number.isFinite(c.buttonRadius) ? Math.min(32, Math.max(0, c.buttonRadius)) : 10
  return [
    `${sel}{background:${boxBg};color:${boxText};border:${boxBorderWidth}px solid ${boxBorderColor};border-radius:${boxRadius}px;}`,
    `${sel} .content-cta__headline{color:${boxText};}`,
    `${sel} .content-cta__subtext{color:${boxText};}`,
    `${sel} .content-cta__button{background:${buttonBg};color:${buttonText};border:1.5px solid ${buttonBorderColor};border-radius:${buttonRadius}px;}`,
    `${sel} .content-cta__button--secondary{background:transparent;color:${boxText};border-color:${boxText};}`,
  ].join('\n')
}

/**
 * FAQ ตามโหมดของธีม (กดเปิด-ปิด / เปิดตลอด) — ใช้ตอน push และพรีวิวบทความที่ generate ไว้แล้ว
 * บทความที่ generate ก่อนมีโหมดเปิดตลอดไม่มี CSS ของคำถามแบบหัวข้อ → เติมท้าย <style> เดิม (โหมด clean ไม่มี <style> = ธีมเว็บคุมเอง)
 */
/** ใช้ผลสแกนซ้ำ: หน้าตาตามผลสแกนใหม่ แต่รายการอ้างอิงที่ทีมเพิ่มเอง/ดึงจากทั้งเว็บ และโดเมนที่ทีมบล็อกไว้ต้องไม่หาย */
export function mergeScannedDetail(prev: UploadThemeDetail | undefined, scanned: UploadThemeDetail | null): UploadThemeDetail | undefined {
  if (!scanned) return prev
  const team = (prev?.references ?? []).filter((r) => r.from === 'team' || r.from === 'import')
  const blocked = prev?.referencesBlocked ?? []
  // ไฟล์ฟอนต์ที่ทีมวางลิงก์เอง (from:'team') ต้องไม่หายตอนสแกนใหม่
  const teamFaces = (prev?.article?.fontFaces ?? []).filter((f) => f.from === 'team')
  if (!team.length && !blocked.length && !(teamFaces.length && scanned.article)) return scanned
  let out: UploadThemeDetail = scanned
  if (team.length) {
    const teamUrls = new Set(team.map((r) => r.url))
    out = { ...out, references: [...team, ...(scanned.references ?? []).filter((r) => !teamUrls.has(r.url))] }
  }
  if (blocked.length) {
    // เว็บลูกค้าลิงก์ไปเว็บคู่แข่งอยู่ สแกนใหม่จะเจออีก — ทีมบล็อกแล้วต้องไม่กลับเข้าคลัง
    const { references, ...rest } = out
    const kept = (references ?? []).filter((r) => !isReferenceBlocked(r.url, blocked))
    out = { ...rest, ...(kept.length ? { references: kept } : {}), referencesBlocked: blocked }
  }
  if (teamFaces.length && scanned.article) {
    const keep = new Set(teamFaces.map((f) => `${f.family.toLowerCase()}|${f.url}`))
    const fresh = (scanned.article.fontFaces ?? []).filter((f) => !keep.has(`${f.family.toLowerCase()}|${f.url}`))
    out = { ...out, article: { ...scanned.article, fontFaces: [...teamFaces, ...fresh].slice(0, FONT_FACE_MAX) } }
  }
  return out
}

export function applyFaqDisplay(html: string, faq: UploadFaqStyle | undefined): string {
  const out = applyFaqDisplayMarkup(html, faq?.display)
  if (!out.includes(FAQ_OPEN_CLASS) || /\.content-faq__heading\s*[,{]/.test(out)) return out
  const at = out.search(/<\/style>/i)
  if (at === -1) return out
  const detailCss = themeDetailCss({ faq })
  return `${out.slice(0, at)}\n${FAQ_HEADING_CSS}${detailCss ? `\n${detailCss}` : ''}\n${out.slice(at)}`
}

/** CSS เต็มของบทความ Upload Article (ใช้ทั้งตอน generate และพรีวิวสดในหน้า Generate)
 *  cta = ตั้งค่า CTA ของลูกค้า (หลายแบบ) — แบบ "ออกแบบเอง" ได้ CSS เจาะจงของตัวเอง ส่วนโหมดอื่นใช้สีธีมเดียวกันหมด */
export function buildUploadCss(
  theme: UploadTheme,
  cta?: UploadCtaSettings,
  extra?: { articleCta?: ArticleCssOptions['cta'] },
): string {
  const css = buildArticleCss({
    themeColor: theme.theme,
    textColor: theme.text,
    borderColor: theme.border,
    accentColor: theme.accent,
    backgroundColor: theme.background,
    typography: { fontFamily: theme.fontFamily, headingFont: theme.headingFont },
    ...(extra?.articleCta ? { cta: extra.articleCta } : {}),
  })
  const fontImport = googleFontImport([theme.fontFamily, theme.headingFont])
  const detailCss = themeDetailCss(theme.detail)
  const scopedCtaCss = (cta?.items ?? []).map(ctaItemScopedCss).filter(Boolean).join('\n')
  return `${fontImport}${css}\n${UPLOAD_EXTRA_CSS}\n${UPLOAD_CTA_EXTRA_CSS}${scopedCtaCss ? `\n${scopedCtaCss}` : ''}${detailCss ? `\n${detailCss}` : ''}`
}

/** CSS สำหรับวางใน Webflow Site settings > Custom code (Head code) — Webflow ตัด <style> ในบทความทิ้งตอน push
 *  ใช้ CSS เดียวกับพรีวิว (buildUploadCss) แต่เปลี่ยน root `.content-article` เป็น `.w-richtext` ให้ลง Rich Text ของ Webflow
 *  คืนเป็น `<style>…</style>` พร้อมวางทั้งก้อน (@import ฟอนต์อยู่บนสุด) */
function webflowCssBody(theme: UploadTheme, cta?: UploadCtaSettings, extra?: { articleCta?: ArticleCssOptions['cta'] }): string {
  return buildUploadCss(theme, cta, extra).replace(/\.content-article(?![\w-])/g, '.w-richtext')
}

/** แฮช FNV-1a 32-bit (hex) — pure JS ใช้ได้ทั้ง browser + node ไม่พึ่ง node:crypto */
function fnv1a32(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** แฮชเวอร์ชันของ CSS Webflow (คิดจากตัว CSS ล้วน) — ใช้เทียบกับ marker ที่วางในเว็บ */
export function webflowCssHash(
  theme: UploadTheme,
  cta?: UploadCtaSettings,
  extra?: { articleCta?: ArticleCssOptions['cta'] },
): string {
  return fnv1a32(webflowCssBody(theme, cta, extra))
}

export function buildWebflowCustomCss(
  theme: UploadTheme,
  cta?: UploadCtaSettings,
  extra?: { articleCta?: ArticleCssOptions['cta'] },
): string {
  const css = webflowCssBody(theme, cta, extra)
  const hash = fnv1a32(css)
  return `<style data-mars-css="${hash}">\n/* mars-article-css:${hash} */\n${css}\n</style>`
}
