// Word บอกชนิดลิสต์ไว้ใน word/numbering.xml — mammoth ถือว่าทุกแบบที่ไม่ใช่ numFmt="bullet" เป็น <ol>
// ลิสต์ที่ Word ไม่ได้แสดงตัวเลข (numFmt="none" หรือ lvlText ไม่มี %1) และลิสต์ที่แก้เป็นจุดผ่าน lvlOverride จึงกลายเป็น 1 2 3
// แก้ไฟล์ในหน่วยความจำก่อนส่งให้ mammoth — ตัวเนื้อหาเอกสารไม่ถูกแตะ

const LEVEL_RE = /<w:lvl\s[^>]*>[\s\S]*?<\/w:lvl>/g
const levelIndex = (lvl: string) => /^<w:lvl\s[^>]*w:ilvl="(\d+)"/.exec(lvl)?.[1]

/** ระดับนี้ Word แสดงโดยไม่มีตัวเลข */
function hasNoNumber(lvl: string): boolean {
  if (/<w:numFmt\s[^>]*w:val="none"/.test(lvl)) return true
  const text = /<w:lvlText(?:\s[^>]*?)?\sw:val="([^"]*)"/.exec(lvl)
  return !!text && !/%\d/.test(text[1])
}

function asBullet(lvl: string): string {
  if (!hasNoNumber(lvl)) return lvl
  return /<w:numFmt\b[^>]*>/.test(lvl)
    ? lvl.replace(/<w:numFmt\b[^>]*>/, (tag) => (tag.endsWith('/>') ? '<w:numFmt w:val="bullet"/>' : '<w:numFmt w:val="bullet">'))
    : lvl.replace(/^<w:lvl\s[^>]*>/, (open) => `${open}<w:numFmt w:val="bullet"/>`)
}

export function fixBulletNumbering(xml: string): string {
  const abstracts = new Map<string, string>()
  for (const [block] of Array.from(xml.matchAll(/<w:abstractNum\s[^>]*>[\s\S]*?<\/w:abstractNum>/g))) {
    const id = /w:abstractNumId="([^"]+)"/.exec(block)?.[1]
    if (id) abstracts.set(id, block)
  }
  // mammoth ไม่อ่าน <w:lvlOverride><w:lvl> — ทำสำเนา abstractNum ที่ใส่ระดับซึ่งถูกแก้แล้วให้รายการนั้น
  const added: string[] = []
  let out = xml.replace(/<w:num\s[^>]*>[\s\S]*?<\/w:num>/g, (num) => {
    const overrides = new Map<string, string>()
    for (const [lvl] of Array.from(num.matchAll(LEVEL_RE))) {
      const at = levelIndex(lvl)
      if (at) overrides.set(at, lvl)
    }
    const ref = /<w:abstractNumId\s[^>]*w:val="([^"]+)"/.exec(num)?.[1]
    const base = ref ? abstracts.get(ref) : undefined
    if (!overrides.size || !base) return num
    const id = `mars${added.length}`
    const kept = base.replace(LEVEL_RE, (lvl) => {
      const at = levelIndex(lvl)
      const own = at ? overrides.get(at) : undefined
      if (at) overrides.delete(at)
      return own ?? lvl
    })
    added.push(
      kept
        .replace(/w:abstractNumId="[^"]+"/, `w:abstractNumId="${id}"`)
        .replace('</w:abstractNum>', () => `${Array.from(overrides.values()).join('')}</w:abstractNum>`),
    )
    return num.replace(/(<w:abstractNumId\s[^>]*w:val=")[^"]+/, (_m, head: string) => head + id)
  })
  if (added.length) out = out.replace('</w:numbering>', () => `${added.join('')}</w:numbering>`)
  return out.replace(LEVEL_RE, asBullet)
}

/** คืน buffer เดิมเมื่อไม่มีอะไรต้องแก้ หรืออ่าน zip ไม่ได้ (ปล่อยให้ mammoth รายงาน error เอง) */
export async function fixDocxBullets(buffer: Buffer): Promise<Buffer> {
  try {
    const { default: JSZip } = await import('jszip')
    const zip = await JSZip.loadAsync(buffer)
    const file = zip.file('word/numbering.xml')
    if (!file) return buffer
    const xml = await file.async('string')
    const fixed = fixBulletNumbering(xml)
    if (fixed === xml) return buffer
    zip.file('word/numbering.xml', fixed)
    return await zip.generateAsync({ type: 'nodebuffer' })
  } catch {
    return buffer
  }
}
