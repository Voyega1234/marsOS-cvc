/**
 * Seeding: the export rows as text a spreadsheet understands when pasted. Pure, safe in the browser.
 * No BOM: this goes to the clipboard, not to a file.
 */

/** Tab separated, "\n" between lines. A cell with a tab, a newline or a quote is wrapped in quotes (quotes doubled). */
export function rowsToTsv(rows: string[][]): string {
  const cell = (v: string) => (/[\t\r\n"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
  return rows.map((r) => r.map(cell).join("\t")).join("\n");
}

function esc(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r\n|\r|\n/g, '<br style="mso-data-placement:same-cell">');
}

/** A `<table>`; a line break inside a cell stays inside that cell in Google Sheets and Excel. */
export function rowsToHtmlTable(rows: string[][]): string {
  return "<table>" + rows.map((r) => "<tr>" + r.map((c) => `<td>${esc(c)}</td>`).join("") + "</tr>").join("") + "</table>";
}
