// ตารางตามมาตรฐาน W3C (https://www.w3schools.com/html/html_tables.asp)
// แถวหัว = <thead><tr><th scope="col">, แถวข้อมูล = <tbody><tr><td> — screen reader อ่านชื่อคอลัมน์คู่กับข้อมูลได้
// Word/Google Docs ส่งมา 2 แบบที่ผิด: หัวตารางเป็น <td><strong> หรือทุกแถวเป็น <th> (ตั้ง "ทำซ้ำแถวหัว" ไว้ทั้งตาราง)
import type { HTMLElement } from 'node-html-parser'

const tagOf = (el: HTMLElement) => (el.tagName || '').toLowerCase()
const childTags = (el: HTMLElement, tags: string[]) => el.children.filter((c) => tags.includes(tagOf(c)))
const cellsOf = (row: HTMLElement) => childTags(row, ['th', 'td'])
const textOf = (el: HTMLElement) => el.text.replace(/[\s\u00a0\u200b]+/g, '')
const spanOf = (cell: HTMLElement, name: string) => Number(cell.getAttribute(name)) || 1

/** ทุกตัวอักษรในช่องเป็นตัวหนา */
function allBold(cell: HTMLElement): boolean {
  const bold = cell.querySelectorAll('strong,b').filter((el) => {
    for (let up = el.parentNode; up && up !== cell; up = up.parentNode) if (['strong', 'b'].includes(tagOf(up))) return false
    return true
  })
  return bold.map(textOf).join('') === textOf(cell)
}

/** แถวที่ทุกช่องเป็น <th> ตัวหนา หรือช่องว่าง (มุมซ้ายบน) — ช่องแรกช่องเดียวที่มีข้อความ = หัวแถว ไม่ใช่หัวคอลัมน์ */
function looksLikeHeader(row: HTMLElement): boolean {
  const cells = cellsOf(row)
  return cells.some((c, i) => (i > 0 || cells.length === 1) && textOf(c)) && cells.every((c) => tagOf(c) === 'th' || allBold(c))
}

/** จำนวนแถวหัวตาราง — 0 = ต้นฉบับไม่ได้บอกว่าแถวไหนเป็นหัว (ไม่เดา) */
function headerRowCount(rows: HTMLElement[], marked: number): number {
  // <thead> ของต้นฉบับคือเส้นแบ่ง — ยกเว้นทุกแถวอยู่ใน <thead> (Word ตั้ง "ทำซ้ำแถวหัว" ไว้ทั้งตาราง)
  if (marked) return marked < rows.length ? marked : 1
  const isTh = (row: HTMLElement) => cellsOf(row).length > 0 && cellsOf(row).every((c) => tagOf(c) === 'th')
  const lead = rows.findIndex((r) => !isTh(r))
  if (lead > 0) return lead
  if (lead < 0) return 1
  // แถวชื่อตารางที่รวมทุกช่อง ตามด้วยแถวหัวคอลัมน์
  const first = cellsOf(rows[0])
  const title = first.length === 1 && spanOf(first[0], 'colspan') > 1 && !!textOf(first[0]) && looksLikeHeader(rows[0])
  if (title && rows.length > 2 && cellsOf(rows[1]).length > 1 && looksLikeHeader(rows[1])) return 2
  return looksLikeHeader(rows[0]) ? 1 : 0
}

/** <p> ในหัวตาราง → ขึ้นบรรทัดด้วย <br>, ตัวหนาตัดทิ้ง (<th> หนาอยู่แล้ว) */
function headerInner(cell: HTMLElement): string {
  return cell.innerHTML
    .replace(/<\/?(?:strong|b)(?:\s[^>]*)?>/gi, '')
    .replace(/(?:\s*<\/?p(?:\s[^>]*)?>\s*)+/gi, '<br>')
    .replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/gi, '')
}

/** ช่องที่มี <p> ตัวเดียวครอบทั้งช่อง → เอา <p> ออก */
function dataInner(cell: HTMLElement): string {
  const [only] = cell.children
  const single = cell.children.length === 1 && tagOf(only) === 'p' && !only.querySelector('img') && textOf(only) === textOf(cell)
  return single ? only.innerHTML.trim() : cell.innerHTML
}

