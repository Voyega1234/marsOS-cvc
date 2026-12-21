import { test } from "node:test";
import assert from "node:assert/strict";
import { analyseMentions, buildAuthorIndex, buildTargets, hasPromo, namesIn, parseMentions, type CommentLite } from "./mentions";

const targets = (o: { brandName?: string | null; brandAliases?: string[]; competitors?: Array<{ name: string; aliases?: string[] }> }) =>
  buildTargets({
    brandName: o.brandName ?? null,
    brandAliases: o.brandAliases ?? [],
    competitors: (o.competitors ?? []).map((c) => ({ name: c.name, aliases: c.aliases ?? [] })),
  });

const c = (postId: string, authorKey: string | null, text: string): CommentLite => ({ postId, authorKey, text });

test("Thai names are found without spaces around them", () => {
  const t = targets({ competitors: [{ name: "อเนสซ่า" }] });
  assert.deepEqual(namesIn("ใช้อเนสซ่ามาแล้วดีมากค่ะ", t), ["อเนสซ่า"]);
  assert.deepEqual(namesIn("ครีมกันแดดดีๆ", t), []);
});

test("Latin names need a word boundary: a short name inside a longer word does not match", () => {
  const t = targets({ competitors: [{ name: "Eve" }, { name: "Biore" }] });
  assert.deepEqual(namesIn("I use it every day", t), []);
  assert.deepEqual(namesIn("never believe", t), []);
  assert.deepEqual(namesIn("try Eve today", t), ["Eve"]);
  assert.deepEqual(namesIn("(eve)", t), ["Eve"]);
  assert.deepEqual(namesIn("BIORE ดีนะ", t), ["Biore"]);
  assert.deepEqual(namesIn("biorex", t), []);
});

test("spacing and hyphens in a name do not matter", () => {
  const t = targets({ competitors: [{ name: "La Roche-Posay" }] });
  assert.deepEqual(namesIn("larocheposay กันแดด", t), ["La Roche-Posay"]);
  assert.deepEqual(namesIn("la roche posay", t), ["La Roche-Posay"]);
});

test("aliases find the same competitor under its main name", () => {
  const t = targets({ competitors: [{ name: "Anessa", aliases: ["อเนสซ่า", "anessa th"] }] });
  assert.deepEqual(namesIn("ชอบ อเนสซ่า", t), ["Anessa"]);
  assert.deepEqual(namesIn("anessa th ok", t), ["Anessa"]);
});

test("names that are empty or one character long are never targets", () => {
  assert.deepEqual(targets({ competitors: [{ name: "" }, { name: "x" }, { name: " - " }] }), []);
});

test("regex characters in a name are taken literally", () => {
  const t = targets({ competitors: [{ name: "C++ (pro)" }] });
  assert.deepEqual(namesIn("I like c++ (pro) a lot", t), ["C++ (pro)"]);
  assert.deepEqual(namesIn("c pro", t), []);
});

test("own brand is separate from competitors and may come from the first alias", () => {
  const t = targets({ brandName: "Mine", competitors: [{ name: "Other" }] });
  const r = analyseMentions({ postText: "", comments: [c("p", "a", "Mine is good"), c("p", "b", "Other is ok")], targets: t });
  assert.equal(r.own?.name, "Mine");
  assert.equal(r.own?.count, 1);
  assert.deepEqual(r.competitors.map((e) => e.name), ["Other"]);
  const t2 = targets({ brandName: null, brandAliases: ["Alias Brand"] });
  assert.equal(t2[0].name, "Alias Brand");
  assert.equal(t2[0].own, true);
});

test("a name only in the post counts as inPost with no comments", () => {
  const t = targets({ competitors: [{ name: "Biore" }] });
  const r = analyseMentions({ postText: "รีวิว Biore", comments: [], targets: t });
  assert.equal(r.competitors[0].inPost, true);
  assert.equal(r.competitors[0].count, 0);
  assert.equal(r.competitors[0].sample, null);
});

test("nobody mentioned gives an empty summary", () => {
  const t = targets({ brandName: "Mine", competitors: [{ name: "Other" }] });
  assert.deepEqual(analyseMentions({ postText: "hello", comments: [c("p", "a", "hi")], targets: t }), { competitors: [], own: null });
});

