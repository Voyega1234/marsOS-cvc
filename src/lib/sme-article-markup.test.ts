/**
 * SEO SME: ตารางตามมาตรฐาน W3C, bullet ห้ามขึ้นเป็นเลขข้อ, รูปเป็น Image widget ของ Elementor
 * รัน: npx tsx src/lib/sme-article-markup.test.ts
 */
import { readFileSync } from 'fs'
import { MARS_COMPONENT_SPEC, wrapArticleHtml } from './articleComponents'
import { buildProjectArticleCss } from './project-theme'
import { normalizeTablesInHtml } from './upload-article/table-markup'
import { fixBulletListCss } from './upload-article/theme-css'
import { buildElementorData } from './upload-article/wp-push'

let passed = 0
function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error('FAIL: ' + msg)
  passed++
}
const eq = (html: string, want: string, msg: string) => {
  const got = normalizeTablesInHtml(html)
  assert(got === want, `${msg}\n  ได้  ${got}\n  ต้อง ${want}`)
}

const ROWS = '<tr><td>แบบเล็ก</td><td>10</td></tr><tr><td>แบบใหญ่</td><td>20</td></tr>'
const GOOD =
  '<div class="content-table-wrap"><table class="content-table"><thead><tr><th scope="col">รายการ</th><th scope="col">ขนาด</th></tr></thead>' +
  `<tbody>${ROWS}</tbody></table></div>`

eq(`<div class="content-table-wrap"><table class="content-table"><tr><td><strong>รายการ</strong></td><td><strong>ขนาด</strong></td></tr>${ROWS}</table></div>`, GOOD, 'หัวเป็น td ตัวหนา')
eq(`<div class="content-table-wrap"><table class="content-table"><thead><tr><th>รายการ</th><th>ขนาด</th></tr></thead><tbody>${ROWS}</tbody></table></div>`, GOOD, 'th ไม่มี scope')
eq(`<table><tr><th>รายการ</th><th>ขนาด</th></tr>${ROWS}</table>`, GOOD, 'ตารางเปล่า → ใส่คลาสและกรอบกันล้นจอ')
eq(GOOD, GOOD, 'ทำซ้ำได้ผลเดิม')

// นอกตารางต้องเหมือนเดิมทุกตัวอักษร
const around = '<!-- CONVERT_CAKE_SEO_META\nmeta_title: ก <table> ข\n-->\n<style>\n.a>b{content:"<table>"}\n</style>\n<script type="application/ld+json">{"a":"<table><tr><td>x</td></tr></table>"}</script>\n<p>ก &amp; ข<br/>ค</p>\n'
eq(`${around}<table><tr><th>รายการ</th><th>ขนาด</th></tr>${ROWS}</table>\n<p>ท้าย</p>`, `${around}${GOOD}\n<p>ท้าย</p>`, 'comment/style/schema ไม่ถูกแตะ')
const nested = `<table class="x"><tr><td><table><tr><th>ก</th></tr><tr><td>ข</td></tr></table></td></tr><tr><td>ค</td></tr></table>`
eq(nested, nested, 'ตารางซ้อนไม่แตะ')
const open = '<p>ก</p><table><tr><td>ไม่ปิดแท็ก</td></tr>'
eq(open, open, 'แท็กไม่ปิดไม่แตะ')
const own = normalizeTablesInHtml(`<table class="price"><tr><th>รายการ</th><th>ขนาด</th></tr>${ROWS}</table>`)
assert(own.startsWith('<table class="price"><thead>') && own.includes('scope="col"'), 'ตารางที่มีคลาสของตัวเอง: จัดโครง แต่คงหน้าตาเดิม ' + own)
eq(`${GOOD}<p>คั่น</p>${GOOD}`, `${GOOD}<p>คั่น</p>${GOOD}`, 'หลายตาราง')

// คำสั่งที่ส่งให้ AI
assert(/<thead><tr><th scope="col">/.test(MARS_COMPONENT_SPEC) && /<tbody><tr><td>/.test(MARS_COMPONENT_SPEC), 'spec บอกโครงตาราง W3C')
assert(/<ul>/.test(MARS_COMPONENT_SPEC) && /ห้ามเปลี่ยน bullet เป็นเลขข้อ/.test(MARS_COMPONENT_SPEC), 'spec ห้ามเปลี่ยน bullet เป็นเลขข้อ')

// ธีมที่สแกนไว้ก่อนแก้เก็บ decimal ไว้ — CSS ของ SME ต้องเป็นจุด
const css = buildProjectArticleCss({ themeColors: JSON.stringify({ detail: { article: { li: { listStyle: 'decimal' } } } }) })
assert(/\.content-article ul[^{\n]*\{list-style-type:disc;/.test(css), 'CSS bullet เป็นจุด')
assert(!/\.content-article ul[^{]*\{[^}]*decimal/.test(css), 'ไม่มี ul เป็น decimal')
const old = wrapArticleHtml('<ul><li>ก</li></ul>', '.content-article ul{list-style-type:decimal;}\n.content-article ol{list-style-type:decimal;}')
assert(fixBulletListCss(old).includes('.content-article ul{list-style-type:disc;}') && fixBulletListCss(old).includes('.content-article ol{list-style-type:decimal;}'), 'บทความเก่าแก้ตอน push, ol คงเลข')

// push แบบ Elementor: รูปประกอบของ SME เป็น Image widget, ตาราง/bullet อยู่ครบ
const article = wrapArticleHtml(
  `<p>เปิดเรื่อง</p><h2>หัวข้อ</h2><ul><li>ก</li><li>ข</li></ul>\n<figure class="content-figure">\n  <img src="https://example.com/a.webp" alt="รูป ก" />\n</figure>\n${GOOD}<p>จบ</p>`, css)
const data = JSON.stringify(JSON.parse(buildElementorData(article)))
type W = { widgetType?: string; settings?: Record<string, unknown>; elements?: W[] }
const widgets: W[] = []
const walk = (els: W[]) => els.forEach((w) => { if (w.widgetType) widgets.push(w); walk(w.elements ?? []) })
walk(JSON.parse(data))
const images = widgets.filter((w) => w.widgetType === 'image')
assert(images.length === 1, 'มี Image widget 1 ตัว')
assert((images[0].settings?.image as { url: string; alt: string }).url === 'https://example.com/a.webp', 'ลิงก์รูปถูก')
const text = widgets.map((w) => String(w.settings?.editor ?? w.settings?.html ?? '')).join('\n')
assert(!text.includes('a.webp'), 'รูปไม่อยู่ใน Text Editor')
assert(text.includes('<th scope="col">รายการ</th>') && text.includes('<ul><li>ก</li><li>ข</li></ul>'), 'ตารางและ bullet อยู่ครบ')

// ทุกทางที่บันทึก/ส่งบทความ SME ต้องผ่านตัวจัดตาราง
for (const file of ['src/app/api/article/write/route.ts', 'src/app/api/push/publish/route.ts', 'src/services/ai/services/ArticleAuditService.ts']) {
  assert(/normalizeTablesInHtml\(/.test(readFileSync(file, 'utf8')), `${file} เรียก normalizeTablesInHtml`)
}
assert(/fixBulletListCss\(/.test(readFileSync('src/app/api/push/publish/route.ts', 'utf8')), 'publish แก้ CSS bullet ของบทความเก่า')

console.log(`sme-article-markup: ${passed} passed`)
