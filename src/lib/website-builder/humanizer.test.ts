/** Run: npx tsx src/lib/website-builder/humanizer.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { HYPE_EN, HYPE_TH, humanVoiceReviewRule, humanVoiceRules, stripAiDecoration, stripDecorationIn } from "./humanizer";
import { iconAt, viewProfile } from "./generate/context";
import { isBundledIcon } from "./tree/icons-fa5";
import { findTextViolations } from "./tree/text";
import type { CompanyProfileDto } from "./types";

/** Dashes, arrows, symbols and pictographs that must not survive. String form: the project target does not allow the u flag on a literal. */
const LEFTOVER = new RegExp("[\\u2012-\\u2015\\u2190-\\u21FF\\u2600-\\u27BF]|\\p{Extended_Pictographic}", "u");

const eq = (input: string, expected: string, opts?: Parameters<typeof stripAiDecoration>[1]): void => {
  assert.equal(stripAiDecoration(input, opts), expected, `input: ${JSON.stringify(input)}`);
};

test("emoji are removed wherever they sit", () => {
  eq("Fast 🚀 delivery", "Fast delivery");
  eq("Great service 🎉", "Great service");
  eq("🚀 Launch your site", "Launch your site");
  eq("Hello 👋, welcome", "Hello, welcome");
  eq("Call us (📞 02-123-4567)", "Call us (02-123-4567)");
  eq("Fast🚀delivery", "Fast delivery");
  eq("บริการของเรา ✨", "บริการของเรา");
  eq("✨ บริการ 🚀 รวดเร็ว 💯", "บริการ รวดเร็ว");
});

test("emoji sequences: family, skin tone, flag, keycap, variation selector", () => {
  eq("Family 👨‍👩‍👧 plan", "Family plan");
  eq("Thanks 👍🏽 a lot", "Thanks a lot");
  eq("🇹🇭 Thailand", "Thailand");
  eq("1️⃣ Plan 2️⃣ Build", "1 Plan 2 Build");
  eq("Love ❤️ it", "Love it");
});

test("decorative symbols are removed, real marks are kept", () => {
  eq("✓ Free delivery", "Free delivery");
  eq("★★★★★ 4.9/5", "4.9/5");
  eq("▶ Watch the video", "Watch the video");
  eq("✅ Open daily\n✅ Free parking\n✅ Card accepted", "Open daily\nFree parking\nCard accepted");
  for (const kept of ["© 2026 Acme Co., Ltd.", "Acme® and Acme™", "Bread • Cakes · Coffee", "ราคา ฿1,200 (รวม VAT 7%)", "A & B", "Tom &amp; Jerry", "C# and .NET", "5 × 3 ≥ 10"]) {
    eq(kept, kept);
  }
  eq("©️ 2026 Acme", "© 2026 Acme");
});

test("em dash: comma in English, space in Thai, gone at the edges", () => {
  eq("We build websites — fast", "We build websites, fast");
  eq("We build websites—fast", "We build websites, fast");
  eq("The policy — announced today — is new", "The policy, announced today, is new");
  eq("เราทำเว็บไซต์ — รวดเร็ว", "เราทำเว็บไซต์ รวดเร็ว");
  eq("— Fast and simple", "Fast and simple");
  eq("Fast and simple —", "Fast and simple");
  eq("Done. — Next step", "Done. Next step");
  eq("Fast —, simple", "Fast, simple");
  eq("fast -- reliable", "fast, reliable");
  eq("well-known brand", "well-known brand");
});

test("ranges keep their meaning as a hyphen", () => {
  eq("9:00–18:00", "9:00-18:00");
  eq("9:00 – 18:00", "9:00 - 18:00");
  eq("9:00 — 18:00", "9:00 - 18:00");
  eq("Mon–Fri", "Mon-Fri");
  eq("จันทร์ – ศุกร์ 9:00 – 18:00", "จันทร์ - ศุกร์ 9:00 - 18:00");
  eq("๙–๑๐ โมง", "๙-๑๐ โมง");
});

