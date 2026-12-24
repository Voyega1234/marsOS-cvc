// รูปในบทความ → Image widget ของ Elementor (ทีมย่อ/ขยาย/จัดวางใน Elementor ได้)
// รับเฉพาะกล่องที่มีรูปเดียวล้วน ๆ — อะไรที่ Image widget เก็บไม่ครบคืน null แล้วอยู่ใน Text Editor แบบเดิม
import { parse, type HTMLElement } from 'node-html-parser'

export interface ElementorImage {
  settings: Record<string, unknown>
  /** CSS สำรอง (ต่อท้าย selector ของ widget) — ไฟล์ CSS ของ Elementor อาจยังเป็นชุดก่อน Re-push */
  css: { img?: string; box?: string; link?: string }
}

const INLINE_CAPTION = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 'span', 'br', 'small', 'sup', 'sub'])
const IMG_STYLES = new Set(['display', 'width', 'height', 'margin', 'margin-left', 'margin-right', 'max-width'])
const LINK_ATTRS = new Set(['href', 'target', 'rel'])
const BOX_ATTRS = /^(?:class|id|style|data-[\w-]+)$/
// คลาสที่ WordPress ใส่ให้เอง ทิ้งได้ — คลาสอื่นอาจมี CSS ของเว็บผูกอยู่
const PLAIN_IMG_CLASS = /^(?:aligncenter|alignnone|wp-image-\d+|(?:size|attachment)-[\w-]+)$/
const tagOf = (el: HTMLElement) => (el.tagName || '').toLowerCase()

/**
 * รีเซ็ตของ .mars-article ตัด margin ของ widget ทิ้ง — คืนช่องไฟเท่าเดิม: .content-figure 2.2em, <p>/<figure> เปล่าเท่าย่อหน้า
 * คำบรรยายสืบทอดสี/ฟอนต์จากบทความ (ค่า global ของ Elementor จะทับ) ขนาดตัวอักษรคุมด้วย figcaption ของบทความ
 */
export const IMAGE_SPACING_CSS =
  '.mars-article .elementor-widget.mars-image,.mars-article .elementor-widget.mars-image:not(:last-child)' +
  '{margin:0 0 1.2em!important;margin-block:0 1.2em!important}' +
  '.mars-article .elementor-widget.mars-image.content-figure,.mars-article .elementor-widget.mars-image.content-figure:not(:last-child)' +
  '{margin:2.2em 0!important;margin-block:2.2em!important}' +
  '.mars-article .mars-image .widget-image-caption{color:inherit;font-family:inherit;font-weight:inherit;font-style:inherit;line-height:inherit;letter-spacing:inherit}'

function styleOf(el: HTMLElement): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of (el.getAttribute('style') || '').split(';')) {
    const at = part.indexOf(':')
    if (at > 0) out.set(part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim().toLowerCase())
  }
  return out
}

const attrsOf = (el: HTMLElement) => Object.keys(el.attributes).map((k) => k.toLowerCase())

/** มีข้อความปนอยู่ข้างรูป */
const looseText = (el: HTMLElement) => el.childNodes.some((n) => n.nodeType === 3 && n.text.replace(/[\s\u00a0]+/g, ''))

type Align = 'start' | 'center' | 'end'
const TEXT_ALIGN: Record<string, Align> = { left: 'start', start: 'start', center: 'center', right: 'end', end: 'end' }

