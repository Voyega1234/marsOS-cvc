/**
 * bullet ในไฟล์ต้นฉบับต้องเป็น <ul> เสมอ ห้ามกลายเป็นเลขข้อ — และเลขข้อจริงต้องนับตามเดิม
 * รัน: npx tsx src/lib/upload-article/import-bullets.test.ts
 */
import JSZip from 'jszip'
import { importFromFile, importFromMarkdown, importFromText } from './import-source'
import * as themeCss from './theme-css'

let passed = 0
let failed = 0
function assert(cond: unknown, msg: string) {
  if (cond) passed++
  else {
    failed++
    console.error('FAIL: ' + msg)
  }
}
const flat = (html: string) => html.replace(/\s*\n\s*/g, '')

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
async function docx(numbering: string, numId = '1'): Promise<Buffer> {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>')
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  zip.file('word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>')
  const item = (t: string) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`
  zip.file('word/document.xml', `<w:document ${W}><w:body>${item('หนึ่ง')}${item('สอง')}</w:body></w:document>`)
  zip.file('word/numbering.xml', `<w:numbering ${W}>${numbering}</w:numbering>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}
const level = (fmt: string, text: string) => `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/></w:lvl>`
const list = (lvl: string, inNum = '') => `<w:abstractNum w:abstractNumId="0">${lvl}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/>${inNum}</w:num>`
const UL = '<ul><li>หนึ่ง</li><li>สอง</li></ul>'
const OL = '<ol><li>หนึ่ง</li><li>สอง</li></ol>'

async function main() {
  const word = async (numbering: string, want: string, msg: string) => {
    const got = flat((await importFromFile('a.docx', await docx(numbering))).html)
    assert(got.includes(want), `docx ${msg}: ${got}`)
  }
  await word(list(level('bullet', '•')), UL, 'bullet ปกติ')
  await word(list(level('decimal', '%1.')), OL, 'เลขข้อจริงยังเป็นเลขข้อ')
  await word(list(level('none', '')), UL, 'numFmt none')
  await word(list(level('decimal', '•')), UL, 'lvlText เป็นจุด ไม่มีตัวเลข')
  await word(list(level('decimal', '%1.'), `<w:lvlOverride w:ilvl="0">${level('bullet', '•')}</w:lvlOverride>`), UL, 'แก้เป็นจุดผ่าน lvlOverride')
  await word(list(level('bullet', '•'), `<w:lvlOverride w:ilvl="0">${level('decimal', '%1.')}</w:lvlOverride>`), OL, 'แก้เป็นเลขข้อผ่าน lvlOverride')
  await word(list(level('decimal', '%1.'), '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>'), OL, 'startOverride อย่างเดียวไม่กระทบ')

  const txt = (s: string) => flat(importFromText(s).html)
  const md = (s: string) => flat(importFromMarkdown(s).html)
  assert(txt('หัวเรื่อง\n\nมีดังนี้\n• หนึ่ง\n•สอง\nปิดท้าย').includes(`<p>มีดังนี้</p>${UL}<p>ปิดท้าย</p>`), 'txt ประโยคนำ + bullet: ' + txt('หัวเรื่อง\n\nมีดังนี้\n• หนึ่ง\n•สอง\nปิดท้าย'))
  assert(txt('หัวเรื่อง\n\n▪ หนึ่ง\n● สอง').includes(UL), 'txt จุดแบบอื่น')
  assert(txt('หัวเรื่อง\n\n3. หนึ่ง\n4. สอง').includes('<ol start="3">'), 'txt เลขข้อนับต่อ')
  assert(txt('หัวเรื่อง\n\n1. หนึ่ง\n2. สอง').includes(OL), 'txt เลขข้อปกติ')
  assert(txt('หัวเรื่อง\n\n-5 องศา\nบรรทัดสอง').includes('<p>-5 องศา<br>บรรทัดสอง</p>'), 'txt เลขติดลบไม่ใช่ bullet')
  assert(md('# หัวเรื่อง\n\nมีดังนี้\n• หนึ่ง\n• สอง').includes(`<p>มีดังนี้</p>${UL}`), 'md จุดกลม: ' + md('# หัวเรื่อง\n\nมีดังนี้\n• หนึ่ง\n• สอง'))
  assert(md('# หัวเรื่อง\n\n- หนึ่ง\n- สอง').includes(UL), 'md ขีด')
  assert(md('# หัวเรื่อง\n\n2. หนึ่ง\n3. สอง').includes('<ol start="2">'), 'md เลขข้อนับต่อ')
  assert(md('# หัวเรื่อง\n\n**หนา** ข้อความ').includes('<p><strong>หนา</strong> ข้อความ</p>'), 'md ตัวหนาต้นบรรทัดไม่ใช่ bullet')

  // บทความที่ Generate ไว้ก่อนแก้ — CSS ใน HTML ที่เก็บไว้
  const fix = themeCss.fixBulletListCss
  const SKIP = ':not(:is(.content-cta,.content-toc) *)'
  const old = `<style>.content-article ul${SKIP}{list-style-type:decimal;}.content-article ol${SKIP}{list-style-type:decimal;}.content-toc ul{list-style-type:decimal;}</style>`
  assert(fix?.(old) === old.replace('decimal', 'disc'), 'แก้เฉพาะ <ul> ของเนื้อหา: ' + fix?.(old))
  // กฎจริงที่ระบบเขียน — ถ้ารูปแบบใน theme-css เปลี่ยน ตัวแก้ต้องยังจับได้
  const real = themeCss.themeDetailCss({ article: { li: { listStyle: 'disc' } } } as Parameters<typeof themeCss.themeDetailCss>[0])
  assert(/\.content-article ul[^{]*\{list-style-type:disc;\}/.test(real), 'ธีมเขียนกฎ <ul>: ' + real)
  assert(fix?.(real.replace('list-style-type:disc;', 'list-style-type:decimal;')) === real, 'จับกฎจริงของระบบได้')
}

main().then(() => {
  console.log(`import-bullets: ${passed} passed, ${failed} failed`)
  if (failed) process.exit(1)
})
