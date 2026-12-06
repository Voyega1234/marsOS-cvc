import assert from "node:assert/strict";
import { test } from "node:test";
import { validatePageBlueprint, validateSitePlan, youtubeId } from "./validate";
import type { BlueprintKnown } from "./validate";

const known: BlueprintKnown = {
  assetIds: new Set(["a1", "a2"]),
  pageKeys: new Set(["home", "contact"]),
  allowedUrls: new Set(["https://example.com/shop"]),
  refs: new Set(["c1", "c2"]),
};

const sec = (blocks: unknown[], extra: Record<string, unknown> = {}) => ({ role: "text", variant: "stacked", width: "boxed", bg: null, columns: [{ blocks }], ...extra });
const one = (block: unknown, k: BlueprintKnown = known) => validatePageBlueprint({ sections: [sec([block, { t: "heading", text: "Keep", level: 2 }])] }, k);

function blocksOf(r: ReturnType<typeof validatePageBlueprint>) {
  assert.equal(r.ok, true);
  return r.ok ? r.value.sections[0]?.columns[0]?.blocks ?? [] : [];
}

test("accepts a full valid blueprint", () => {
  const r = validatePageBlueprint(
    {
      sections: [
        {
          role: "hero", variant: "split-left", width: "full", bg: "color.primary", bgAssetId: "a1",
          columns: [
            { blocks: [{ t: "heading", text: "Hello", level: 1 }, { t: "text", paras: ["One", "Two"], bullets: ["x", "y"], ordered: true }, { t: "button", label: "Go", to: "page:home", style: "primary" }] },
            { blocks: [{ t: "image", assetId: "a1", alt: "A", aspect: "16:9" }] },
          ],
        },
        sec([
          { t: "cards", columns: 3, items: [{ title: "T", body: "B", price: "10", assetId: "a2", icon: "bolt", to: "channel:phone" }] },
          { t: "faq", items: [{ q: "Q", a: "A" }] },
          { t: "table", header: ["a", "b"], rows: [["1", "2"]] },
          { t: "steps", items: [{ title: "S", body: "B" }] },
          { t: "video", url: "https://youtu.be/dQw4w9WgXcQ" },
          { t: "channels", kinds: ["phone", "email"] },
          { t: "spacer", size: "space.section" },
          { t: "ref", ref: "c1" },
        ]),
      ],
    },
    known,
  );
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.dropped.length, 0, r.dropped.join("; "));
    assert.equal(r.value.sections.length, 2);
    assert.equal(r.value.sections[0]?.bgAssetId, "a1");
  }
});

test("unknown block type is dropped and described", () => {
  const r = validatePageBlueprint({ sections: [sec([{ t: "heading", text: "Keep", level: 2 }, { t: "foo" }])] }, known);
  assert.equal(r.ok && r.dropped.includes('section 1 block 2: unknown block type "foo"'), true);
});

test("unknown role and variant fall back", () => {
  const r = validatePageBlueprint({ sections: [sec([{ t: "heading", text: "x", level: 1 }], { role: "weird", variant: "odd", width: "wide", bg: "#fff" })] }, known);
  assert.ok(r.ok);
  if (r.ok) {
    const s = r.value.sections[0];
    assert.equal(s?.role, "text");
    assert.equal(s?.variant, "stacked");
    assert.equal(s?.width, "boxed");
    assert.equal(s?.bg, null);
  }
});

test("unknown asset drops the image, and only the card image on a card", () => {
  const img = blocksOf(one({ t: "image", assetId: "nope", alt: "x", aspect: "auto" }));
  assert.equal(img.some((b) => b.t === "image"), false);
  const cards = blocksOf(one({ t: "cards", columns: 2, items: [{ title: "T", body: "B", assetId: "nope" }] }));
  const c = cards[0];
  assert.equal(c?.t, "cards");
  if (c?.t === "cards") assert.equal(c.items[0]?.assetId, undefined);
});