test("arrows are removed or replaced", () => {
  eq("Learn more →", "Learn more");
  eq("→ Learn more", "Learn more");
  eq("Plan → Build → Launch", "Plan, Build, Launch");
  eq("Next ➡️ step", "Next, step");
  eq("ดูเพิ่มเติม →", "ดูเพิ่มเติม");
});

test("an emoji next to a dash does not leave stray punctuation", () => {
  eq("✅ — Fast", "Fast");
  eq("Fast ✅ — reliable", "Fast, reliable");
  eq("Learn more → 🚀", "Learn more");
});

test("title mode keeps a separator", () => {
  eq("Home — Acme Studio", "Home - Acme Studio", { dash: "title" });
  eq("Home – Acme Studio", "Home - Acme Studio", { dash: "title" });
  eq("Home | Acme Studio", "Home | Acme Studio", { dash: "title" });
  eq("🚀 Home — Acme Studio ✨", "Home - Acme Studio", { dash: "title" });
});

test("HTML: tags and attributes are untouched, block edges count as line edges", () => {
  eq("<p>✅ Free delivery</p><p>✅ Open daily</p>", "<p>Free delivery</p><p>Open daily</p>");
  eq("<ul><li>✓ One</li><li>➜ Two</li></ul>", "<ul><li>One</li><li>Two</li></ul>");
  eq("<strong>Fast</strong> — reliable", "<strong>Fast</strong>, reliable");
  eq("Fast <strong>— reliable</strong>", "Fast<strong>, reliable</strong>");
  eq("<p><strong>🚀 Fast</strong> delivery</p>", "<p><strong>Fast</strong> delivery</p>");
  eq("Line one —<br>line two", "Line one<br>line two");
  const link = '<a href="https://example.com/a–b—c?x=1&amp;y=2" target="_blank">Our work 🎨</a>';
  eq(link, '<a href="https://example.com/a–b—c?x=1&amp;y=2" target="_blank">Our work</a>');
  const clean = '<p>Plain <a href="https://example.com/a–b">link</a></p>';
  assert.equal(stripAiDecoration(clean), clean);
});

test("entities for dashes, arrows and symbols are handled, other entities are kept", () => {
  eq("Fast &mdash; reliable", "Fast, reliable");
  eq("9:00&ndash;18:00", "9:00-18:00");
  eq("Learn more &rarr;", "Learn more");
  eq("&#10003; Free delivery", "Free delivery");
  eq("&#x1F680; Launch", "Launch");
  eq("Fast &#8212; reliable", "Fast, reliable");
  eq("Tom &#38; Jerry &lt;3", "Tom &#38; Jerry &lt;3");
});

test("markdown bold and repeated exclamation marks", () => {
  eq("**Fast** delivery", "Fast delivery");
  eq("ราคา **พิเศษ** วันนี้", "ราคา พิเศษ วันนี้");
  eq("Call now!!!", "Call now!");
  eq("2 ** 3", "2 ** 3");
});

test("clean text comes back as the same string, and the function is idempotent", () => {
  for (const s of ["", "Plain text.", "ข้อความธรรมดา ไม่มีอะไรแปลก", " .NET developers ", "<p>Hello <strong>world</strong></p>", "a - b", "x\ny"]) {
    assert.equal(stripAiDecoration(s), s);
  }
  const dirty = [
    "✨ Welcome — we build 🚀 websites → fast!!!", "<p>✅ **Bold** — text</p>", "จันทร์ – ศุกร์ 🕘 9:00–18:00", "1️⃣ One — 2️⃣ Two",
    "Home — Acme ✨", "&mdash; start &rarr; end &#10003;",
  ];
  for (const s of dirty) {
    const once = stripAiDecoration(s);
    assert.equal(stripAiDecoration(once), once, `not idempotent: ${JSON.stringify(s)}`);
    assert.doesNotMatch(once, LEFTOVER, `left decoration in: ${JSON.stringify(once)}`);
  }
});