export function elementorImage(html: string): ElementorImage | null {
  if (!/<img\b/i.test(html)) return null
  const roots = parse(html).children
  if (roots.length !== 1) return null
  const box = roots[0]
  const boxClasses = (box.getAttribute('class') || '').split(/\s+/).filter(Boolean)
  if (!['figure', 'p'].includes(tagOf(box)) && !(tagOf(box) === 'div' && boxClasses.includes('content-figure'))) return null
  if (box.querySelectorAll('img').length !== 1 || looseText(box)) return null
  if (attrsOf(box).some((k) => !BOX_ATTRS.test(k))) return null
  const boxStyle = styleOf(box)
  if (Array.from(boxStyle.keys()).some((k) => k !== 'text-align')) return null

  const caption = box.children.find((c) => tagOf(c) === 'figcaption')
  const content = box.children.filter((c) => c !== caption)
  // Image widget วางคำบรรยายใต้รูปเสมอ
  if (content.length !== 1 || (caption && box.children[0] === caption)) return null
  if (caption && attrsOf(caption).some((k) => k !== 'class')) return null
  if (caption?.querySelectorAll('*').some((el) => !INLINE_CAPTION.has(tagOf(el)))) return null
  const link = tagOf(content[0]) === 'a' ? content[0] : null
  if (link && (link.children.length !== 1 || looseText(link))) return null
  const img = link ? link.children[0] : content[0]
  if (tagOf(img) !== 'img') return null

  const src = (img.getAttribute('src') || '').trim()
  if (!/^https?:\/\//i.test(src)) return null
  const imgClasses = (img.getAttribute('class') || '').split(/\s+/).filter(Boolean)
  if (img.getAttribute('id') || imgClasses.some((c) => !PLAIN_IMG_CLASS.test(c))) return null
  if (boxClasses.some((c) => c === 'alignleft' || c === 'alignright')) return null
  const style = styleOf(img)
  if (Array.from(style.keys()).some((k) => !IMG_STYLES.has(k))) return null
  if (style.has('height') && style.get('height') !== 'auto') return null
  if (style.has('max-width') && style.get('max-width') !== '100%') return null

  const margin = (style.get('margin') || '').split(/\s+/).filter(Boolean)
  if (margin.length > 2) return null
  const side = margin[1] ?? margin[0]
  const left = style.get('margin-left') ?? side
  const right = style.get('margin-right') ?? side
  if ([margin[0], left, right].some((v) => v !== undefined && v !== 'auto' && !/^0(?:px)?$/.test(v))) return null

  const settings: Record<string, unknown> = {
    image: { url: src, id: '', alt: img.getAttribute('alt') || '', source: 'url' },
    image_size: 'full',
    _css_classes: [...boxClasses, 'mars-image'].join(' '),
  }
  const css: ElementorImage['css'] = {}

  // ไม่ระบุ = ชิดซ้ายตามย่อหน้า (ค่าเริ่มต้นของ Elementor คือกึ่งกลาง)
  let align: Align = 'start'
  if (left === 'auto') align = right === 'auto' ? 'center' : 'end'
  else if (right === 'auto') align = 'start'
  else if (boxStyle.has('text-align')) align = TEXT_ALIGN[boxStyle.get('text-align') || ''] || 'start'
  else if (imgClasses.includes('aligncenter') || boxClasses.includes('content-figure')) align = 'center'
  settings.align = align
  if (align !== 'center') css.box = `text-align:${align}`

  const widthText = style.get('width') || (/^\d+$/.test(img.getAttribute('width') || '') ? `${img.getAttribute('width')}px` : '')
  if (widthText && widthText !== 'auto') {
    const m = /^(\d+(?:\.\d+)?)(%|px)$/.exec(widthText)
    if (!m || !Number(m[1])) return null
    settings.width = { unit: m[2], size: Number(m[1]), sizes: [] }
    css.img = `width:${m[1]}${m[2]}`
  }

  if (caption && caption.innerHTML.trim()) {
    settings.caption_source = 'custom'
    settings.caption = caption.innerHTML.trim()
  }
  if (link) {
    const rel = (link.getAttribute('rel') || '').toLowerCase().split(/\s+/).filter(Boolean)
    const target = link.getAttribute('target') || ''
    const href = (link.getAttribute('href') || '').trim()
    if (!href || attrsOf(link).some((k) => !LINK_ATTRS.has(k))) return null
    if (rel.some((r) => !['noopener', 'nofollow'].includes(r)) || !['', '_self', '_blank'].includes(target)) return null
    settings.link_to = 'custom'
    settings.link = { url: href, is_external: target === '_blank' ? 'on' : '', nofollow: rel.includes('nofollow') ? 'on' : '', custom_attributes: '' }
    // <a> ของ Elementor เป็น inline-block — % ต้องคิดจากความกว้างบทความ ไม่ใช่จากลิงก์
    if (widthText.endsWith('%')) css.link = 'display:block'
  }
  const id = box.getAttribute('id')
  if (id) settings._element_id = id
  return { settings, css }
}
