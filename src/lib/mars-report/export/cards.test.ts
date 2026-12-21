/** Run: npx tsx src/lib/mars-report/export/cards.test.ts */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { DEAD, withoutHints } from "./cards";
import { badgeEnglish, cardEnglish } from "./cards-english";

const THAI = /[฀-๿]/;

// 1. Whole texts, texts with numbers in them, and dates
assert.equal(cardEnglish("ติด 12 จาก 25 จุด"), "Ranked at 12 of 25 points");
assert.equal(cardEnglish("อันดับ 2 จาก 5 แบรนด์"), "Number 2 of 5 brands");
assert.equal(cardEnglish("14 จาก 40 คำตอบ"), "14 of 40 answers");
assert.equal(cardEnglish("12 ก.ย. 69"), "12 Sep 2026", "a two-digit year is a Buddhist year");
assert.equal(cardEnglish("พ.ย. 2569"), "Nov 2026");
assert.equal(cardEnglish("11 พ.ย. 2026 14:00–23:59"), "11 Nov 2026 14:00–23:59", "a year of our calendar is kept");
assert.equal(cardEnglish("12 ก.ย. 69 14:30 น."), "12 Sep 2026 14:30");
assert.equal(cardEnglish("12 ก.ย. 14:30"), "12 Sep 14:30", "a time is not a year");
assert.equal(cardEnglish("ช่วง 1 พ.ย. 69 – 30 พ.ย. 69"), "Period 1 Nov 2026 – 30 Nov 2026");

// 2. The customer's own words are left alone
assert.equal(cardEnglish("เครื่องกรองน้ำยี่ห้อไหนดี"), "เครื่องกรองน้ำยี่ห้อไหนดี");
assert.equal(cardEnglish("ขอ 3 คำตอบ"), "ขอ 3 คำตอบ");
assert.equal(badgeEnglish("คลิก"), "คลิก", "a query that is also a label of the app stays a query");
assert.equal(badgeEnglish("แบรนด์เรา"), "Our brand");
assert.equal(cardEnglish("พรีเมียม 28"), "Premium 28");
// AnswersTab itself is not in the report, its names of the kinds of answers are
for (const t of ["Brand Mention อย่างเดียว", "AI Citation อย่างเดียว", "ไม่พูดถึงเรา"]) assert.ok(!THAI.test(cardEnglish(t)), t);

// 3. Every Thai text in the source of the cards has an English version
const root = process.cwd();
const SKIP_FILES = /PromptDialogs|ResponseViewer|column-help|ColumnHelp|sheet-import|client-logo|ai-cost|line-tracking\/compare|AnswersTab|line-tracking\/enums|mars-report\/(english|language)|brand-radar\/insight|\/article-status|gsc-report|lib\/brand-radar\/(prompts?|recommend)/;
const resolve = (from: string, name: string) => {
  const base = name.startsWith("@/") ? path.join(root, "src", name.slice(2)) : name.startsWith(".") ? path.join(path.dirname(from), name) : null;
  return base && [".tsx", ".ts", "/index.ts", "/index.tsx"].map((e) => base + e).find((f) => fs.existsSync(f));
};
const sections = path.join(root, "src/components/mars-report/sections");
const queue = fs.readdirSync(sections).filter((f) => f.endsWith("tsx")).map((f) => path.join(sections, f));
const seen = new Set<string>();
const left: string[] = [];
let checked = 0;
while (queue.length) {
  const file = queue.shift()!;
  if (seen.has(file)) continue;
  seen.add(file);
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const check = (text: string) => {
    const t = withoutHints(text.replace(/\s+/g, " ").trim());
    if (!THAI.test(t) || DEAD.test(t) || /^ถัดไป$|scripts\/sql|heuristic|^Thai \+ English/.test(t) || SKIP_FILES.test(file)) return;
    checked++;
    if (THAI.test(cardEnglish(t))) left.push(`${path.relative(root, file)}: ${t}`);
  };
  const visit = (n: ts.Node): void => {
    // The title of an HTML element is a tooltip, the title of a card is on the page
    if (ts.isJsxAttribute(n) && (/^(placeholder|aria-.*)$/.test(n.name.getText()) || (n.name.getText() === "title" && /^[a-z]/.test(n.parent.parent.tagName.getText())))) return;
    if (ts.isThrowStatement(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) return;
    // Help that opens on the page only
    if ((ts.isPropertyAssignment(n) && /^(what|how|when)$/.test(n.name.getText())) || (ts.isVariableDeclaration(n) && /^(GRADE_RULE_RATE|MONTH_WHEN)$/.test(n.name.getText()))) return;
    if (ts.isCallExpression(n) && /^toast/.test(n.expression.getText())) return;
    if (ts.isImportDeclaration(n)) {
      const to = resolve(file, (n.moduleSpecifier as ts.StringLiteral).text);
      if (to && !n.importClause?.isTypeOnly && !/\/(ui|ds)\//.test(to)) queue.push(to);
      return;
    }
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      // Text and values next to each other are one text on the page
      let run = "";
      for (const c of [...n.children, null]) {
        if (c && ts.isJsxText(c)) run += c.text.replace(/^\s*\n\s*|\s*\n\s*$/g, "");
        else if (c && ts.isJsxExpression(c) && c.expression && !/<\w/.test(c.getText())) run += ts.isStringLiteral(c.expression) ? c.expression.text : "3";
        else { check(run); run = ""; }
      }
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) check(n.text);
    else if (ts.isTemplateExpression(n)) check(n.head.text + n.templateSpans.map((s) => `${/: ""$/.test(s.expression.getText()) ? "" : "3"}${s.literal.text}`).join(""));
    ts.forEachChild(n, visit);
  };
  visit(source);
}
assert.ok(checked > 300, `only ${checked} texts were read`);
assert.deepEqual(Array.from(new Set(left)), [], "Thai texts of the cards without English");
console.log(`mars-report cards: ok (${checked} texts)`);
