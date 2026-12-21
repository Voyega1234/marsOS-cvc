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

/** The green of a row that is ready to be answered. Read by the spreadsheet, not by the app, so it is a plain colour. */
const GREEN = ' style="background-color:#d9ead3"';

/** A `<table>`; a line break inside a cell stays inside that cell in Google Sheets and Excel. */
export function rowsToHtmlTable(rows: string[][], isGreen: (row: string[], index: number) => boolean = () => false): string {
  const line = (r: string[], i: number) => {
    const style = isGreen(r, i) ? GREEN : "";
    return "<tr>" + r.map((c) => `<td${style}>${esc(c)}</td>`).join("") + "</tr>";
  };
  return "<table>" + rows.map(line).join("") + "</table>";
}