function cellHtml(cell: HTMLElement, tag: 'th' | 'td', scope: string, inner: string): string {
  const attrs = cell.rawAttrs.replace(/(?:^|\s)scope\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi, '').trim()
  return `<${tag}${attrs ? ` ${attrs}` : ''}${scope ? ` scope="${scope}"` : ''}>${inner}</${tag}>`
}

const rowHtml = (row: HTMLElement, cells: string[]) => `<tr${row.rawAttrs ? ` ${row.rawAttrs.trim()}` : ''}>${cells.join('')}</tr>`

/** ข้อความที่หลุดอยู่ในตารางแต่ไม่ได้อยู่ในช่องไหน (คำบรรยายจาก Word/เว็บ) — ห้ามหาย */
function looseInner(table: HTMLElement): string {
  const out: string[] = []
  const collect = (el: HTMLElement, known: string[]) => {
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        if (node.text.replace(/[\s\u00a0\u200b]+/g, '')) out.push(node.toString().trim())
      } else if (node.nodeType === 1) {
        const child = node as HTMLElement
        if (known.includes(tagOf(child))) continue
        if (textOf(child) || child.querySelector('img') || tagOf(child) === 'img') out.push(tagOf(child) === 'p' ? child.innerHTML.trim() : child.outerHTML)
      }
    }
  }
  collect(table, ['caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr'])
  childTags(table, ['thead', 'tbody', 'tfoot']).forEach((section) => collect(section, ['tr']))
  return out.join('<br>')
}

/** จัดโครงตารางในที่ — ตารางซ้อน / แถวเดียว / หัวรวมช่องลงไปถึงแถวข้อมูล / ไม่รู้ว่าแถวไหนเป็นหัว = ไม่แตะ */
export function normalizeTable(table: HTMLElement): void {
  if (table.querySelector('table') || table.parentNode?.closest?.('table')) return
  const theads = childTags(table, ['thead'])
  const marked = theads.flatMap((s) => childTags(s, ['tr']))
  const rows = [...marked, ...childTags(table, ['tbody', 'tr']).flatMap((el) => (tagOf(el) === 'tr' ? [el] : childTags(el, ['tr'])))]
  if (rows.length < 2) return
  const head = headerRowCount(rows, marked.length)
  if (!head) return
  if (rows.slice(0, head).some((r, i) => cellsOf(r).some((c) => i + spanOf(c, 'rowspan') > head))) return

  const headRows = rows.slice(0, head).map((row) =>
    rowHtml(row, cellsOf(row).map((c) => cellHtml(c, 'th', spanOf(c, 'colspan') > 1 ? 'colgroup' : 'col', headerInner(c)))))
  const dataRow = (row: HTMLElement) => {
    const cells = cellsOf(row)
    const plain = cells.every((c) => tagOf(c) === 'th')
    return rowHtml(row, cells.map((c, i) =>
      i === 0 && !plain && tagOf(c) === 'th' ? cellHtml(c, 'th', 'row', headerInner(c)) : cellHtml(c, 'td', '', dataInner(c))))
  }
  const caption = [...childTags(table, ['caption']).map((el) => el.innerHTML.trim()), looseInner(table)].filter(Boolean).join('<br>')
  const before = (caption ? `<caption>${caption}</caption>` : '') + childTags(table, ['colgroup', 'col']).map((el) => el.outerHTML).join('')
  const foot = childTags(table, ['tfoot']).flatMap((s) => childTags(s, ['tr'])).map(dataRow).join('')
  table.set_content(
    `${before}<thead>${headRows.join('')}</thead><tbody>${rows.slice(head).map(dataRow).join('')}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}`,
  )
}

/** ทุกตารางในบล็อกชั้นบน (รวมบล็อกที่ตัวเองเป็นตาราง) */
export function normalizeTables(blocks: HTMLElement[]): void {
  for (const block of blocks) {
    if (tagOf(block) === 'table') normalizeTable(block)
    else block.querySelectorAll('table').forEach(normalizeTable)
  }
}
