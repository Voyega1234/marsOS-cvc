/**
 * ตารางตามมาตรฐาน W3C: แถวหัวเป็น <thead><tr><th scope="col"> แถวข้อมูลเป็น <tbody><tr><td> — screen reader อ่านชื่อคอลัมน์คู่ข้อมูลได้
 * รัน: npx tsx src/lib/upload-article/table-markup.test.ts
 */
import { parse } from 'node-html-parser'
import { normalizeTable } from './table-markup'
import { buildUploadArticleHtml } from './build-html'
import { cleanSemanticHtml } from './clean-html'
import { DEFAULT_UPLOAD_THEME } from './types'

let passed = 0
function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error('FAIL: ' + msg)
  passed++
}
const norm = (html: string) => {
  const doc = parse(html)
  normalizeTable(doc.querySelector('table')!)
  return doc.toString()
}
const eq = (html: string, want: string, msg: string) => {
  const got = norm(html)
  assert(got === want, `${msg}\n  ได้  ${got}\n  ต้อง ${want}`)
}

const WANT =
  '<table><thead><tr><th scope="col">รายการ</th><th scope="col">ขนาด</th></tr></thead>' +
  '<tbody><tr><td>แบบเล็ก</td><td>10</td></tr><tr><td>แบบใหญ่</td><td>20</td></tr></tbody></table>'

eq(
  '<table><tbody><tr><td><p><strong>รายการ</strong></p></td><td><p><strong>ขนาด</strong></p></td></tr>' +
    '<tr><td><p>แบบเล็ก</p></td><td><p>10</p></td></tr><tr><td><p>แบบใหญ่</p></td><td><p>20</p></td></tr></tbody></table>',
  WANT, 'แถวแรกตัวหนาใน td → th')
eq(
  '<table><thead><tr><th><p><strong>รายการ</strong></p></th><th><p><strong>ขนาด</strong></p></th></tr>' +
    '<tr><th><p>แบบเล็ก</p></th><th><p>10</p></th></tr><tr><th><p>แบบใหญ่</p></th><th><p>20</p></th></tr></thead></table>',
  WANT, 'Word ตั้งทุกแถวเป็นหัวตาราง → เหลือแถวแรก')
eq('<table><tr><td><b>รายการ</b></td><td><b>ขนาด</b></td></tr><tr><td>แบบเล็ก</td><td>10</td></tr><tr><td>แบบใหญ่</td><td>20</td></tr></table>', WANT, 'ไม่มี tbody')
eq(WANT, WANT, 'ทำซ้ำได้ผลเดิม')

const two = '<table><thead><tr><th>ก</th><th>ข</th></tr><tr><th>ค</th><th>ง</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'
assert(norm(two).includes('<th scope="col">ค</th>') && (norm(two).match(/<td>/g) || []).length === 2, 'หัวตาราง 2 แถวของจริงคงไว้')

const rowHead = norm('<table><thead><tr><th>ก</th><th>ข</th></tr></thead><tbody><tr><th>แถว</th><td>1</td></tr></tbody></table>')
assert(rowHead.includes('<th scope="row">แถว</th><td>1</td>'), 'th หน้าแถวข้อมูล = scope="row"')

const plain = '<table><tbody><tr><td>ราคา</td><td>500</td></tr><tr><td>เวลา</td><td>1 ชั่วโมง</td></tr></tbody></table>'
eq(plain, plain, 'ไม่มีแถวหัวที่ชัดเจน = ไม่เดา')

const rich = norm('<table><tr><td><strong>ก</strong></td><td><strong>ข</strong></td></tr><tr><td><p>ย่อหน้า 1</p><p>ย่อหน้า 2</p></td><td><p><strong>หนา</strong> <a href="https://example.com">ลิงก์</a></p><ul><li>x</li></ul></td></tr></table>')
assert(rich.includes('<td><p>ย่อหน้า 1</p><p>ย่อหน้า 2</p></td>'), 'หลายย่อหน้าในช่องคงไว้')
assert(rich.includes('<strong>หนา</strong> <a href="https://example.com">ลิงก์</a>') && rich.includes('<ul><li>x</li></ul>'), 'ตัวหนา/ลิงก์/ลิสต์ในแถวข้อมูลไม่หาย')

const links = norm('<table><tr><td><p><strong><a href="https://example.com">ก</a></strong></p></td><td><p><strong>ข</strong></p><p><strong>(บาท)</strong></p></td></tr><tr><td>1</td><td>2</td></tr></table>')
assert(links.includes('<th scope="col"><a href="https://example.com">ก</a></th><th scope="col">ข<br>(บาท)</th>'), 'ลิงก์และหลายบรรทัดในหัวตารางไม่หาย: ' + links)

const span = norm('<table><tr><td colspan="2"><strong>ก</strong></td></tr><tr><td>1</td><td>2</td></tr></table>')
assert(span.includes('<th colspan="2" scope="colgroup">ก</th>'), 'หัวที่รวมคอลัมน์ = scope="colgroup": ' + span)
const rowspan = '<table><tr><td rowspan="2"><strong>ก</strong></td><td><strong>ข</strong></td></tr><tr><td>2</td></tr></table>'
eq(rowspan, rowspan, 'หัวที่รวมข้ามแถวลงไปถึงข้อมูล = ไม่แตะ (แยก thead แล้วตารางเพี้ยน)')
const single = '<table><tr><td><strong>กล่องข้อความ</strong></td></tr></table>'
eq(single, single, 'ตารางแถวเดียว = ไม่แตะ')

