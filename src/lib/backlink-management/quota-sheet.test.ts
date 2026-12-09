/** Run: npx tsx src/lib/backlink-management/quota-sheet.test.ts */
import assert from "node:assert/strict";
import {
  a1Range,
  columnLetter,
  findQuotaHeader,
  formatQuotaDate,
  isQuotaTabCandidate,
  packageStats,
  parsePriceText,
  parseQuotaTab,
  parseSheetDate,
  parseUnits,
  parseWebsiteText,
} from "./quota-sheet";

let n = 0;
function t(name: string, fn: () => void) { fn(); n++; console.log("ok -", name); }

const HEAD = ["Type", "Website", "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "Clients", "Status", "REMARK"];
const WEB = "Nectar\nwww.bltbangkok.com (TH-EN)\nwww.businesstoday.co (TH-EN)\nwww.thepassport.travel (TH-EN)\nwww.swinggolfthailand.co (TH-EN)\nwww.huahintoday.com (EN Only)";

const example: unknown[][] = [
  HEAD,
  ["News", WEB, "80,000 THB\n2,666/Link", 30, "1 Nov 2026", "1 Nov 2027",
    "https://www.businesstoday.co/special-content/03/11/2026/x", "3 November 2026", "CVC", "Published", "seo agency"],
  ["", "", "", "", "", "", "", "", "", "On Process", ""],
  ["", "", "", "", "", "", "", "", "Radiance Skin", "On Process", "Moles Removal"],
];

// ── findQuotaHeader ──
t("header exact", () => {
  const h = findQuotaHeader([HEAD]);
  assert.ok(h);
  assert.equal(h.headerRow, 1);
  assert.deepEqual(h.columns, {
    type: 0, website: 1, price: 2, unit: 3, start: 4, expire: 5,
    linkUrl: 6, publishedDate: 7, client: 8, status: 9, remark: 10,
  });
});
t("header reordered", () => {
  const h = findQuotaHeader([["Status", "Clients", "Link URL", "Type", "Website", "Price / Link", "Unit", "Start", "EXP."]]);
  assert.ok(h);
  assert.equal(h.columns.status, 0);
  assert.equal(h.columns.client, 1);
  assert.equal(h.columns.linkUrl, 2);
  assert.equal(h.columns.type, 3);
  assert.equal(h.columns.expire, 8);
});
t("header on row 3", () => {
  const h = findQuotaHeader([["title"], [], HEAD]);
  assert.equal(h?.headerRow, 3);
});
t("header too few matches -> null", () => {
  assert.equal(findQuotaHeader([["Type", "Website", "Price", "Unit", "Start"]]), null);
  assert.equal(findQuotaHeader([]), null);
});
t("header beyond row 10 ignored", () => {
  const rows: unknown[][] = Array.from({ length: 10 }, () => []);
  rows.push(HEAD);
  assert.equal(findQuotaHeader(rows), null);
});
t("Price / Link is price, Link URL is linkUrl", () => {
  const h = findQuotaHeader([HEAD]);
  assert.equal(h?.columns.price, 2);
  assert.equal(h?.columns.linkUrl, 6);
});
t("plain 'Link' header becomes linkUrl", () => {
  const h = findQuotaHeader([["Type", "Website", "Price", "Unit", "Start", "EXP.", "Link", "Date", "Client", "Status", "Note"]]);
  assert.equal(h?.columns.linkUrl, 6);
  assert.equal(h?.columns.publishedDate, 7);
  assert.equal(h?.columns.remark, 10);
});

// ── parseQuotaTab: example ──
t("example package", () => {
  const tab = parseQuotaTab("Tab1", example)!;
  assert.equal(tab.packages.length, 1);
  const p = tab.packages[0];
  assert.equal(p.key, "Tab1#1");
  assert.equal(p.ordinal, 1);
  assert.equal(p.rowNumber, 2);
  assert.equal(p.type, "News");
  assert.equal(p.vendorName, "Nectar");
  assert.equal(p.websites.length, 5);
  assert.equal(p.units, 30);
  assert.equal(p.totalPrice, 80000);
  assert.equal(p.pricePerLink, 2666);
  assert.equal(p.startDate, "2026-11-01");
  assert.equal(p.expireDate, "2027-11-01");
  assert.equal(p.slots.length, 30);
  assert.equal(p.rowCount, 30);
  p.slots.forEach((s, i) => { assert.equal(s.index, i); assert.equal(s.row, 2 + i); });
  assert.equal(p.slots[0].publishedDate, "2026-11-03");
  assert.equal(p.slots[0].published, true);
  assert.equal(p.slots[1].used, true);
  assert.equal(p.slots[1].published, false);
  assert.equal(p.slots[3].used, false);
  assert.equal(p.slots[29].used, false);
});
t("example stats", () => {
  const p = parseQuotaTab("Tab1", example)!.packages[0];
  const s = packageStats(p, "2026-11-16");
  assert.deepEqual(s, { expired: false, used: 3, published: 1, inProcess: 2, reserved: 0, remaining: 27, usable: 27 });
});

t("two packages back to back", () => {
  const rows: unknown[][] = [
    HEAD,
    ["News", "A\na.com", "1000", 3, "1 Jan 2026", "1 Jan 2027", "u1", "", "C", "Published", ""],
    [],
    [],
    ["Blog", "B\nb.com", "500", "", "", "", "", "", "D", "On Process", ""],
    [],
  ];
  const tab = parseQuotaTab("T", rows)!;
  assert.equal(tab.packages.length, 2);
  const [a, b] = tab.packages;
  assert.equal(a.rowCount, 3);
  assert.equal(a.slots.length, 3);
  assert.equal(a.units, 3);
  assert.equal(b.rowNumber, 5);
  assert.equal(b.units, null); // แพ็กเกจสุดท้าย Unit ว่าง => ไม่รู้
  assert.equal(b.slots.length, 1);
  assert.equal(b.rowCount, 1);
});
t("middle package blank Unit -> rowsUntilNext", () => {
  const rows: unknown[][] = [
    HEAD,
    ["News", "A\na.com", "", "", "", "", "u1"],
    [],
    [],
    ["Blog", "B\nb.com", "", 2],
  ];
  const a = parseQuotaTab("T", rows)!.packages[0];
  assert.equal(a.units, 3);
  assert.equal(a.rowCount, 3);
  assert.equal(a.slots.length, 3);
});
t("middle package with more used rows than units", () => {
  const rows: unknown[][] = [
    HEAD,
    ["News", "A\na.com", "", 1, "", "", "u1"],
    ["", "", "", "", "", "", "u2"],
    ["", "", "", "", "", "", "u3"],
    ["Blog", "B\nb.com", "", 5],
  ];
  const a = parseQuotaTab("T", rows)!.packages[0];
  assert.equal(a.units, 1);
  assert.equal(a.slots.length, 3);
  assert.equal(a.rowCount, 3);
  assert.equal(packageStats(a, "2026-01-01").remaining, 0);
});
t("middle package fewer units than rows keeps units slots", () => {
  const rows: unknown[][] = [HEAD, ["News", "", "", 2], [], [], ["Blog", "", "", 1]];
  const a = parseQuotaTab("T", rows)!.packages[0];
  assert.equal(a.slots.length, 2);
  assert.equal(a.rowCount, 3);
});
t("last package unknown units", () => {
  const rows: unknown[][] = [
    HEAD,
    ["News", "A\na.com", "", "", "", "", "u1"],
    ["", "", "", "", "", "", "", "", "", "On Process"],
    [],
  ];
  const p = parseQuotaTab("T", rows)!.packages[0];
  assert.equal(p.units, null);
  assert.equal(p.slots.length, 2);
  assert.equal(p.rowCount, 2);
  assert.equal(packageStats(p, "2026-01-01").remaining, null);
  assert.equal(packageStats(p, "2026-01-01").usable, null);
});
t("last package units known generates empty slots with consecutive rows", () => {
  const rows: unknown[][] = [HEAD, ["News", "", "", 5, "", "", "u1"]];
  const p = parseQuotaTab("T", rows)!.packages[0];
  assert.equal(p.slots.length, 5);
  assert.deepEqual(p.slots.map((s) => s.row), [2, 3, 4, 5, 6]);
  assert.equal(p.slots[4].used, false);
});
t("implicit package", () => {
  const rows: unknown[][] = [
    HEAD,
    ["", "", "", "", "", "", "u1", "", "C", "Published"],
    ["", "", "", "", "", "", "", "", "D", "On Process"],
  ];
  const tab = parseQuotaTab("Imp", rows)!;
  assert.equal(tab.packages.length, 1);
  const p = tab.packages[0];
  assert.equal(p.key, "Imp#1");
  assert.equal(p.rowNumber, 2);
  assert.equal(p.units, null);
  assert.equal(p.type, "");
  assert.equal(p.slots.length, 2);
  assert.equal(p.slots[0].published, true);
});
t("implicit package before a real package", () => {
  const rows: unknown[][] = [
    HEAD,
    ["", "", "", "", "", "", "u1"],
    ["News", "", "", 2],
  ];
  const tab = parseQuotaTab("T", rows)!;
  assert.equal(tab.packages.length, 2);
  assert.equal(tab.packages[0].units, 1);
  assert.equal(tab.packages[0].rowCount, 1);
  assert.equal(tab.packages[1].ordinal, 2);
  assert.equal(tab.packages[1].rowNumber, 3);
});
t("header only -> no packages", () => {
  assert.deepEqual(parseQuotaTab("T", [HEAD])!.packages, []);
  assert.deepEqual(parseQuotaTab("T", [HEAD, [], ["", ""]])!.packages, []);
});
t("no header -> null", () => {
  assert.equal(parseQuotaTab("T", [["a", "b"]]), null);
});
t("remark-only row counts as used", () => {
  const rows: unknown[][] = [HEAD, ["News", "", "", 3], ["", "", "", "", "", "", "", "", "", "", "just note"]];
  const p = parseQuotaTab("T", rows)!.packages[0];
  assert.equal(p.slots[1].used, true);
  assert.equal(p.slots[1].published, false);
  assert.equal(packageStats(p, "2026-01-01").used, 1);
});
t("ragged rows / undefined cells", () => {
  const rows: unknown[][] = [HEAD, ["News", undefined, undefined, 2], ["", "", "", undefined, undefined, undefined, "u"]];
  const p = parseQuotaTab("T", rows)!.packages[0];
  assert.equal(p.slots.length, 2);
  assert.equal(p.slots[1].linkUrl, "u");
  assert.equal(p.websiteText, "");
});
t("reordered columns parse", () => {
  const rows: unknown[][] = [
    ["Status", "Clients", "Link URL", "Type", "Website", "Price / Link", "Unit", "Start", "EXP."],
    ["Published", "C", "u", "News", "V\nv.com", "100", 2, "", ""],
  ];
  const p = parseQuotaTab("T", rows)!.packages[0];
  assert.equal(p.type, "News");
  assert.equal(p.slots[0].status, "Published");
  assert.equal(p.slots[0].published, true);
});


// ── ชีทรูปแบบใหม่ A..M (URL + ชื่อผู้จอง) ──
const HEAD13 = ["Type", "Website", "URL", "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "ชื่อผู้จอง", "Clients", "Status", "REMARK"];

t("header new A..M layout: every field at its index", () => {
  const h = findQuotaHeader([HEAD13]);
  assert.ok(h);
  assert.deepEqual(h.columns, {
    type: 0, website: 1, siteUrl: 2, price: 3, unit: 4, start: 5, expire: 6,
    linkUrl: 7, publishedDate: 8, booker: 9, client: 10, status: 11, remark: 12,
  });
});
t("header old 11-column layout: same columns, no siteUrl, no booker", () => {
  const h = findQuotaHeader([HEAD]);
  assert.ok(h);
  assert.equal(h.columns.siteUrl, undefined);
  assert.equal(h.columns.booker, undefined);
  assert.equal(Object.keys(h.columns).length, 11);
});
t("header: old sheet whose link column is headed just URL -> linkUrl, no siteUrl", () => {
  const h = findQuotaHeader([["Type", "Website", "Price / Link", "Unit", "Start", "EXP.", "URL", "Published Date", "Clients", "Status", "REMARK"]]);
  assert.ok(h);
  assert.equal(h.columns.linkUrl, 6);
  assert.equal(h.columns.siteUrl, undefined);
  assert.equal(h.columns.booker, undefined);
});
t("header: Vendor + Website + Link URL -> website = vendor column, siteUrl = Website column", () => {
  const h = findQuotaHeader([["Type", "Vendor", "Website", "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "Clients", "Status", "REMARK"]]);
  assert.ok(h);
  assert.equal(h.columns.website, 1);
  assert.equal(h.columns.siteUrl, 2);
  assert.equal(h.columns.linkUrl, 7);
});
t("header: siteUrl needs an exact site-URL header, not a header that merely mentions web / site / domain", () => {
  const h = findQuotaHeader([["Type", "Website", "Domain Authority", "Website traffic", "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "Clients", "Status", "REMARK"]]);
  assert.ok(h);
  assert.equal(h.columns.website, 1);
  assert.equal(h.columns.siteUrl, undefined);
  assert.equal(h.columns.linkUrl, 8);
  for (const name of ["Domain", "Site URL", "Website URL", "URL เว็บไซต์", "โดเมน"]) {
    const g = findQuotaHeader([["Type", "Vendor", name, "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "Clients", "Status", "REMARK"]]);
    assert.equal(g?.columns.siteUrl, 2, name);
  }
});
t("header: site URL column + a link column headed Live URL -> URL = siteUrl, Live URL = linkUrl", () => {
  const h = findQuotaHeader([["Type", "Website", "URL", "Price / Link", "Unit", "Start", "EXP.", "Live URL", "Published Date", "Clients", "Status", "REMARK"]]);
  assert.ok(h);
  assert.equal(h.columns.siteUrl, 2);
  assert.equal(h.columns.linkUrl, 7);
  // two link-like headers, none a site-URL name: the first is the link column, no siteUrl
  const g = findQuotaHeader([["Type", "Website", "Price / Link", "Unit", "Start", "EXP.", "Post URL", "Live URL", "Published Date", "Clients", "Status", "REMARK"]]);
  assert.equal(g?.columns.linkUrl, 6);
  assert.equal(g?.columns.siteUrl, undefined);
});
// ── ชีทจริง 2026-12: คอลัมน์ B หัว "Name" = ชื่อ vendor, คอลัมน์ C = URL ของเว็บ ──
const tail = ["Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "ชื่อผู้จอง", "Clients", "Status", "REMARK"];
t("header: column B headed Name is the vendor column, whatever column C is called", () => {
  for (const c of ["URL", "Website", "Website URL", "Link", "Domain", "เว็บไซต์", "URL Website (TH)", "Vendor URL"]) {
    const h = findQuotaHeader([["Type", "Name", c, ...tail]]);
    assert.ok(h, c);
    assert.deepEqual(h.columns, {
      type: 0, website: 1, siteUrl: 2, price: 3, unit: 4, start: 5, expire: 6,
      linkUrl: 7, publishedDate: 8, booker: 9, client: 10, status: 11, remark: 12,
    }, c);
  }
});
t("header: Name wins over a Website column that comes first", () => {
  const h = findQuotaHeader([["Type", "Website", "Name", ...tail]]);
  assert.ok(h);
  assert.equal(h.columns.website, 2);
  assert.equal(h.columns.siteUrl, 1);
});
t("header: Name without a URL column -> vendor column, no siteUrl", () => {
  const h = findQuotaHeader([["Type", "Name", "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "Clients", "Status", "REMARK"]]);
  assert.ok(h);
  assert.equal(h.columns.website, 1);
  assert.equal(h.columns.siteUrl, undefined);
  for (const name of ["ชื่อ", "Vendor Name", "ชื่อเว็บไซต์", "Publisher"]) {
    const g = findQuotaHeader([["Type", name, "URL", ...tail]]);
    assert.equal(g?.columns.website, 1, name);
    assert.equal(g?.columns.siteUrl, 2, name);
  }
});
t("header: Client name / ชื่อผู้จอง are never the vendor column", () => {
  const h = findQuotaHeader([["Type", "Website", "Price / Link", "Unit", "Start", "EXP.", "Link URL", "Published Date", "ชื่อผู้จอง", "Client name", "Status", "REMARK"]]);
  assert.ok(h);
  assert.equal(h.columns.website, 1);
  assert.equal(h.columns.booker, 8);
  assert.equal(h.columns.client, 9);
});
t("header: a column headed Link next to Link URL does not take the link column", () => {
  const h = findQuotaHeader([["Type", "Name", "Link", ...tail]]);
  assert.equal(h?.columns.linkUrl, 7);
  assert.equal(h?.columns.siteUrl, 2);
  // an old sheet whose only link column is headed Link keeps it as the link column
  const g = findQuotaHeader([["Type", "Website", "Price / Link", "Unit", "Start", "EXP.", "Link", "Published Date", "Clients", "Status", "REMARK"]]);
  assert.equal(g?.columns.linkUrl, 6);
  assert.equal(g?.columns.siteUrl, undefined);
});
t("header: no vendor column, column C headed Domain -> siteUrl = C, no website", () => {
  const h = findQuotaHeader([["Type", "", "Domain", ...tail]]);
  assert.ok(h);
  assert.equal(h.columns.website, undefined);
  assert.equal(h.columns.siteUrl, 2);
  assert.equal(h.columns.linkUrl, 7);
  // ไม่มีคอลัมน์ Link URL ก็ยังหา Domain เจอ
  const g = findQuotaHeader([["Type", "Domain", "Price / Link", "Unit", "Start", "EXP.", "Published Date", "Clients", "Status", "REMARK"]]);
  assert.ok(g);
  assert.equal(g.columns.siteUrl, 1);
  assert.equal(g.columns.linkUrl, undefined);
});
t("parse: no vendor column -> each Domain cell starts a package, sites from Domain", () => {
  const p = parseQuotaTab("Status Contracts List 2026", [
    ["Type", "", "Domain", ...tail],
    ["News", "", "https://www.a.example.com", "5,000 THB", 1, "", "", "", "", "", "", "", ""],
    ["News", "", "https://www.b.example.com", "9,000 THB", 2, "", "", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", ""],
  ]);
  assert.ok(p);
  assert.deepEqual(p.packages.map((x) => x.websites), [["https://www.a.example.com"], ["https://www.b.example.com"]]);
  assert.deepEqual(p.packages.map((x) => x.units), [1, 2]);
});
t("header: budget log layout (Website / Media, no Name) keeps its mapping", () => {
  const h = findQuotaHeader([["Date", "Client", "Project", "Website / Media", "Type", "Cost (THB)", "Anchor Text", "Status", "Note"]]);
  assert.ok(h);
  assert.equal(h.columns.website, 3);
  assert.equal(h.columns.client, 1);
  assert.equal(h.columns.siteUrl, undefined);
});
t("parse real layout: vendor name from the merged Name cell, sites from it when the URL column is blank", () => {
  const p = parseQuotaTab("Status Contracts List 2026", [
    ["Type", "Name", "URL", ...tail],
    ["News", WEB, "", "80,000 THB\n2,666/Link", 3, "1 Nov 2026", "1 Nov 2027", "", "", "", "CVC", "On Process", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", ""],
  ]);
  assert.ok(p);
  assert.equal(p.packages.length, 1);
  assert.equal(p.packages[0].vendorName, "Nectar");
  assert.equal(p.packages[0].type, "News");
  assert.equal(p.packages[0].websites.length, 5);
});
t("parse real layout: URL column filled -> vendor still from Name, site from URL", () => {
  const p = parseQuotaTab("Status Contracts List 2026", [
    ["Type", "Name", "URL", ...tail],
    ["News", "Nectar", "www.example.com", "5,000/Link", 2, "1 Nov 2026", "1 Nov 2027", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["", "", "www.example.org", "3,000/Link", 1, "", "", "", "", "", "", "", ""],
  ]);
  assert.ok(p);
  assert.equal(p.packages.length, 2);
  assert.deepEqual(p.packages.map((x) => x.vendorName), ["Nectar", "Nectar"]);
  assert.deepEqual(p.packages.map((x) => x.websites), [["www.example.com"], ["www.example.org"]]);
});

t("header: booker + siteUrl alone do not make a header", () => {
  assert.equal(findQuotaHeader([["Type", "Website", "URL", "ชื่อผู้จอง", "Clients", "Status"]]), null);
  assert.equal(findQuotaHeader([["Type", "Website", "Link URL", "URL", "ชื่อผู้จอง", "Clients", "Status"]]), null);
});
t("header: booker spellings are not taken as client", () => {
  const h = findQuotaHeader([["Type", "Website", "Price", "Unit", "Start", "EXP.", "Link URL", "Booked By", "Clients", "Status", "REMARK"]]);
  assert.equal(h?.columns.booker, 7);
  assert.equal(h?.columns.client, 8);
});

const EX13: unknown[][] = [
  HEAD13,
  ["News", "Nectar", "www.a.example.com (TH-EN)\nwww.b.example.com (EN Only)", "80,000 THB", 3, "1 Nov 2026", "1 Nov 2027",
    "https://a.example.com/x", "3 November 2026", "Somchai", "CVC", "Published", "note"],
  ["", "", "", "", "", "", "", "", "", "Malee", "", "", ""],
  ["", "", "", "", "", "", "", "", "", "", "", "", ""],
];
t("parse new layout: siteUrl, websites from the URL cell, vendor name, booker", () => {
  const tab = parseQuotaTab("N", EX13)!;
  assert.equal(tab.packages.length, 1);
  const p = tab.packages[0];
  assert.equal(p.siteUrl, "www.a.example.com (TH-EN)\nwww.b.example.com (EN Only)");
  assert.deepEqual(p.websites, ["www.a.example.com (TH-EN)", "www.b.example.com (EN Only)"]);
  assert.equal(p.vendorName, "Nectar");
  assert.equal(p.websiteText, "Nectar");
  assert.equal(p.units, 3);
  assert.equal(p.slots[0].booker, "Somchai");
  assert.equal(p.slots[1].booker, "Malee");
  assert.equal(p.slots[2].booker, "");
});
t("parse: booker alone does not count as used", () => {
  const p = parseQuotaTab("N", EX13)!.packages[0];
  assert.equal(p.slots[1].used, false);
  assert.equal(p.slots[1].published, false);
  assert.equal(p.slots[0].used, true);
  assert.equal(packageStats(p, "2026-11-16").used, 1);
});
t("parse: vendor name falls back to the first line of the website cell when it has no domain", () => {
  const rows: unknown[][] = [HEAD13, ["News", "Vendor X\nsecond line", "x.example.com", "", 1]];
  const p = parseQuotaTab("N", rows)!.packages[0];
  assert.equal(p.vendorName, "Vendor X");
  assert.deepEqual(p.websites, ["x.example.com"]);
});
t("parse: old layout has siteUrl '' and booker ''", () => {
  const p = parseQuotaTab("Tab1", example)!.packages[0];
  assert.equal(p.siteUrl, "");
  assert.equal(p.slots[0].booker, "");
  assert.equal(p.vendorName, "Nectar");
  assert.equal(p.websites.length, 5);
});
t("parse: implicit package has empty siteUrl", () => {
  const rows: unknown[][] = [HEAD13, ["", "", "", "", "", "", "", "u1", "", "", "C", "Published"]];
  const p = parseQuotaTab("N", rows)!.packages[0];
  assert.equal(p.siteUrl, "");
  assert.equal(p.type, "");
});
t("parse: blank vendor cell over several URL blocks inherits vendor, type and dates from the previous package", () => {
  const rows: unknown[][] = [
    HEAD13,
    ["News", "Vendor A", "a1.example.com", "1000", 2, "1 Nov 2026", "1 Nov 2027", "u1"],
    ["", "", "", "", "", "", "", "u2"],
    ["", "", "a2.example.com", "500", 1, "", "", ""],
    ["", "", "a3.example.com", "", 1, "", "", "", "", "", "", "", ""],
    ["Blog", "Vendor B", "b1.example.com", "", 1, "2 Dec 2026", "", ""],
    ["", "", "b2.example.com", "", 1, "", "5 Dec 2027", ""],
  ];
  const pk = parseQuotaTab("N", rows)!.packages;
  assert.equal(pk.length, 5);
  assert.equal(pk[0].vendorName, "Vendor A");
  assert.equal(pk[1].websiteText, "");
  assert.equal(pk[1].vendorName, "Vendor A");
  assert.equal(pk[1].type, "News");
  assert.equal(pk[1].startDate, "2026-11-01");
  assert.equal(pk[1].startText, "1 Nov 2026");
  assert.equal(pk[1].expireDate, "2027-11-01");
  assert.deepEqual(pk[1].websites, ["a2.example.com"]);
  assert.equal(pk[1].priceText, "500"); // ราคาไม่สืบ
  assert.equal(pk[2].vendorName, "Vendor A"); // สืบต่อเป็นทอด
  assert.equal(pk[2].type, "News");
  assert.equal(pk[3].vendorName, "Vendor B");
  assert.equal(pk[3].type, "Blog");
  assert.equal(pk[4].vendorName, "Vendor B");
  assert.equal(pk[4].type, "Blog");
  assert.equal(pk[4].startDate, "2026-12-02");
  assert.equal(pk[4].expireDate, "2027-12-05"); // ช่อง EXP. ของบล็อกนี้ไม่ว่าง ใช้ค่าของตัวเอง
});
t("parse: own type / dates win over the inherited ones", () => {
  const rows: unknown[][] = [
    HEAD13,
    ["News", "Vendor A", "a1.example.com", "", 1, "1 Nov 2026", "1 Nov 2027"],
    ["PR", "", "a2.example.com", "", 1, "1 Jan 2026", "1 Jan 2027"],
  ];
  const b = parseQuotaTab("N", rows)!.packages[1];
  assert.equal(b.vendorName, "Vendor A");
  assert.equal(b.type, "PR");
  assert.equal(b.startDate, "2026-01-01");
  assert.equal(b.expireDate, "2027-01-01");
});
t("parse: no inheritance without a previous non-implicit package or without a URL", () => {
  const first: unknown[][] = [HEAD13, ["", "", "a.example.com", "", 1]];
  assert.equal(parseQuotaTab("N", first)!.packages[0].vendorName, "");
  const implicit: unknown[][] = [HEAD13, ["", "", "", "", "", "", "", "u1", "", "", "C"], ["", "", "a.example.com", "", 1]];
  const pk = parseQuotaTab("N", implicit)!.packages;
  assert.equal(pk.length, 2);
  assert.equal(pk[1].vendorName, "");
  assert.equal(pk[1].type, "");
  const noUrl: unknown[][] = [HEAD13, ["News", "Vendor A", "a.example.com", "", 1], ["PR", "", "", "", 1]];
  assert.equal(parseQuotaTab("N", noUrl)!.packages[1].vendorName, "");
});
t("parse: each URL row starts its own block", () => {
  const rows: unknown[][] = [HEAD13, ["News", "V", "a.example.com", "", ""], ["", "", "b.example.com", "", ""]];
  const pk = parseQuotaTab("N", rows)!.packages;
  assert.equal(pk.length, 2);
  assert.equal(pk[0].units, 1);
  assert.equal(pk[1].rowNumber, 3);
});

// ── dates ──
t("date serial 46327", () => {
  assert.deepEqual(parseSheetDate(46327), { iso: "2026-11-01", text: "1 Nov 2026" });
});
t("date ISO and slash-year-first", () => {
  assert.equal(parseSheetDate("2026-11-03").iso, "2026-11-03");
  assert.equal(parseSheetDate("2026/1/5").iso, "2026-01-05");
});
t("date English month names", () => {
  assert.equal(parseSheetDate("3 November 2026").iso, "2026-11-03");
  assert.equal(parseSheetDate("1 Nov 2026").iso, "2026-11-01");
  assert.equal(parseSheetDate("1 nov. 2026").iso, "2026-11-01");
  assert.equal(parseSheetDate("3 Nov, 2026").iso, "2026-11-03");
  assert.equal(parseSheetDate("3 Nov, 2026").text, "3 Nov, 2026");
});
t("date Thai month, Buddhist year", () => {
  assert.equal(parseSheetDate("3 พฤศจิกายน 2569").iso, "2026-11-03");
  assert.equal(parseSheetDate("3 พ.ย. 2569").iso, "2026-11-03");
  assert.equal(parseSheetDate("15 ม.ค. 2569").iso, "2026-01-15");
});
t("date numeric day-first", () => {
  assert.equal(parseSheetDate("3/11/2026").iso, "2026-11-03");
  assert.equal(parseSheetDate("3-11-2026").iso, "2026-11-03");
  assert.equal(parseSheetDate("3.11.2026").iso, "2026-11-03");
  assert.equal(parseSheetDate("3/11/2569").iso, "2026-11-03");
  assert.equal(parseSheetDate("3/11/26").iso, "2026-11-03");
});
t("date invalid / empty / garbage", () => {
  assert.deepEqual(parseSheetDate("31/2/2026"), { iso: null, text: "31/2/2026" });
  assert.deepEqual(parseSheetDate("soon"), { iso: null, text: "soon" });
  assert.deepEqual(parseSheetDate(""), { iso: null, text: "" });
  assert.deepEqual(parseSheetDate(null), { iso: null, text: "" });
  assert.deepEqual(parseSheetDate(undefined), { iso: null, text: "" });
  assert.equal(parseSheetDate(5).iso, null);
});
t("serial with fraction ignores fraction", () => {
  assert.equal(parseSheetDate(46327.75).iso, "2026-11-01");
});
t("formatQuotaDate", () => {
  assert.equal(formatQuotaDate("2026-11-01", "short"), "1 Nov 2026");
  assert.equal(formatQuotaDate("2026-11-03", "long"), "3 November 2026");
  assert.equal(formatQuotaDate("bad", "short"), "bad");
  assert.equal(formatQuotaDate("2026-02-31", "long"), "2026-02-31");
});

// ── price ──
t("price total + per link", () => {
  assert.deepEqual(parsePriceText("80,000 THB\n2,666/Link", 30), { text: "80,000 THB\n2,666/Link", totalPrice: 80000, pricePerLink: 2666 });
});
t("price variants", () => {
  assert.equal(parsePriceText("2,666 / link", null).pricePerLink, 2666);
  assert.equal(parsePriceText("2,666 per link", null).totalPrice, null);
  assert.equal(parsePriceText("1,500 ต่อลิงก์", null).pricePerLink, 1500);
  assert.equal(parsePriceText("1,500/ลิงก์", null).pricePerLink, 1500);
  assert.equal(parsePriceText("12.5/LINK", null).pricePerLink, 12.5);
});
t("price pure number derives per link", () => {
  assert.deepEqual(parsePriceText(80000, 30), { text: "80000", totalPrice: 80000, pricePerLink: 2667 });
  assert.deepEqual(parsePriceText(80000, null), { text: "80000", totalPrice: 80000, pricePerLink: null });
});
t("price per link derives total", () => {
  assert.equal(parsePriceText("500/link", 10).totalPrice, 5000);
  assert.equal(parsePriceText("500/link", 0).totalPrice, null);
});
t("price nothing", () => {
  assert.deepEqual(parsePriceText("", 5), { text: "", totalPrice: null, pricePerLink: null });
  assert.deepEqual(parsePriceText("TBD", 5), { text: "TBD", totalPrice: null, pricePerLink: null });
  assert.equal(parsePriceText(null, null).totalPrice, null);
});

// ── website ──
t("website full", () => {
  const w = parseWebsiteText(WEB);
  assert.equal(w.vendorName, "Nectar");
  assert.equal(w.websites[0], "www.bltbangkok.com (TH-EN)");
  assert.equal(w.websites.length, 5);
});
t("website variants", () => {
  assert.deepEqual(parseWebsiteText("example.com"), { text: "example.com", vendorName: "", websites: ["example.com"] });
  assert.deepEqual(parseWebsiteText("Vendor only"), { text: "Vendor only", vendorName: "Vendor only", websites: [] });
  assert.deepEqual(parseWebsiteText("  \n A \r\n\n b.co \n"), { text: "A \r\n\n b.co", vendorName: "A", websites: ["b.co"] });
  assert.deepEqual(parseWebsiteText(null), { text: "", vendorName: "", websites: [] });
});

// ── units ──
t("parseUnits", () => {
  assert.equal(parseUnits(30), 30);
  assert.equal(parseUnits(30.9), 30);
  assert.equal(parseUnits("30"), 30);
  assert.equal(parseUnits("30 links"), 30);
  assert.equal(parseUnits("30 ลิงก์"), 30);
  assert.equal(parseUnits(0), null);
  assert.equal(parseUnits("0"), null);
  assert.equal(parseUnits(""), null);
  assert.equal(parseUnits("abc"), null);
  assert.equal(parseUnits(null), null);
});

// ── A1 ──
t("a1Range quoting", () => {
  assert.equal(a1Range("My Tab", 6, 5), "'My Tab'!G5");
  assert.equal(a1Range("My Tab", 6, 5, 10, 7), "'My Tab'!G5:K7");
  assert.equal(a1Range("It's", 0, 1), "'It''s'!A1");
  assert.equal(a1Range("T", 6, 5, 10), "'T'!G5:K5");
  assert.equal(a1Range("T", 6, 5, undefined, 9), "'T'!G5:G9");
});
t("columnLetter", () => {
  assert.equal(columnLetter(0), "A");
  assert.equal(columnLetter(25), "Z");
  assert.equal(columnLetter(26), "AA");
  assert.equal(columnLetter(27), "AB");
  assert.equal(columnLetter(701), "ZZ");
  assert.equal(columnLetter(702), "AAA");
});

// ── packageStats ──
t("stats expired", () => {
  const p = parseQuotaTab("T", [HEAD, ["News", "", "", 5, "1 Jan 2025", "1 Jan 2026", "u"]])!.packages[0];
  const s = packageStats(p, "2026-11-16");
  assert.equal(s.expired, true);
  assert.equal(s.remaining, 4);
  assert.equal(s.usable, 0);
  assert.equal(packageStats(p, "2026-01-01").expired, false);
});
t("stats reserved", () => {
  const rows: unknown[][] = [
    HEAD,
    ["News", "", "", 5, "", "", "", "", "C", "On Process"],
    ["", "", "", "", "", "", "", "", "D", "On Process"],
    ["", "", "", "", "", "", "https://x", "", "E", "On Process"],
  ];
  const p = parseQuotaTab("T", rows)!.packages[0];
  const s = packageStats(p, "2026-01-01", new Set([0, 1, 2, 3]));
  assert.equal(s.used, 3);
  assert.equal(s.reserved, 2); // ช่อง 2 มีลิงก์แล้ว, ช่อง 3 ไม่ถูกใช้
  assert.equal(packageStats(p, "2026-01-01").reserved, 0);
});
t("stats unknown units", () => {
  const p = parseQuotaTab("T", [HEAD, ["News", "", "", "", "", "", "u"]])!.packages[0];
  const s = packageStats(p, "2026-01-01");
  assert.equal(s.remaining, null);
  assert.equal(s.usable, null);
});

t("last package with empty unit and no used slot: rowCount 0, no slots (still owns its row)", () => {
  const rows: unknown[][] = [
    HEAD,
    ["News", "a.com", "", 2, "", "", "https://x", "", "C", "Published"],
    [],
    ["PR", "b.com", "500", "", "", ""],
  ];
  const parsed = parseQuotaTab("T", rows)!;
  assert.equal(parsed.packages.length, 2);
  const last = parsed.packages[1];
  assert.equal(last.rowNumber, 4);
  assert.equal(last.units, null);
  assert.equal(last.rowCount, 0);
  assert.equal(last.slots.length, 0);
  // ผู้เรียกที่หาแถวสุดท้ายของก้อนต้องนับอย่างน้อย 1 แถว (ดู blockLastRow ใน quota-write.ts)
  assert.equal(last.rowNumber + Math.max(last.rowCount, last.slots.length, 1) - 1, 4);
});

// ── vendor group: one vendor cell merged over several websites ──
const GROUP_HEAD = ["Type", "Vendor", "Website", "Price", "Unit", "Start Date", "Expire", "Link URL", "Published Date", "ชื่อผู้จอง", "Clients", "Status", "REMARK"];
const HUMAN_GROUP: unknown[][] = [
  ["News", "Vendor A\nnote line", "site-1", "8,000 THB", 7],
  ["", "", "site-2", "5,500 THB"],
  ["", "", "site-2", "5,500 THB"],
  ["", "", "site-3", "5,500 THB"],
  ["", "", "site-3", "5,500 THB"],
  ["", "", "site-4", "5,000 THB"],
  ["", "", "site-5", "9,000 THB"],
];
t("vendor group typed by a person: the head Unit is the group total, each website row counts once", () => {
  const before = ["News", "Vendor Z", "", "30,000 THB", 1];
  const after = ["News", "Vendor Y", "", "45,000 THB", 1];
  for (const [label, rows] of [["followed by another vendor", [before, ...HUMAN_GROUP, after]], ["last in the tab", [before, ...HUMAN_GROUP]]] as const) {
    const p = parseQuotaTab("T", [GROUP_HEAD, ...rows]);
    assert.ok(p, label);
    const g = p.packages.filter((k) => k.vendorName === "Vendor A");
    assert.deepEqual(g.map((k) => [k.rowNumber, k.siteUrl, k.units, k.rowCount, k.slots.length]), [
      [3, "site-1", 1, 1, 1], [4, "site-2", 1, 1, 1], [5, "site-2", 1, 1, 1], [6, "site-3", 1, 1, 1],
      [7, "site-3", 1, 1, 1], [8, "site-4", 1, 1, 1], [9, "site-5", 1, 1, 1],
    ], label);
    assert.equal(g.reduce((sum, k) => sum + (k.units ?? 0), 0), 7, `${label}: group total stays 7`);
    assert.ok(g.every((k) => k.groupHeadRow === 3), label);
    assert.deepEqual(g.map((k) => k.websiteText === ""), [false, true, true, true, true, true, true], label);
    assert.ok(g.slice(1).every((k) => k.type === "News" && k.inheritedFields?.includes("type")), label);
    assert.equal(g[0].inheritedFields, undefined, label);
    assert.deepEqual(g.map((k) => k.totalPrice), [8000, 5500, 5500, 5500, 5500, 5000, 9000], label);
    // แพ็กเกจรอบข้างไม่ถูกดึงเข้ากลุ่ม
    assert.equal(p.packages[0].vendorName, "Vendor Z");
    assert.equal(p.packages[0].groupHeadRow, undefined);
    if (rows.length > 8) {
      assert.equal(p.packages.at(-1)?.vendorName, "Vendor Y");
      assert.equal(p.packages.at(-1)?.groupHeadRow, undefined);
    }
  }
});

t("vendor group written by the system: every website has its own Unit, no group total", () => {
  const p = parseQuotaTab("T", [
    GROUP_HEAD,
    ["News", "Vendor A", "a.example.com", "5,500 THB", 1, "1 Jan 2026", "1 Jan 2027"],
    ["", "", "b.example.com", "11,000 THB", 2],
    ["", "", "", "", "", "", "", "https://b.example.com/post", "", "", "Acme", "Published"],
    ["", "", "c.example.com", "5,500/Link", 3],
    [],
    [],
    ["PR", "Vendor B", "d.example.com", "1,000 THB", 2],
    [],
  ]);
  assert.ok(p);
  assert.deepEqual(p.packages.map((k) => [k.rowNumber, k.vendorName, k.websiteText, k.siteUrl, k.units, k.rowCount, k.type, k.startDate, k.expireDate]), [
    [2, "Vendor A", "Vendor A", "a.example.com", 1, 1, "News", "2026-01-01", "2027-01-01"],
    [3, "Vendor A", "", "b.example.com", 2, 2, "News", "2026-01-01", "2027-01-01"],
    [5, "Vendor A", "", "c.example.com", 3, 3, "News", "2026-01-01", "2027-01-01"],
    [8, "Vendor B", "Vendor B", "d.example.com", 2, 2, "PR", null, null],
  ]);
  assert.ok(p.packages.every((k) => k.groupHeadRow === undefined));
  assert.deepEqual(p.packages.map((k) => k.inheritedFields), [undefined, ["type", "start", "expire"], ["type", "start", "expire"], undefined]);
  assert.deepEqual(p.packages.map((k) => [k.totalPrice, k.pricePerLink]), [[5500, 5500], [11000, 5500], [16500, 5500], [1000, 500]]);
  // ช่องที่ใช้แล้วของเว็บที่ 2 อยู่แถว 4 (แถวที่สองของเว็บนั้น)
  assert.equal(p.packages[1].slots[1].linkUrl, "https://b.example.com/post");
  assert.equal(packageStats(p.packages[1], "2026-06-01").remaining, 1);
});

t("vendor group: a head Unit that only covers its own rows is not a group total", () => {
  // หัวกลุ่ม 2 Unit กิน 2 แถว แล้วตามด้วยเว็บที่ไม่มี Unit — Unit ของหัวไม่ได้มากกว่าแถวของตัวเอง
  const p = parseQuotaTab("T", [
    GROUP_HEAD,
    ["News", "Vendor A", "a.example.com", "1,000 THB", 2],
    [],
    ["", "", "b.example.com", "1,000 THB"],
    [],
  ]);
  assert.ok(p);
  assert.deepEqual(p.packages.map((k) => [k.rowNumber, k.units, k.groupHeadRow]), [[2, 2, undefined], [4, null, undefined]]);
  assert.equal(p.packages[1].vendorName, "Vendor A");
});

// ── candidate ──
t("isQuotaTabCandidate", () => {
  assert.equal(isQuotaTabCandidate("MarsOS Log"), false);
  assert.equal(isQuotaTabCandidate("  marsos-data"), false);
  assert.equal(isQuotaTabCandidate(""), false);
  assert.equal(isQuotaTabCandidate("   "), false);
  assert.equal(isQuotaTabCandidate("Nectar"), true);
});

console.log(`\n${n} tests passed`);