test("button targets: page, channel, allowed url ok; others dropped", () => {
  const mk = (to: string) => blocksOf(one({ t: "button", label: "Go", to, style: "secondary" })).some((b) => b.t === "button");
  assert.equal(mk("page:home"), true);
  assert.equal(mk("page:ghost"), false);
  assert.equal(mk("channel:phone"), true);
  assert.equal(mk("channel:fax"), false);
  assert.equal(mk("https://example.com/shop"), true);
  assert.equal(mk("https://evil.example/x"), false);
  assert.equal(mk("javascript:alert(1)"), false);
});

test("video: youtube only, normalised", () => {
  const ok = blocksOf(one({ t: "video", url: "https://www.youtube.com/embed/dQw4w9WgXcQ?x=1" }));
  const v = ok[0];
  assert.equal(v?.t === "video" && v.url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(blocksOf(one({ t: "video", url: "https://vimeo.com/123" })).some((b) => b.t === "video"), false);
});

test("ref blocks need a known ref", () => {
  assert.equal(blocksOf(one({ t: "ref", ref: "c1" })).some((b) => b.t === "ref"), true);
  assert.equal(blocksOf(one({ t: "ref", ref: "c9" })).some((b) => b.t === "ref"), false);
  assert.equal(blocksOf(one({ t: "ref", ref: "c1" }, { ...known, refs: undefined })).some((b) => b.t === "ref"), false);
});

test("caps, angle brackets and decoration", () => {
  const long = "x".repeat(500);
  const r = blocksOf(one({ t: "heading", text: `${long}`, level: 9 }));
  const h = r[0];
  assert.equal(h?.t === "heading" && h.text.length, 200);
  assert.equal(h?.t === "heading" && h.level, 4);
  const t = blocksOf(one({ t: "text", paras: ["<script>alert(1)</script> Fast — sure ✅", ...Array(20).fill("p")] }));
  const tb = t[0];
  assert.ok(tb?.t === "text");
  if (tb?.t === "text") {
    assert.equal(tb.paras.length, 10);
    const joined = tb.paras.join(" ");
    assert.ok(!/[<>]/.test(joined) && !joined.includes("—") && !joined.includes("✅"));
  }
});

test("limits on sections, columns and blocks", () => {
  const many = Array.from({ length: 20 }, () => sec([{ t: "heading", text: "x", level: 2 }]));
  const r = validatePageBlueprint({ sections: many }, known);
  assert.ok(r.ok && r.value.sections.length === 16);
  const cols = validatePageBlueprint({ sections: [{ role: "text", columns: Array.from({ length: 6 }, () => ({ blocks: [{ t: "heading", text: "x", level: 2 }] })) }] }, known);
  assert.ok(cols.ok && cols.value.sections[0]?.columns.length === 4);
  const blocks = validatePageBlueprint({ sections: [sec(Array.from({ length: 15 }, () => ({ t: "heading", text: "x", level: 2 })))] }, known);
  assert.ok(blocks.ok && blocks.value.sections[0]?.columns[0]?.blocks.length === 12);
});

test("ok:false cases", () => {
  assert.equal(validatePageBlueprint(null, known).ok, false);
  assert.equal(validatePageBlueprint([], known).ok, false);
  assert.equal(validatePageBlueprint({}, known).ok, false);
  assert.equal(validatePageBlueprint({ sections: [] }, known).ok, false);
  assert.equal(validatePageBlueprint({ sections: [sec([{ t: "nope" }])] }, known).ok, false);
});

test("bad table rows, faq items and cards are dropped one by one", () => {
  const tb = blocksOf(one({ t: "table", header: ["a"], rows: ["x", ["1", "2", "3", "4", "5", "6"], []] }));
  const t0 = tb[0];
  assert.ok(t0?.t === "table");
  if (t0?.t === "table") {
    assert.equal(t0.rows.length, 1);
    assert.equal(t0.rows[0]?.length, 5);
  }
  const faq = blocksOf(one({ t: "faq", items: [{ q: "q" }, { q: "q", a: "a" }] }));
  assert.ok(faq[0]?.t === "faq" && faq[0].items.length === 1);
  const cards = blocksOf(one({ t: "cards", columns: 3, items: [{ body: "x" }, { title: "ok", body: "b" }] }));
  assert.ok(cards[0]?.t === "cards" && cards[0].items.length === 1);
});

test("youtubeId variants", () => {
  const id = "dQw4w9WgXcQ";
  for (const u of [
    `https://www.youtube.com/watch?v=${id}`, `http://youtube.com/watch?v=${id}&t=3`, `https://www.youtube.com/watch?feature=x&v=${id}`,
    `https://youtu.be/${id}`, `https://youtu.be/${id}?si=abc`, `https://www.youtube.com/embed/${id}`, `https://www.youtube.com/shorts/${id}`, `https://m.youtube.com/watch?v=${id}`,
  ]) assert.equal(youtubeId(u), id, u);
  for (const u of ["", "https://example.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/short", "https://www.youtube.com/watch?v=dQw4w9WgXcQextra", "not a url"]) assert.equal(youtubeId(u), null, u);
});

/* ---------- site plan ---------- */

const pk = { assetIds: new Set(["a1"]), sourceRefs: new Set(["S1", "S2"]) };
const planSec = { role: "hero", brief: "b", sourceRefs: ["S1"], assetIds: ["a1"] };

test("site plan: valid plan, nav defaults to all keys", () => {
  const r = validateSitePlan({ pages: [{ key: "home", title: "Home", slug: "", purpose: "p", sections: [planSec] }, { key: "about-us", title: "About", slug: "about", purpose: "", sections: [planSec] }], styleNotes: "calm" }, pk);
  assert.ok(r.ok);
  if (r.ok) {
    assert.deepEqual(r.value.nav, ["home", "about-us"]);
    assert.equal(r.value.pages[0]?.slug, "");
    assert.equal(r.value.styleNotes, "calm");
  }
});

test("site plan: duplicate keys, bad keys, bad slugs, unknown refs", () => {
  const r = validateSitePlan(
    {
      pages: [
        { key: "home", title: "Home", slug: "", sections: [{ ...planSec, sourceRefs: ["S1", "S9", "x"], assetIds: ["a1", "zz"] }] },
        { key: "home", title: "Dup", slug: "d", sections: [planSec] },
        { key: "Bad Key", title: "B", slug: "b", sections: [planSec] },
        { key: "shop", title: "Shop", slug: "Bad Slug!", sections: [planSec] },
        { key: "empty", title: "E", slug: "e", sections: [] },
      ],
      nav: ["shop", "home", "ghost", "shop"],
    },
    pk,
  );
  assert.ok(r.ok);
  if (r.ok) {
    assert.deepEqual(r.value.pages.map((p) => p.key), ["home", "shop"]);
    assert.deepEqual(r.value.pages[0]?.sections[0]?.sourceRefs, ["S1"]);
    assert.deepEqual(r.value.pages[0]?.sections[0]?.assetIds, ["a1"]);
    assert.equal(r.value.pages[1]?.slug, "shop");
    assert.deepEqual(r.value.nav, ["shop", "home"]);
    assert.ok(r.dropped.some((d) => d.includes("duplicate key")));
  }
});

test("site plan: ok:false cases and caps", () => {
  assert.equal(validateSitePlan("x", pk).ok, false);
  assert.equal(validateSitePlan({ pages: [] }, pk).ok, false);
  const many = Array.from({ length: 12 }, (_, i) => ({ key: `p${i}`, title: "t", slug: `p${i}`, sections: [planSec] }));
  const r = validateSitePlan({ pages: many, styleNotes: "x".repeat(900) }, pk);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.value.pages.length, 8);
    assert.equal(r.value.styleNotes.length, 600);
  }
});