// ── โครงที่ต้นฉบับบอกไว้แล้ว ──
const tdHead = norm('<table><thead><tr><td>ก</td><td>ข</td></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>')
assert(tdHead.includes('<thead><tr><th scope="col">ก</th><th scope="col">ข</th></tr></thead>'), 'thead ที่ใช้ td = หัวตาราง: ' + tdHead)
const group = norm('<table><thead><tr><th>ก</th><th>ข</th></tr></thead><tbody><tr><th colspan="2">กลุ่ม</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>')
assert(group.includes('</thead><tbody><tr><td colspan="2">กลุ่ม</td></tr>'), 'แถวกลุ่มใต้ thead อยู่ใน tbody: ' + group)
const corner = norm('<table><tr><td></td><td><strong>ก</strong></td><td><strong>ข</strong></td></tr><tr><td>x</td><td>1</td><td>2</td></tr></table>')
assert(corner.includes('<thead><tr><th scope="col"></th><th scope="col">ก</th>'), 'ช่องมุมซ้ายบนว่าง = ยังเป็นแถวหัว: ' + corner)
const rowLabels = '<table><tr><th>ราคา</th><td></td></tr><tr><th>เวลา</th><td>1</td></tr></table>'
eq(rowLabels, rowLabels, 'หัวแถวแนวตั้งที่ช่องข้อมูลว่าง ไม่ใช่หัวคอลัมน์')
const title = norm('<table><tr><td colspan="2"><strong>ชื่อตาราง</strong></td></tr><tr><td><strong>ก</strong></td><td><strong>ข</strong></td></tr><tr><td>1</td><td>2</td></tr></table>')
assert(title.includes('<th colspan="2" scope="colgroup">ชื่อตาราง</th></tr><tr><th scope="col">ก</th><th scope="col">ข</th></tr></thead>'), 'แถวชื่อตาราง + แถวหัว: ' + title)

// ── เนื้อหาต้องไม่หาย ──
const body = '<tr><td><strong>ก</strong></td><td><strong>ข</strong></td></tr><tr><td>1</td><td>2</td></tr>'
const loose = norm(`<table>คำบรรยาย<p>บรรทัดสอง</p><tbody>${body}</tbody></table>`)
assert(loose.startsWith('<table><caption>คำบรรยาย<br>บรรทัดสอง</caption><thead>'), 'ข้อความที่หลุดในตาราง = caption: ' + loose)
const cap = norm(`<table><caption>ชื่อ</caption>${body}</table>`)
assert(cap.startsWith('<table><caption>ชื่อ</caption><thead>'), 'caption เดิมคงไว้: ' + cap)
const foot = norm(`<table><tbody>${body}</tbody><tfoot><tr><td>รวม</td><td>3</td></tr></tfoot></table>`)
assert(foot.endsWith('</tbody><tfoot><tr><td>รวม</td><td>3</td></tr></tfoot></table>'), 'tfoot คงไว้ท้ายตาราง: ' + foot)
const br = norm('<table><tr><th>ก<p>(บาท)</p></th><th>ข</th></tr><tr><td>1</td><td>2</td></tr></table>')
assert(br.includes('<th scope="col">ก<br>(บาท)</th>'), 'ข้อความ + ย่อหน้าในหัวตารางไม่ติดกัน: ' + br)
const pic = norm(`<table>${body}<tr><td><p><img src="https://example.com/a.jpg" alt=""></p></td><td>2</td></tr></table>`)
assert(pic.includes('<td><p><img src="https://example.com/a.jpg" alt=""></p></td>'), 'รูปในช่องยังมี <p> ครอบ: ' + pic)

// ── ขั้น import ──
const imported = cleanSemanticHtml('<table class="x"><caption>ชื่อ</caption><thead><tr><th colspan="2" style="color:red">ก</th></tr></thead><tbody><tr><td rowspan="1">1</td><td colspan="9999">2</td></tr></tbody><tfoot><tr><td>3</td><td>4</td></tr></tfoot></table>')
assert(imported.includes('<caption>ชื่อ</caption>') && imported.includes('<th colspan="2">ก</th>') && imported.includes('<tfoot>'), 'import คง caption/colspan/tfoot: ' + imported)
assert(!/style=|class=|9999|rowspan/.test(imported), 'import ยังตัด attribute อื่น: ' + imported)

for (const mode of ['html', 'text'] as const) {
  const { html } = buildUploadArticleHtml({
    sourceHtml: '<h1>ชื่อ</h1><p>เปิดเรื่อง</p><table><tbody><tr><td><p><strong>รายการ</strong></p></td><td><p><strong>ขนาด</strong></p></td></tr><tr><td><p>แบบเล็ก</p></td><td><p>10</p></td></tr><tr><td><p>แบบใหญ่</p></td><td><p>20</p></td></tr></tbody></table>',
    mode, theme: DEFAULT_UPLOAD_THEME, site: { name: 'S', url: 'https://example.com', language: 'th' }, meta: { title: 'ชื่อ' },
  } as Parameters<typeof buildUploadArticleHtml>[0])
  assert(html.includes(WANT.slice('<table>'.length)), `ผ่าน Generate โหมด ${mode}`)
}
console.log(`table-markup: ${passed} passed`)