test("promo signals", () => {
  for (const s of [
    "ดูที่ https://shope.ee/x",
    "สั่งที่ shopee ได้เลย",
    "ไลน์ไอดี abc123",
    "ทักแชทมาได้เลย",
    "โทร 081-234-5678",
    "ใช้โค้ดส่วนลดนะ",
    "DM me",
    "แอดไลน์ @shop99",
  ])
    assert.equal(hasPromo(s), true, s);
  for (const s of ["ใช้แล้วดีมาก", "ราคา 1,200 บาท", "ถึงบ้านแล้ว", ""]) assert.equal(hasPromo(s), false, s);
});

test("a promo comment marks the competitor with the promo signal and is the sample", () => {
  const t = targets({ competitors: [{ name: "Anessa" }] });
  const r = analyseMentions({
    postText: "",
    comments: [c("p", "a", "Anessa ดีนะ"), c("p", "b", "Anessa ทักแชทมาเลย   ราคาดี\n\nมาก")],
    targets: t,
  });
  assert.deepEqual(r.competitors[0].signals, ["promo"]);
  assert.equal(r.competitors[0].sample, "Anessa ทักแชทมาเลย ราคาดี มาก");
});

test("repeat: the same person names it twice in one post", () => {
  const t = targets({ competitors: [{ name: "Anessa" }] });
  const r = analyseMentions({ postText: "", comments: [c("p", "a", "Anessa ดี"), c("p", "a", "Anessa จริง"), c("p", "b", "Anessa")], targets: t });
  assert.deepEqual(r.competitors[0].signals, ["repeat"]);
  assert.equal(r.competitors[0].count, 3);
  assert.equal(r.competitors[0].people, 2);
});

test("cross: the same person names it in another post of the project", () => {
  const t = targets({ competitors: [{ name: "Anessa" }] });
  const all = [c("p1", "a", "Anessa ดี"), c("p2", "a", "Anessa ดีจริง"), c("p2", "b", "Anessa")];
  const index = buildAuthorIndex(all, t);
  const r1 = analyseMentions({ postText: "", comments: all.filter((x) => x.postId === "p1"), targets: t, index });
  assert.deepEqual(r1.competitors[0].signals, ["cross"]);
  const r2 = analyseMentions({ postText: "", comments: all.filter((x) => x.postId === "p2"), targets: t, index });
  assert.deepEqual(r2.competitors[0].signals, ["cross"]);
  const without = analyseMentions({ postText: "", comments: all.filter((x) => x.postId === "p1"), targets: t });
  assert.deepEqual(without.competitors[0].signals, []);
});

test("unknown authors never count as repeat or cross, but each counts as a person", () => {
  const t = targets({ competitors: [{ name: "Anessa" }] });
  const all = [c("p1", null, "Anessa ดี"), c("p1", null, "Anessa จริง"), c("p2", null, "Anessa")];
  const index = buildAuthorIndex(all, t);
  assert.equal(index.size, 0);
  const r = analyseMentions({ postText: "", comments: all.slice(0, 2), targets: t, index });
  assert.deepEqual(r.competitors[0].signals, []);
  assert.equal(r.competitors[0].people, 2);
});

test("signals come in a fixed order and competitors with more signals come first", () => {
  const t = targets({ competitors: [{ name: "Plain" }, { name: "Seedy" }] });
  const r = analyseMentions({
    postText: "",
    comments: [c("p", "a", "Plain"), c("p", "a", "Plain"), c("p", "b", "Plain"), c("p", "x", "Seedy ทักแชท"), c("p", "x", "Seedy")],
    targets: t,
  });
  assert.deepEqual(r.competitors.map((e) => e.name), ["Seedy", "Plain"]);
  assert.deepEqual(r.competitors[0].signals, ["promo", "repeat"]);
});

test("parseMentions accepts a stored summary and rejects junk", () => {
  assert.deepEqual(parseMentions({ competitors: [], own: null }), { competitors: [], own: null });
  assert.deepEqual(parseMentions({ competitors: [] }), { competitors: [], own: null });
  for (const v of [null, undefined, 5, "x", [], {}, { competitors: "no" }, { own: {} }]) assert.equal(parseMentions(v), null, JSON.stringify(v));
});
