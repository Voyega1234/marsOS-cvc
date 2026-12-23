/** Run: npx tsx src/lib/backlink-management/asana-notes.test.ts */
import {
  GROUP_HEADINGS, NOTES_END, NOTES_START, REQ_NOTES_END, REQ_NOTES_START, cleanRequestNotes, escapeXml,
  hasOurSections, hasRichMarkup, mergeHtmlNotes, mergePlainNotes, requestNotesBlock, stripNotesSection, stripSection,
  type NotesItem,
} from "./asana-notes";

let n = 0;
function assert(cond: unknown, msg: string) {
  n++;
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

const LINK: NotesItem = { kind: "link", name: "แผนงาน", url: "https://docs.google.com/document/d/abc/edit" };
const IMG: NotesItem = { kind: "image", name: "banner.png", asanaGid: "12345" };
const FILE: NotesItem = { kind: "file", name: "brief.pdf", asanaGid: "999" };

// ---- escapeXml
{
  assert(escapeXml("a&b<c>d\"e'f") === "a&amp;b&lt;c&gt;d&quot;e&apos;f", "escape all five");
  assert(escapeXml("x\u0000y\u0007z\u001Fw") === "xyzw", "drop control chars");
  assert(escapeXml("a\nb\tc") === "a\nb\tc", "keep newline and tab");
  assert(escapeXml("") === "", "empty");
}

// ---- stripSection
{
  assert(stripSection("") === "", "strip empty");
  assert(stripSection("hello") === "hello", "no section untouched");
  const t = `hello\n\n${NOTES_START}\n- a\n${NOTES_END}`;
  assert(stripSection(t) === "hello", "section at end removed with blank lines before");
  const t2 = `hello\n\n${NOTES_START}\n- a\n${NOTES_END}\n\nafter`;
  assert(stripSection(t2) === "hello\n\nafter", "text after NOTES_END kept");
  const t3 = `hello\n\n${NOTES_START}\n- a\n- b`;
  assert(stripSection(t3) === "hello", "missing NOTES_END strips our item lines");
  // closing line removed by a person: only our own item lines go, text typed below the block stays
  const t4 = `hello\n\n${NOTES_START}\n- a\n- b\n<img data-asana-gid="55"/>\n\nหมายเหตุจากทีม\n- รายการของทีม`;
  assert(stripSection(t4) === "hello\n\nหมายเหตุจากทีม\n- รายการของทีม", "missing NOTES_END keeps text typed below the block");
  const t5 = `hello\n\n${NOTES_START}\nข้อความที่คนพิมพ์ต่อ\n- a`;
  assert(stripSection(t5) === "hello\nข้อความที่คนพิมพ์ต่อ\n- a", "missing NOTES_END stops at the first non-item line");
  const t6 = `${NOTES_START} ข้อความบรรทัดเดียวกัน`;
  assert(stripSection(t6) === " ข้อความบรรทัดเดียวกัน", "missing NOTES_END keeps text on the heading line");
  assert(stripSection(`${NOTES_START}\n- a\n${NOTES_END}`) === "", "only section -> empty");
}

// ---- mergePlainNotes
{
  assert(mergePlainNotes("", []) === "", "plain empty no items");
  assert(mergePlainNotes("hi", []) === "hi", "plain no items keeps text");
  const out = mergePlainNotes("hi", [LINK, IMG, FILE]);
  assert(out === [
    "hi", "", NOTES_START,
    "- แผนงาน: https://docs.google.com/document/d/abc/edit",
    "- banner.png (ไฟล์แนบในงาน)",
    "- brief.pdf (ไฟล์แนบในงาน)",
    NOTES_END,
  ].join("\n"), "plain layout");
  assert(mergePlainNotes("", [FILE]) === `${NOTES_START}\n- brief.pdf (ไฟล์แนบในงาน)\n${NOTES_END}`, "plain empty text no leading blank");
  assert(mergePlainNotes(out, [LINK, IMG, FILE]) === out, "plain idempotent");
  assert(mergePlainNotes(out, []) === "hi", "plain items [] removes section");
  const bare = mergePlainNotes("", [{ kind: "link", name: "", url: "https://x.com/a" }, { kind: "link", name: "https://x.com/b", url: "https://x.com/b" }]);
  assert(bare.includes("- https://x.com/a\n") && bare.includes("- https://x.com/b\n"), "plain link without distinct name is just url");
}

// ---- mergeHtmlNotes: wrapper and empties
{
  assert(mergeHtmlNotes("", []) === "<body></body>", "empty, no items");
  assert(mergeHtmlNotes("<body></body>", []) === "<body></body>", "empty body, no items");
  const out = mergeHtmlNotes("", [LINK]);
  assert(out.startsWith("<body>") && out.endsWith("</body>"), "wrapped");
  assert((out.match(/<body>/g) ?? []).length === 1, "single body");
  assert(out === `<body>${NOTES_START}\n- <a href="https://docs.google.com/document/d/abc/edit">แผนงาน</a>\n${NOTES_END}</body>`, "empty body gets section only");
  const out2 = mergeHtmlNotes("<body>hello <b>world</b></body>", [LINK, FILE]);
  assert(out2.startsWith("<body>hello <b>world</b>\n\n" + NOTES_START + "\n"), "plain body gets section after text");
  assert(out2.includes("- brief.pdf (ไฟล์แนบในงาน)\n" + NOTES_END + "</body>"), "file line in html");
  assert((out2.match(/<body>/g) ?? []).length === 1, "single body after merge");
}

// ---- idempotence
{
  const once = mergeHtmlNotes("<body>hello\n\nworld</body>", [LINK, IMG, FILE]);
  const twice = mergeHtmlNotes(once, [LINK, IMG, FILE]);
  assert(once === twice, "html idempotent");
  const withAfter = once.replace("</body>", "") + "\n\nหลังจบ</body>";
  const re = mergeHtmlNotes(withAfter, [LINK, IMG, FILE]);
  assert(mergeHtmlNotes(re, [LINK, IMG, FILE]) === re, "idempotent when text follows the section");
}

// ---- replace old section (including tags Asana added)
{
  const old = `<body>keep me\n\n${NOTES_START}\n- <a href="https://old.example/">old</a>\n${NOTES_END}</body>`;
  const out = mergeHtmlNotes(old, [FILE]);
  assert(!out.includes("old.example"), "old section replaced");
  assert(out.includes("keep me") && out.includes("brief.pdf"), "text kept, new item present");
  const tagged = `<body>keep\n\n${NOTES_START}\n- <a href="https://old.example/" data-asana-gid="1" data-asana-accessible="true">old</a>\n<img data-asana-gid="55" data-src-width="10"/>\n<strong>x</strong>\n${NOTES_END}</body>`;
  const out2 = mergeHtmlNotes(tagged, [LINK]);
  assert(out2 === mergeHtmlNotes("<body>keep</body>", [LINK]), "tags inside old section fully removed");
  assert(!out2.includes("data-asana-accessible") && !out2.includes("<strong>"), "no leftovers from inside the section");
}

// ---- text after NOTES_END kept
{
  const html = `<body>top\n\n${NOTES_START}\n- a\n${NOTES_END}\n\nbottom note</body>`;
  const out = mergeHtmlNotes(html, [FILE]);
  assert(out.includes("top") && out.includes("bottom note"), "text before and after kept");
  assert(out.indexOf("bottom note") < out.indexOf(NOTES_START), "section moved after human text");
  const plain = mergePlainNotes(`top\n\n${NOTES_START}\n- a\n${NOTES_END}\n\nbottom note`, [FILE]);
  assert(plain.includes("top") && plain.includes("bottom note") && plain.endsWith(NOTES_END), "plain keeps text after section");
}

// ---- missing NOTES_END
{
  const html = `<body>top\n\n${NOTES_START}\n- stale\n- stale2</body>`;
  const out = mergeHtmlNotes(html, [FILE]);
  assert(!out.includes("stale"), "stale lines removed when end marker missing");
  assert(out.includes("top") && out.endsWith(`${NOTES_END}</body>`), "text kept, new section closed");
  const human = `<body>top\n\n${NOTES_START}\n- stale\n\nเขียนโดยทีม <strong>ห้ามลบ</strong></body>`;
  const out2 = mergeHtmlNotes(human, [FILE]);
  assert(!out2.includes("stale"), "stale line removed, end marker missing, text below");
  assert(out2.includes("เขียนโดยทีม <strong>ห้ามลบ</strong>"), "text typed below an unclosed block is kept");
  assert(out2.split(NOTES_START).length === 2, "one section only");
}

// ---- escaping
{
  const out = mergeHtmlNotes("", [
    { kind: "link", name: 'A & <B> "q"', url: 'https://x.com/?a=1&b="2"<3' },
    { kind: "file", name: "a&b<c>.pdf" },
  ]);
  assert(out.includes('href="https://x.com/?a=1&amp;b=&quot;2&quot;&lt;3"'), "url escaped in href");
  assert(out.includes(">A &amp; &lt;B&gt; &quot;q&quot;</a>"), "name escaped in link text");
  assert(out.includes("- a&amp;b&lt;c&gt;.pdf (ไฟล์แนบในงาน)"), "file name escaped");
  assert(!/<B>|<c>/.test(out), "no raw tags from names");
}

// ---- link rules
{
  const bad = mergeHtmlNotes("", [{ kind: "link", name: "x", url: "javascript:alert(1)" }]);
  assert(!bad.includes("<a "), "non-http url is not an anchor");
  assert(bad.includes("- x: javascript:alert(1)"), "non-http url rendered as text");
  const noName = mergeHtmlNotes("", [{ kind: "link", name: "", url: "https://x.com/a" }]);
  assert(noName.includes('- <a href="https://x.com/a">https://x.com/a</a>'), "empty name uses url as text");
  const same = mergeHtmlNotes("", [{ kind: "link", name: "https://x.com/a", url: "https://x.com/a" }]);
  assert(same === noName, "name equal to url same as empty name");
  const multi = mergeHtmlNotes("", [{ kind: "file", name: "a\nb  c.pdf" }]);
  assert(multi.includes("- a b c.pdf (ไฟล์แนบในงาน)"), "name collapsed to one line");
}

// ---- images
{
  const withImg = mergeHtmlNotes("", [IMG]);
  assert(withImg.includes('- banner.png\n<img data-asana-gid="12345"/>'), "image with gid renders img");
  const noGid = mergeHtmlNotes("", [{ kind: "image", name: "banner.png" }]);
  assert(!noGid.includes("<img") && noGid.includes("- banner.png (ไฟล์แนบในงาน)"), "image without gid is a file line");
  const off = mergeHtmlNotes("", [IMG], { images: false });
  assert(!off.includes("<img") && off.includes("- banner.png (ไฟล์แนบในงาน)"), "images:false renders file line");
  const evil = mergeHtmlNotes("", [{ kind: "image", name: "x.png", asanaGid: '1"/><script>' }]);
  assert(!evil.includes("<img") && !evil.includes("<script>"), "non-numeric gid falls back to file");
  const dflt = mergeHtmlNotes("", [IMG], { images: true });
  assert(dflt === withImg, "images:true same as default");
}

// ---- items = [] removes the section
{
  const withSection = mergeHtmlNotes("<body>hello</body>", [LINK, IMG]);
  assert(mergeHtmlNotes(withSection, []) === "<body>hello</body>", "html items [] removes section");
  assert(!mergeHtmlNotes(withSection, []).includes(NOTES_START), "no marker left");
  assert(mergeHtmlNotes(`<body>${NOTES_START}\n- a\n${NOTES_END}</body>`, []) === "<body></body>", "only section -> empty body");
}

// ---- hasRichMarkup
{
  assert(hasRichMarkup("") === false, "empty not rich");
  assert(hasRichMarkup("<body></body>") === false, "empty body not rich");
  assert(hasRichMarkup("<body>just text\nmore</body>") === false, "plain text not rich");
  assert(hasRichMarkup("<body>hello <strong>x</strong></body>") === true, "strong is rich");
  assert(hasRichMarkup("<body><ul><li>a</li></ul></body>") === true, "list is rich");
  assert(hasRichMarkup("<body>1 < 2 and 3 > 2</body>") === false, "stray angle brackets not rich");
  const ours = mergeHtmlNotes("<body>plain</body>", [LINK, IMG, FILE]);
  assert(hasRichMarkup(ours) === false, "our own section does not count");
  const rich = mergeHtmlNotes("<body>plain <em>x</em></body>", [LINK]);
  assert(hasRichMarkup(rich) === true, "human markup outside our section counts");
}

// ---- request notes section (หมายเหตุ)
{
  const plain = mergePlainNotes("งานจากคน", [LINK], "บรรทัด 1\nบรรทัด 2");
  assert(plain === `งานจากคน\n\n${REQ_NOTES_START}\nบรรทัด 1\nบรรทัด 2\n${REQ_NOTES_END}\n\n${NOTES_START}\n- แผนงาน: ${LINK.url}\n${NOTES_END}`,
    "plain: notes section before attachments section");
  assert(mergePlainNotes(plain, [LINK], "บรรทัด 1\nบรรทัด 2") === plain, "plain notes idempotent");
  const changed = mergePlainNotes(plain, [LINK], "ใหม่");
  assert(changed.includes(`${REQ_NOTES_START}\nใหม่\n${REQ_NOTES_END}`) && !changed.includes("บรรทัด 1"), "plain notes replaced");
  assert(changed.startsWith("งานจากคน\n\n"), "human text kept");
  const cleared = mergePlainNotes(plain, [LINK], "");
  assert(!cleared.includes(REQ_NOTES_START) && cleared.includes(NOTES_START), "empty notes removes notes section only");
  assert(mergePlainNotes(plain, [], "") === "งานจากคน", "no notes, no items -> human text only");
  const kept = mergePlainNotes(plain, [LINK, FILE]);
  assert(kept.includes(`${REQ_NOTES_START}\nบรรทัด 1`) && kept.includes("brief.pdf"), "requestNotes undefined keeps notes section");
  assert(kept.indexOf(REQ_NOTES_START) < kept.indexOf(NOTES_START), "notes stays before attachments");
  assert(mergePlainNotes("", [], "x") === `${REQ_NOTES_START}\nx\n${REQ_NOTES_END}`, "notes only on empty description");

  const html = mergeHtmlNotes("<body>hi</body>", [LINK], { requestNotes: "a < b & c\nสอง" });
  assert(html.includes(`${REQ_NOTES_START}\na &lt; b &amp; c\nสอง\n${REQ_NOTES_END}`), "html notes escaped, newlines kept");
  assert(mergeHtmlNotes(html, [LINK], { requestNotes: "a < b & c\nสอง" }) === html, "html notes idempotent");
  assert(html.indexOf(REQ_NOTES_START) < html.indexOf(NOTES_START), "html notes before attachments");
  assert(hasRichMarkup(html) === false, "our notes section is not human markup");
  assert(mergeHtmlNotes(html, [], { requestNotes: "" }) === "<body>hi</body>", "html clear both sections");

  // markers typed into notes cannot open a nested section
  assert(cleanRequestNotes(`x ${NOTES_START} y ${REQ_NOTES_END}`) === "x  y", "markers removed from notes");
  assert(cleanRequestNotes("  \r\n a\r\nb \n ") === "a\nb", "trim and normalise CRLF");

  // closing line removed by a person: only the heading goes, the rest stays
  assert(stripNotesSection(`top\n\n${REQ_NOTES_START}\nold note`) === "top\nold note", "missing REQ_NOTES_END strips heading only");
  assert(stripNotesSection(`top\n\n${REQ_NOTES_START}\nold\n${REQ_NOTES_END}\n\nafter`) === "top\n\nafter", "text after REQ_NOTES_END kept");

  assert(hasOurSections(`x ${REQ_NOTES_START}`) && hasOurSections(NOTES_START) && !hasOurSections("x"), "hasOurSections");
  assert(requestNotesBlock("  ") === "", "empty notes block");
  assert(requestNotesBlock("n") === `${REQ_NOTES_START}\nn\n${REQ_NOTES_END}`, "notes block");
}

// ---- group headings (ไฟล์บทความ / ไฟล์รูป)
{
  const A: NotesItem = { ...LINK, group: "article" };
  const I: NotesItem = { kind: "link", name: "ไฟล์รูป (Google Drive)", url: "https://drive.google.com/x", group: "image" };
  const P: NotesItem = { ...IMG, group: "image" };
  const plain = mergePlainNotes("", [I, A, P]);
  assert(plain === [NOTES_START, GROUP_HEADINGS.article, `- แผนงาน: ${LINK.url}`, GROUP_HEADINGS.image,
    "- ไฟล์รูป (Google Drive): https://drive.google.com/x", "- banner.png (ไฟล์แนบในงาน)", NOTES_END].join("\n"),
    "grouped layout, article first, only groups with items");
  const onlyImg = mergePlainNotes("", [P]);
  assert(!onlyImg.includes(GROUP_HEADINGS.article) && onlyImg.includes(GROUP_HEADINGS.image), "empty group heading omitted");
  assert(mergePlainNotes(plain, [I, A, P]) === plain, "grouped idempotent");
  // closing line removed: group headings count as our lines
  const open = plain.replace(`\n${NOTES_END}`, "") + "\n\nของคน";
  assert(stripSection(open) === "\n\nของคน", "headings stripped when NOTES_END missing, human text kept");
  assert(!stripSection(open).includes(GROUP_HEADINGS.image), "no heading left");
  const html = mergeHtmlNotes("", [A, P]);
  assert(html.includes(`${GROUP_HEADINGS.article}\n- <a href=`) && html.includes(`${GROUP_HEADINGS.image}\n- banner.png\n<img data-asana-gid="12345"/>`), "html grouped");
}

console.log(`asana-notes: ${n} assertions passed`);