test("output still passes the text allow-list", () => {
  const rich = '<p>✅ <strong>Fast</strong> — reliable 🚀</p><ul><li>➜ One</li><li>✓ Two — <a href="https://example.com/x">more →</a></li></ul>';
  const out = stripAiDecoration(rich);
  assert.deepEqual(findTextViolations(out, "rich"), []);
  assert.equal(out, '<p><strong>Fast</strong>, reliable</p><ul><li>One</li><li>Two, <a href="https://example.com/x">more</a></li></ul>');
  assert.deepEqual(findTextViolations(stripAiDecoration("Fast 🚀 <strong>and</strong> simple —"), "inline"), []);
});

test("private-use sentinels in the input cannot shift the tags", () => {
  eq("ab <strong>✅ c</strong>", "ab <strong>c</strong>");
});

test("stripDecorationIn leaves non-strings alone", () => {
  assert.equal(stripDecorationIn("Hi 👋"), "Hi");
  assert.equal(stripDecorationIn(42), 42);
  assert.equal(stripDecorationIn(null), null);
  assert.equal(stripDecorationIn(undefined), undefined);
});

test("humanVoiceRules: every kind names the rules and the format guard", () => {
  const copy = humanVoiceRules("copy", "th");
  assert.match(copy, /^HUMAN VOICE/);
  assert.match(copy, /never changes the JSON shape, the node ids, the allowed tags or the length limits/);
  assert.match(copy, /No emoji/);
  assert.match(copy, /No em dash and no en dash/);
  assert.match(copy, /Never add a fact/);
  for (const w of [...HYPE_TH, ...HYPE_EN]) assert.ok(copy.includes(`"${w}"`), `copy rules miss: ${w}`);
  assert.match(copy, /Thai copywriter/);
  assert.doesNotMatch(humanVoiceRules("copy", "en"), /Thai copywriter/);
  assert.match(humanVoiceRules("copy", "both"), /Thai copywriter/);
  assert.match(humanVoiceRules("copy", "page"), /language the page already uses/);
  assert.doesNotMatch(copy, /language the page already uses/);

  const meta = humanVoiceRules("meta", "en");
  assert.match(meta, /^HUMAN VOICE/);
  assert.match(meta, /never changes the JSON shape or the length limits/);
  assert.match(meta, /No emoji/);

  const facts = humanVoiceRules("facts", "th");
  assert.match(facts, /^HUMAN VOICE/);
  assert.match(facts, /use only stated facts/);
  assert.match(facts, /do not pad a list to three/);
});

test("the rules follow their own rules: no emoji, no dashes, no decorative symbols", () => {
  const all = [humanVoiceRules("copy", "both"), humanVoiceRules("copy", "page"), humanVoiceRules("meta", "th"), humanVoiceRules("facts", "en"), humanVoiceReviewRule()];
  for (const block of all) assert.equal(stripAiDecoration(block), block);
  assert.match(humanVoiceReviewRule(), /area "copy"/);
});

test("the generator's icons are bundled and plain", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const icon = iconAt(i);
    seen.add(icon);
    assert.ok(isBundledIcon(icon), `not bundled: ${icon}`);
    assert.doesNotMatch(icon, /fa-(star|rocket|bolt|lightbulb|gem|magic|fire|crown|heart)$/, `decorative icon: ${icon}`);
  }
  assert.equal(seen.size, 12);
});

test("viewProfile: a stored profile with emoji and dashes is cleaned before it reaches a page", () => {
  const profile = {
    businessSummary: "🚀 We build websites — fast.\nOpen 9:00–18:00 ✨",
    services: ["✅ Web design", "SEO → growth", "Web design"],
    targetAudience: "Small shops 🛍️ in Bangkok",
    sellingPoints: ["⭐ 10 years of work", "**Fixed** prices!!!"],
  } as unknown as CompanyProfileDto;
  const v = viewProfile(profile);
  assert.equal(v.summary, "We build websites, fast.\nOpen 9:00-18:00");
  assert.deepEqual(v.services, ["Web design", "SEO, growth"]);
  assert.equal(v.audience, "Small shops in Bangkok");
  assert.deepEqual(v.points, ["10 years of work", "Fixed prices!"]);
});
