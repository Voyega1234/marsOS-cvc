import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bkkDay,
  bkkDayLabel,
  bkkDayStartMs,
  bkkMonthLabel,
  buildConversations,
  channelKeyOf,
  channelPromptName,
  channelStats,
  CHARS_TOTAL,
  charsPerConversation,
  chatRangeFromDay,
  classifyOutcome,
  clearRunning,
  clipMiddle,
  computeStats,
  extractMessages,
  formatConversation,
  markRunning,
  maskPersonalData,
  MAX_PAYLOAD_CHARS,
  MAX_TEXT_CHARS,
  messageText,
  MIN_CHATS_TO_COMPARE_PAGE,
  normaliseChatRange,
  pageHighlights,
  pagePromptName,
  pageStats,
  RUN_COOLDOWN_MS,
  RUN_LOCK_MS,
  runBlockedReason,
  sampleConversations,
  SAMPLE_MAX,
  SAMPLE_QUOTA,
  sourceNameOf,
  sourcePromptName,
  sourceStats,
  UNKNOWN_CHANNEL,
  UNKNOWN_CHANNEL_LABEL,
  type ChatMessage,
  type LeadFacts,
} from "./chatInsights";
import { sourcePageOf, UNKNOWN_PAGE, type SourcePage } from "./sourcePage";

const DAY = 86_400_000;
const NOW = new Date("2026-12-15T12:00:00Z");
const LOGGED = new Date("2026-12-10T00:00:00Z");

function payload(events: unknown[]): string {
  return JSON.stringify({ destination: "Uxxx", events });
}

function textEvent(userId: string, text: string, id: string, timestamp = NOW.getTime() - DAY) {
  return { type: "message", timestamp, source: { type: "user", userId }, message: { type: "text", id, text } };
}

function lead(over: Partial<LeadFacts> = {}): LeadFacts {
  return {
    status: "CONTACTED",
    value: 0,
    createdAt: new Date(NOW.getTime() - 10 * DAY),
    soldAt: null,
    channelGroup: null,
    campaign: null,
    keyword: null,
    blocked: false,
    lastMessageAt: null,
    ...over,
  };
}

function msg(lineUserId: string, text: string, at: number, key = `${lineUserId}:${at}`): ChatMessage {
  return { lineUserId, at, kind: "text", text, key };
}

test("extractMessages reads text, image and file events and skips the rest", () => {
  const out = extractMessages(
    payload([
      textEvent("U1", "  สนใจคอร์สครับ ", "m1", 1000),
      { type: "message", timestamp: 2000, source: { type: "user", userId: "U1" }, message: { type: "image", id: "m2" } },
      { type: "message", timestamp: 3000, source: { type: "user", userId: "U1" }, message: { type: "file", id: "m3" } },
      { type: "follow", timestamp: 4000, source: { type: "user", userId: "U1" } },
      { type: "message", timestamp: 5000, source: { type: "group", groupId: "G1", userId: "U2" }, message: { type: "text", id: "m4", text: "group talk" } },
      { type: "message", timestamp: 6000, source: { type: "user" }, message: { type: "text", id: "m5", text: "no user" } },
      { type: "message", timestamp: 7000, source: { type: "user", userId: "U1" }, message: { type: "text", id: "m6", text: "   " } },
    ]),
    LOGGED,
  );
  assert.deepEqual(
    out.map((m) => [m.kind, m.text, m.at, m.key]),
    [
      ["text", "สนใจคอร์สครับ", 1000, "m1"],
      ["image", undefined, 2000, "m2"],
      ["file", undefined, 3000, "m3"],
    ],
  );
});

test("extractMessages never throws on a payload that is not a LINE event batch", () => {
  assert.deepEqual(extractMessages(null, LOGGED), []);
  assert.deepEqual(extractMessages("", LOGGED), []);
  assert.deepEqual(extractMessages("not json", LOGGED), []);
  assert.deepEqual(extractMessages('{"events":"x"}', LOGGED), []);
  assert.deepEqual(extractMessages('{"events":[null,1,"a"]}', LOGGED), []);
  assert.deepEqual(extractMessages("null", LOGGED), []);
});

test("extractMessages falls back to the log time when the event has no timestamp", () => {
  const out = extractMessages(
    payload([{ type: "message", source: { userId: "U1" }, message: { type: "text", text: "hi" } }]),
    LOGGED,
  );
  assert.equal(out[0].at, LOGGED.getTime());
  assert.equal(out[0].key, `U1:${LOGGED.getTime()}:hi`);
});

test("classifyOutcome: sold, lost, blocked, ghosted and active", () => {
  const recent = NOW.getTime() - DAY;
  const old = NOW.getTime() - 5 * DAY;
  assert.equal(classifyOutcome(lead({ status: "PAID" }), old, NOW), "SOLD");
  assert.equal(classifyOutcome(lead({ status: "WON" }), old, NOW), "SOLD");
  assert.equal(classifyOutcome(lead({ status: "LOST" }), recent, NOW), "LOST");
  assert.equal(classifyOutcome(lead({ blocked: true }), recent, NOW), "LOST");
  assert.equal(classifyOutcome(lead({ status: "PAID", blocked: true }), recent, NOW), "SOLD");
  assert.equal(classifyOutcome(lead(), old, NOW), "GHOSTED");
  assert.equal(classifyOutcome(lead(), recent, NOW), "ACTIVE");
  assert.equal(classifyOutcome(null, old, NOW), "GHOSTED");
  assert.equal(classifyOutcome(null, recent, NOW), "ACTIVE");
  // Exactly 3 days silent counts as gone.
  assert.equal(classifyOutcome(lead(), NOW.getTime() - 3 * DAY, NOW), "GHOSTED");
});

test("classifyOutcome uses the customer's latest message over all time, not only the period", () => {
  const old = NOW.getTime() - 20 * DAY;
  const stillTalking = lead({ lastMessageAt: new Date(NOW.getTime() - DAY) });
  assert.equal(classifyOutcome(stillTalking, old, NOW), "ACTIVE");
});

test("buildConversations groups by customer, removes repeats and drops customers with no text", () => {
  const t = NOW.getTime() - DAY;
  const messages: ChatMessage[] = [
    msg("U1", "second", t + 2000, "b"),
    msg("U1", "first", t + 1000, "a"),
    msg("U1", "first", t + 1000, "a"), // the same event logged twice
    { lineUserId: "U1", at: t + 3000, kind: "image", key: "c" },
    { lineUserId: "U2", at: t, kind: "sticker", key: "d" }, // no text at all
    msg("U3", "hello", t + 9000, "e"),
  ];
  const leads = new Map([["U1", lead({ status: "PAID", value: 1500, soldAt: new Date(t + 5000), createdAt: new Date(t) })]]);
  const out = buildConversations(messages, leads, NOW);

  assert.deepEqual(out.map((c) => c.lineUserId), ["U3", "U1"]); // newest first
  const u1 = out[1];
  assert.deepEqual(u1.messages.map((m) => m.text ?? m.kind), ["first", "second", "image"]);
  assert.equal(u1.textCount, 2);
  assert.equal(u1.imageCount, 1);
  assert.equal(u1.outcome, "SOLD");
  assert.equal(u1.hoursToSold, 5000 / 3_600_000);
  assert.equal(out[0].lead, null);
  assert.equal(out[0].hoursToSold, null);
});

test("buildConversations: time to sale is never negative and is empty without a sale time", () => {
  const t = NOW.getTime() - DAY;
  const leads = new Map([
    ["U1", lead({ status: "PAID", soldAt: new Date(t - 9000), createdAt: new Date(t) })],
    ["U2", lead({ status: "WON", soldAt: null })],
  ]);
  const out = buildConversations([msg("U1", "a", t), msg("U2", "b", t + 1)], leads, NOW);
  assert.equal(out.find((c) => c.lineUserId === "U1")?.hoursToSold, 0);
  assert.equal(out.find((c) => c.lineUserId === "U2")?.hoursToSold, null);
});

test("computeStats counts outcomes, revenue, easy payers and quick ghosts", () => {
  const recent = NOW.getTime() - DAY;
  const old = NOW.getTime() - 6 * DAY;
  const messages: ChatMessage[] = [
    // sold in 2 hours, 3 messages
    msg("S1", "a", old), msg("S1", "b", old + 1), msg("S1", "c", old + 2),
    // sold in 72 hours, 1 message
    msg("S2", "a", old),
    // sold, no sale time
    msg("S3", "a", old),
    // ghosted after 1 message, and after 4 messages
    msg("G1", "a", old),
    msg("G2", "a", old), msg("G2", "b", old + 1), msg("G2", "c", old + 2), msg("G2", "d", old + 3),
    // lost
    msg("L1", "a", recent),
    // active
    msg("A1", "a", recent), msg("A1", "b", recent + 1),
  ];
  const created = new Date(old);
  const leads = new Map<string, LeadFacts>([
    ["S1", lead({ status: "PAID", value: 1000, createdAt: created, soldAt: new Date(old + 2 * 3_600_000) })],
    ["S2", lead({ status: "WON", value: 500, createdAt: created, soldAt: new Date(old + 72 * 3_600_000) })],
    ["S3", lead({ status: "PAID", value: 250, createdAt: created })],
    ["L1", lead({ status: "LOST" })],
  ]);
  const stats = computeStats(buildConversations(messages, leads, NOW));

  assert.equal(stats.conversations, 7);
  assert.equal(stats.textMessages, 13);
  const by = Object.fromEntries(stats.byOutcome.map((o) => [o.outcome, o]));
  assert.equal(by.SOLD.conversations, 3);
  assert.equal(by.GHOSTED.conversations, 2);
  assert.equal(by.LOST.conversations, 1);
  assert.equal(by.ACTIVE.conversations, 1);
  assert.equal(by.GHOSTED.medianTexts, 2.5);
  assert.equal(by.SOLD.medianTexts, 1);
  assert.ok(Math.abs(by.SOLD.share - (3 / 7) * 100) < 1e-9);
  assert.equal(stats.soldRevenue, 1750);
  assert.equal(stats.soldWithTime, 2);
  assert.equal(stats.easyPayers, 1);
  assert.equal(stats.medianHoursToSold, 37);
  assert.equal(stats.quickGhosts, 1);
});

test("computeStats on nothing gives zeros, not NaN", () => {
  const stats = computeStats([]);
  assert.equal(stats.conversations, 0);
  assert.equal(stats.medianHoursToSold, null);
  assert.ok(stats.byOutcome.every((o) => o.share === 0 && o.medianTexts === 0));
});

test("maskPersonalData removes phones, long numbers, e-mails and links but keeps prices", () => {
  assert.equal(maskPersonalData("โทร 081-234-5678 นะคะ"), "โทร [เลข] นะคะ");
  assert.equal(maskPersonalData("เบอร์ 0812345678"), "เบอร์ [เลข]");
  assert.equal(maskPersonalData("+66 81 234 5678"), "[เลข]");
  assert.equal(maskPersonalData("บัตร 1 2345 67890 12 3"), "บัตร [เลข]");
  assert.equal(maskPersonalData("เมล somchai.t+shop@example.co.th ค่ะ"), "เมล [อีเมล] ค่ะ");
  assert.equal(maskPersonalData("ดู https://example.com/p?id=12345678 สิ"), "ดู [ลิงก์] สิ");
  assert.equal(maskPersonalData("ราคา 1,990 บาท ไซส์ 38 จำนวน 2 ชิ้น"), "ราคา 1,990 บาท ไซส์ 38 จำนวน 2 ชิ้น");
  assert.equal(maskPersonalData("โอน 15000 แล้ว"), "โอน 15000 แล้ว");
});

test("maskPersonalData also covers dotted and Thai-digit phones, links without http and LINE IDs", () => {
  assert.equal(maskPersonalData("โทร 081.234.5678"), "โทร [เลข]");
  assert.equal(maskPersonalData("โทร 081 - 234 - 5678 ค่ะ"), "โทร [เลข] ค่ะ");
  assert.equal(maskPersonalData("เบอร์ ๐๘๑๒๓๔๕๖๗๘"), "เบอร์ [เลข]");
  assert.equal(maskPersonalData("ดู www.example.com/shop ได้"), "ดู [ลิงก์] ได้");
  assert.equal(maskPersonalData("เพจ example.co.th/me นะ"), "เพจ [ลิงก์] นะ");
  assert.equal(maskPersonalData("จ่ายที่ pay.example.com ค่ะ"), "จ่ายที่ [ลิงก์] ค่ะ");
  assert.equal(maskPersonalData("แอดไลน์ @myshop99 ได้เลย"), "แอดไลน์ [ไอดี] ได้เลย");
  assert.equal(maskPersonalData("line id: somchai_99"), "[ไอดี]");
  assert.equal(maskPersonalData("ไลน์ไอดี somchai.99 ค่ะ"), "[ไอดี] ค่ะ");
  // Ordinary sentences with the word LINE, decimals and short numbers stay as they are.
  assert.equal(maskPersonalData("ทักไลน์ได้ไหมคะ"), "ทักไลน์ได้ไหมคะ");
  assert.equal(maskPersonalData("สั่งผ่าน line shopping ได้ไหม"), "สั่งผ่าน line shopping ได้ไหม");
  assert.equal(maskPersonalData("หนัก 2.5 กก. ราคา 1,990.50 บาท"), "หนัก 2.5 กก. ราคา 1,990.50 บาท");
});

test("maskPersonalData finishes quickly on hostile input", () => {
  const started = Date.now();
  maskPersonalData("1 ".repeat(50_000) + "a.".repeat(50_000) + "@".repeat(20_000) + "x@" + "y.".repeat(20_000));
  assert.ok(Date.now() - started < 2_000);
});

test("extractMessages skips an oversized payload and cuts an oversized message", () => {
  const big = payload([textEvent("U1", "x".repeat(MAX_PAYLOAD_CHARS + 10), "m1")]);
  assert.deepEqual(extractMessages(big, LOGGED), []);
  const long = extractMessages(payload([textEvent("U1", "y".repeat(MAX_TEXT_CHARS + 500), "m2")]), LOGGED);
  assert.equal(long.length, 1);
  assert.equal(long[0].text?.length, MAX_TEXT_CHARS);
});

test("a started run blocks another one, and a finished run is followed by a short wait", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  assert.equal(runBlockedReason(null, now), null);
  assert.equal(runBlockedReason("{}", now), null);
  assert.equal(runBlockedReason("not json", now), null);

  const marked = markRunning('{"v":1,"generatedAt":"2026-12-01T00:00:00.000Z","result":{"summary":"s"}}', new Date(now).toISOString());
  assert.equal(JSON.parse(marked).result.summary, "s");
  assert.ok(runBlockedReason(marked, now + 1_000));
  assert.ok(runBlockedReason(marked, now + RUN_LOCK_MS - 1));
  // A run that died without cleaning up stops blocking once the lock is older than any run.
  assert.equal(runBlockedReason(marked, now + RUN_LOCK_MS + 1), null);

  const cleared = clearRunning(marked);
  assert.equal(JSON.parse(cleared).running, undefined);
  assert.equal(JSON.parse(cleared).result.summary, "s");
  assert.equal(runBlockedReason(cleared, now + 1_000), null);

  const fresh = JSON.stringify({ v: 1, generatedAt: new Date(now).toISOString() });
  assert.ok(runBlockedReason(fresh, now + RUN_COOLDOWN_MS - 1));
  assert.equal(runBlockedReason(fresh, now + RUN_COOLDOWN_MS + 1), null);
  // A run mark on an empty row gives a row that holds only the mark.
  const onlyMark = JSON.parse(markRunning(null, new Date(now).toISOString()));
  assert.deepEqual(Object.keys(onlyMark).sort(), ["running", "v"]);
});

test("run lock keeps a version 2 report row intact", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  const iso = new Date(now).toISOString();
  const row = '{"v":2,"generatedAt":"2026-12-01T00:00:00.000Z","summary":"x"}';

  const marked = markRunning(row, iso);
  const parsed = JSON.parse(marked);
  assert.equal(parsed.v, 2);
  assert.equal(parsed.generatedAt, "2026-12-01T00:00:00.000Z");
  assert.equal(parsed.summary, "x");
  assert.equal(parsed.running, iso);

  const cleared = JSON.parse(clearRunning(marked));
  assert.equal(cleared.v, 2);
  assert.equal(cleared.running, undefined);
  assert.equal(cleared.summary, "x");
  assert.equal(cleared.generatedAt, "2026-12-01T00:00:00.000Z");

  // A fresh mark blocks; a mark older than any run does not.
  assert.ok(runBlockedReason(marked, now + 1_000));
  assert.ok(runBlockedReason(marked, now + RUN_LOCK_MS - 1));
  assert.equal(runBlockedReason(marked, now + RUN_LOCK_MS + 1), null);

  // The cooldown follows generatedAt, then ends.
  const fresh = JSON.stringify({ v: 2, generatedAt: iso, summary: "x" });
  assert.ok(runBlockedReason(fresh, now + 1));
  assert.ok(runBlockedReason(fresh, now + RUN_COOLDOWN_MS - 1));
  assert.equal(runBlockedReason(fresh, now + RUN_COOLDOWN_MS + 1), null);
});

test("clipMiddle keeps the start and the end", () => {
  assert.equal(clipMiddle("short", 10), "short");
  const clipped = clipMiddle("a".repeat(60) + "b".repeat(60), 50);
  assert.ok(clipped.startsWith("a".repeat(30)));
  assert.ok(clipped.endsWith("b".repeat(20)));
  assert.equal(clipped.length, 50 + " … ".length);
});

test("sampleConversations respects each outcome's quota and the overall cap", () => {
  const old = NOW.getTime() - 10 * DAY;
  const messages: ChatMessage[] = [];
  const leads = new Map<string, LeadFacts>();
  for (let i = 0; i < 400; i++) {
    messages.push(msg(`G${i}`, "ghost", old + i)); // 400 ghosted
  }
  for (let i = 0; i < 5; i++) {
    messages.push(msg(`S${i}`, "sold", old - 1000 - i)); // 5 sold, all older than every ghost
    leads.set(`S${i}`, lead({ status: "PAID" }));
  }
  const sample = sampleConversations(buildConversations(messages, leads, NOW));
  assert.equal(sample.length, SAMPLE_MAX);
  // The few sales are kept even though they are the oldest chats.
  assert.equal(sample.filter((c) => c.outcome === "SOLD").length, 5);
  assert.ok(sample.filter((c) => c.outcome === "GHOSTED").length >= SAMPLE_QUOTA.GHOSTED);
});

test("formatConversation carries no name or LINE id and masks personal data", () => {
  const t = NOW.getTime() - DAY;
  const leads = new Map([
    ["Uabcdef0123456789", lead({ status: "PAID", value: 2990, soldAt: new Date(t + 3_600_000 * 5), createdAt: new Date(t), channelGroup: "Paid Social", campaign: "promo 0812345678" })],
  ]);
  const [c] = buildConversations(
    [msg("Uabcdef0123456789", "สนใจค่ะ\nโทร 0812345678", t), msg("Uabcdef0123456789", "โอนแล้วนะคะ", t + 1000)],
    leads,
    NOW,
  );
  const line = formatConversation(c, 0);
  assert.ok(line.startsWith("#1 ["));
  assert.ok(!line.includes("Uabcdef0123456789"));
  assert.ok(!line.includes("0812345678"));
  assert.ok(!line.includes("\n"));
  assert.ok(line.includes("ยอด 2,990"));
  assert.ok(line.includes("ปิดใน 5 ชม."));
  assert.ok(line.includes("ช่องทาง Paid Social"));
  assert.ok(line.includes("สนใจค่ะ โทร [เลข] | โอนแล้วนะคะ"));
});

test("normaliseChatRange keeps the known periods and falls back to 30 days", () => {
  for (const range of ["7d", "14d", "30d", "90d", "all"]) assert.equal(normaliseChatRange(range), range);
  assert.equal(normaliseChatRange("1y"), "30d");
  assert.equal(normaliseChatRange(""), "30d");
  assert.equal(normaliseChatRange(null), "30d");
  assert.equal(normaliseChatRange(undefined), "30d");
});

test("bkkDay changes at Bangkok midnight, not at UTC midnight", () => {
  const before = Date.parse("2026-12-15T16:59:59Z");
  const after = Date.parse("2026-12-15T17:00:00Z");
  assert.equal(bkkDay(after), bkkDay(before) + 1);
  assert.equal(bkkDayStartMs(bkkDay(after)), after);
  for (const ms of [before, after, NOW.getTime(), 0, Date.parse("2027-03-01T00:00:00Z")]) {
    const start = bkkDayStartMs(bkkDay(ms));
    assert.ok(start <= ms);
    assert.ok(ms - start < DAY);
  }
});

test("bkkDayLabel and bkkMonthLabel use Thai short months and a two digit Buddhist year", () => {
  const day = bkkDay(NOW.getTime());
  assert.equal(bkkDayLabel(day), "15 ธ.ค.");
  assert.equal(bkkDayLabel(day, true), "15 ธ.ค. 69");
  assert.equal(bkkMonthLabel(day), "ธ.ค. 69");
  // 17:00 UTC on 31 December is already 1 January in Bangkok.
  const newYear = bkkDay(Date.parse("2026-12-31T17:00:00Z"));
  assert.equal(bkkDayLabel(newYear), "1 ม.ค.");
  assert.equal(bkkDayLabel(newYear, true), "1 ม.ค. 70");
  assert.equal(bkkMonthLabel(newYear), "ม.ค. 70");
});

test("chatRangeFromDay starts a period on a whole Bangkok day", () => {
  const today = bkkDay(NOW.getTime());
  assert.equal(chatRangeFromDay("7d", NOW), today - 6);
  assert.equal(chatRangeFromDay("30d", NOW), today - 29);
  assert.equal(chatRangeFromDay("90d", NOW), today - 89);
  assert.equal(chatRangeFromDay("all", NOW), null);
  assert.equal(chatRangeFromDay("bogus", NOW), today - 29);
});

function manyChats(prefix: string, count: number, firstAt: number, stepMs: number, facts?: LeadFacts) {
  const messages: ChatMessage[] = [];
  const leads = new Map<string, LeadFacts>();
  for (let i = 0; i < count; i++) {
    const id = `${prefix}${i}`;
    messages.push(msg(id, `hello ${id}`, firstAt + i * stepMs));
    if (facts) leads.set(id, facts);
  }
  return { messages, leads };
}

test("sampleConversations never returns more than SAMPLE_MAX and returns newest first", () => {
  const first = NOW.getTime() - 100 * DAY;
  const sold = manyChats("S", 1000, first, 60_000, lead({ status: "PAID" }));
  const ghost = manyChats("G", 500, first, 60_000);
  const conversations = buildConversations([...sold.messages, ...ghost.messages], sold.leads, NOW);
  assert.equal(conversations.length, 1500);
  const sample = sampleConversations(conversations);
  assert.ok(sample.length <= SAMPLE_MAX);
  for (let i = 1; i < sample.length; i++) assert.ok(sample[i - 1].lastAt >= sample[i].lastAt);
});

test("sampleConversations represents every outcome that is in the input", () => {
  const first = NOW.getTime() - 20 * DAY;
  const ghost = manyChats("G", 500, first, 60_000);
  const sold = manyChats("S", 3, first, 1000, lead({ status: "PAID" }));
  const lost = manyChats("L", 2, first, 2000, lead({ status: "LOST" }));
  const active = manyChats("A", 1, NOW.getTime() - 3_600_000, 1000);
  const conversations = buildConversations(
    [...ghost.messages, ...sold.messages, ...lost.messages, ...active.messages],
    new Map([...Array.from(sold.leads), ...Array.from(lost.leads)]),
    NOW,
  );
  const sample = sampleConversations(conversations);
  assert.ok(sample.length <= SAMPLE_MAX);
  const count = (outcome: string) => sample.filter((c) => c.outcome === outcome).length;
  assert.equal(count("SOLD"), 3);
  assert.equal(count("LOST"), 2);
  assert.equal(count("ACTIVE"), 1);
  assert.ok(count("GHOSTED") >= SAMPLE_QUOTA.GHOSTED);
});

test("sampleConversations spreads a large outcome over the whole period, not only the newest chats", () => {
  const sold = manyChats("S", 1000, NOW.getTime() - 100 * DAY, 60_000, lead({ status: "PAID" }));
  const conversations = buildConversations(sold.messages, sold.leads, NOW);
  const sample = sampleConversations(conversations);
  assert.ok(sample.length <= SAMPLE_MAX);
  const positions = sample.map((c) => conversations.indexOf(c));
  // Input is newest first: the oldest chat picked is from the oldest third, the newest from the newest third.
  assert.ok(Math.max(...positions) >= Math.floor((conversations.length * 2) / 3));
  assert.ok(Math.min(...positions) < Math.floor(conversations.length / 3));
});

test("sampleConversations returns a small input whole", () => {
  const first = NOW.getTime() - 20 * DAY;
  const sold = manyChats("S", 4, first, 1000, lead({ status: "PAID" }));
  const ghost = manyChats("G", 5, first + 100_000, 1000);
  const active = manyChats("A", 1, NOW.getTime() - 3_600_000, 1000);
  const conversations = buildConversations(
    [...sold.messages, ...ghost.messages, ...active.messages],
    sold.leads,
    NOW,
  );
  const sample = sampleConversations(conversations);
  assert.deepEqual(
    sample.map((c) => c.lineUserId),
    conversations.map((c) => c.lineUserId),
  );
});

test("charsPerConversation is clamped, shrinks as the count grows and fits the total", () => {
  assert.equal(charsPerConversation(0), 600);
  assert.equal(charsPerConversation(1), 600);
  assert.equal(charsPerConversation(5_000), 220);
  assert.equal(charsPerConversation(SAMPLE_MAX), Math.floor(CHARS_TOTAL / SAMPLE_MAX) - 150);
  let previous = Infinity;
  for (let count = 1; count <= 600; count++) {
    const chars = charsPerConversation(count);
    assert.ok(chars >= 220 && chars <= 600);
    assert.ok(chars <= previous);
    previous = chars;
    // 150 characters are kept in front of each chat for its facts.
    if (chars > 220) assert.ok(count * (chars + 150) <= CHARS_TOTAL);
  }
  assert.ok(charsPerConversation(100) > charsPerConversation(300));
});

test("messageText masks personal data and collapses whitespace and line breaks", () => {
  assert.equal(
    messageText("  โทร 0812345678 \n\n  ดู  https://example.com/p\tนะ  อีเมล a@example.com  "),
    "โทร [เลข] ดู [ลิงก์] นะ อีเมล [อีเมล]",
  );
  assert.equal(messageText("   "), "");
  assert.equal(messageText("ราคา 1,990 บาท"), "ราคา 1,990 บาท");
});

test("formatConversation starts with the number, the start day and the Thai outcome label", () => {
  const old = NOW.getTime() - 10 * DAY; // 5 December 2026 in Bangkok
  const [c] = buildConversations([msg("Uabcdef0123456789", "สนใจค่ะ", old)], new Map(), NOW);
  assert.equal(c.outcome, "GHOSTED");
  const line = formatConversation(c, 4);
  assert.ok(line.startsWith("#5 ["));
  assert.ok(line.includes(`เริ่ม ${bkkDayLabel(bkkDay(old))}`));
  assert.ok(line.includes("ผล: ทักแล้วหาย"));
  assert.ok(line.includes("ข้อความ 1"));
  assert.ok(!line.includes("Uabcdef0123456789"));
});

test("formatConversation cuts the text part to maxChars and masks personal data", () => {
  const t = NOW.getTime() - 20 * DAY;
  const [c] = buildConversations(
    [
      msg("Uabcdef0123456789", "ก".repeat(2000), t),
      msg("Uabcdef0123456789", "โทร 0812345678 หรือ a@example.com", t + 1000),
      msg("Uabcdef0123456789", "ข".repeat(2000), t + 2000),
    ],
    new Map(),
    NOW,
  );
  const line = formatConversation(c, 0, 100);
  const text = line.slice(line.indexOf("] ") + 2);
  // clipMiddle keeps maxChars of the chat and adds " … " between the two ends.
  assert.ok(text.length <= 100 + " … ".length);
  assert.ok(text.includes(" … "));
  assert.ok(!line.includes("0812345678"));
  assert.ok(!line.includes("a@example.com"));
  assert.ok(!line.includes("Uabcdef0123456789"));

  // A text that fits is kept whole, with the masked data.
  const [short] = buildConversations([msg("U9", "โทร 0812345678 หรือ a@example.com", t)], new Map(), NOW);
  assert.ok(formatConversation(short, 0, 600).endsWith("] โทร [เลข] หรือ [อีเมล]"));
});

// ---- Channels ---------------------------------------------------------------

test("channelStats splits the chats by channel, biggest first, with the chats of no channel last", () => {
  const t = NOW.getTime() - DAY;
  const messages = [
    // Paid Social: 2 chats, one sold 2 hours after the lead was made
    msg("A1", "สนใจ", t),
    msg("A1", "ราคาเท่าไหร่", t + 1000),
    msg("A1", "โอนแล้ว", t + 2000),
    msg("A2", "ขอรายละเอียด", t),
    // Paid Search: 1 chat, lost
    msg("B1", "แพงไป", t),
    // no channel: 3 chats (a lead without a channel, and two customers with no lead)
    msg("N1", "สวัสดี", t),
    msg("N2", "สวัสดี", t),
    msg("N3", "สวัสดี", t),
  ];
  const leads = new Map<string, LeadFacts>([
    ["A1", lead({ status: "PAID", value: 2000, createdAt: new Date(t), soldAt: new Date(t + 2 * 3_600_000), channelGroup: "Paid Social" })],
    ["A2", lead({ channelGroup: "  Paid Social " })],
    ["B1", lead({ status: "LOST", channelGroup: "Paid Search" })],
    ["N1", lead({ channelGroup: "   " })],
  ]);
  const stats = channelStats(buildConversations(messages, leads, NOW));
  assert.deepEqual(
    stats.map((s) => [s.key, s.conversations]),
    [
      ["Paid Social", 2],
      ["Paid Search", 1],
      [UNKNOWN_CHANNEL, 3],
    ],
  );
  const social = stats[0];
  assert.equal(social.share.toFixed(2), "33.33");
  assert.equal(social.sold, 1);
  assert.equal(social.soldRate, 50);
  assert.equal(social.sold + social.ghosted + social.lost + social.active, 2);
  assert.equal(social.revenue, 2000);
  assert.equal(social.medianTexts, 2);
  assert.equal(social.medianHoursToSold, 2);
  const search = stats[1];
  assert.equal(search.lost, 1);
  assert.equal(search.soldRate, 0);
  assert.equal(search.revenue, 0);
  assert.equal(search.medianHoursToSold, null);
  assert.equal(stats[2].share, 50);
  assert.equal(stats.reduce((sum, s) => sum + s.share, 0).toFixed(6), "100.000000");
  assert.deepEqual(channelStats([]), []);
});

test("channelKeyOf takes the stored channel name as it is, and channelPromptName names the unknown channel", () => {
  const t = NOW.getTime() - DAY;
  const leads = new Map<string, LeadFacts>([
    ["K1", lead({ channelGroup: " Old Channel Name " })],
    ["K2", lead({ channelGroup: "x".repeat(200) })],
    ["K3", lead()],
  ]);
  const chats = buildConversations([msg("K1", "a", t), msg("K2", "b", t), msg("K3", "c", t), msg("K4", "d", t)], leads, NOW);
  const keyOf = (id: string) => {
    const found = chats.find((c) => c.lineUserId === id);
    assert.ok(found);
    return channelKeyOf(found);
  };
  assert.equal(keyOf("K1"), "Old Channel Name");
  assert.equal(keyOf("K2").length, 64);
  assert.equal(keyOf("K3"), UNKNOWN_CHANNEL);
  assert.equal(keyOf("K4"), UNKNOWN_CHANNEL);
  assert.equal(channelPromptName(UNKNOWN_CHANNEL), UNKNOWN_CHANNEL_LABEL);
  assert.equal(channelPromptName("Paid Social"), "Paid Social");
  assert.equal(channelPromptName("y".repeat(64)).length, 30);
});

test("formatConversation names the channel of a chat and says nothing for a chat with no channel", () => {
  const t = NOW.getTime() - DAY;
  const leads = new Map<string, LeadFacts>([["F1", lead({ channelGroup: "Paid Social" })]]);
  const chats = buildConversations([msg("F1", "สนใจ", t), msg("F2", "สนใจ", t)], leads, NOW);
  const line = (id: string) => formatConversation(chats.find((c) => c.lineUserId === id)!, 0);
  assert.ok(line("F1").includes("ช่องทาง Paid Social"));
  assert.ok(!line("F2").includes("ช่องทาง"));
});

// ---- Campaign and keyword ---------------------------------------------------

test("sourceStats splits the chats of each channel by campaign or keyword, leaving out the chats with none", () => {
  const t = NOW.getTime() - DAY;
  const messages = ["A1", "A2", "A3", "B1", "N1", "N2"].map((id) => msg(id, "สนใจ", t));
  const leads = new Map<string, LeadFacts>([
    ["A1", lead({ status: "PAID", value: 1200, channelGroup: "Paid Search", campaign: "Brand Search", keyword: "ครีมกันแดด" })],
    ["A2", lead({ status: "LOST", channelGroup: "Paid Search", campaign: " Brand  Search ", keyword: "ครีมกันแดด" })],
    ["A3", lead({ channelGroup: "Paid Search", campaign: "Generic", keyword: "   " })],
    // The same campaign name in another channel is another row.
    ["B1", lead({ channelGroup: "Paid Social", campaign: "Brand Search" })],
    ["N1", lead({ campaign: "Brand Search" })],
  ]);
  const chats = buildConversations(messages, leads, NOW);

  const campaigns = sourceStats(chats, "campaign");
  assert.deepEqual(
    campaigns.map((s) => [s.channel, s.name, s.conversations]),
    [
      ["Paid Search", "Brand Search", 2],
      [UNKNOWN_CHANNEL, "Brand Search", 1],
      ["Paid Search", "Generic", 1],
      ["Paid Social", "Brand Search", 1],
    ],
  );
  const top = campaigns[0];
  assert.equal(top.kind, "campaign");
  assert.equal(top.share.toFixed(2), "66.67"); // 2 of the 3 chats of Paid Search
  assert.equal(top.sold, 1);
  assert.equal(top.lost, 1);
  assert.equal(top.soldRate, 50);
  assert.equal(top.ghostRate, 0);
  assert.equal(top.revenue, 1200);
  assert.equal(campaigns[1].share, 50); // 1 of the 2 chats with no channel

  const keywords = sourceStats(chats, "keyword");
  assert.deepEqual(
    keywords.map((s) => [s.channel, s.kind, s.name, s.conversations]),
    [["Paid Search", "keyword", "ครีมกันแดด", 2]],
  );
  assert.deepEqual(sourceStats([], "keyword"), []);
});

test("sourceNameOf tidies the stored name, and the name sent to the AI is short with personal data removed", () => {
  const t = NOW.getTime() - DAY;
  const leads = new Map<string, LeadFacts>([
    ["E1", lead({ campaign: "  Promo   12.12 ", keyword: "x".repeat(300) })],
    ["E2", lead({ channelGroup: "Paid Search", campaign: "promo 0812345678", keyword: "ครีมกันแดด" })],
  ]);
  const chats = buildConversations([msg("E1", "a", t), msg("E2", "b", t), msg("E3", "c", t)], leads, NOW);
  const chat = (id: string) => chats.find((c) => c.lineUserId === id)!;
  assert.equal(sourceNameOf(chat("E1"), "campaign"), "Promo 12.12");
  assert.equal(sourceNameOf(chat("E1"), "keyword").length, 120);
  assert.equal(sourceNameOf(chat("E3"), "campaign"), "");
  assert.equal(sourceNameOf(chat("E3"), "keyword"), "");
  assert.equal(sourcePromptName("y".repeat(120)).length, 40);
  assert.ok(!sourcePromptName("promo 0812345678").includes("0812345678"));
  const line = formatConversation(chat("E2"), 0);
  assert.ok(line.includes("· คีย์เวิร์ด ครีมกันแดด]"));
  assert.ok(line.includes("แคมเปญ promo"));
  assert.ok(!line.includes("0812345678"));
  assert.ok(!formatConversation(chat("E1"), 0).includes("ช่องทาง"));
});

/** `count` chats of a page; the first `sold` of them bought (value each), `hours` after the lead was made. */
function pageChats(
  name: string,
  page: SourcePage | undefined,
  count: number,
  { sold = 0, value = 0, hours = null as number | null, quiet = 0 } = {},
) {
  return Array.from({ length: count }, (_, i) => {
    // A quiet chat wrote long ago and never again.
    const t = i >= sold && i < sold + quiet ? NOW.getTime() - 30 * DAY : NOW.getTime() - DAY + i;
    const createdAt = new Date(t - 3_600_000);
    const facts = i < sold ? { status: "PAID", value, soldAt: hours === null ? null : new Date(createdAt.getTime() + hours * 3_600_000) } : {};
    return { id: `${name}${i}`, message: msg(`${name}${i}`, "สนใจ", t), lead: lead({ page, createdAt, ...facts }) };
  });
}
function pageConversations(...groups: ReturnType<typeof pageChats>[]) {
  const rows = groups.flat();
  return buildConversations(rows.map((r) => r.message), new Map(rows.map((r) => [r.id, r.lead])), NOW);
}
const PAGE_A = sourcePageOf("https://www.example.com/a?x=1", null);
const PAGE_B = sourcePageOf("https://example.com/b", null);

test("pageStats splits the chats by website page: pages first, then direct, then unknown", () => {
  const direct: SourcePage = { ...UNKNOWN_PAGE, kind: "direct", key: "direct" };
  const all = pageConversations(
    pageChats("U", undefined, 5),
    pageChats("D", direct, 4),
    pageChats("B", PAGE_B, 1),
    pageChats("A", PAGE_A, 1, { sold: 1, value: 500 }),
    pageChats("E", sourcePageOf(null, "https://example.com/a"), 1),
  );
  const out = pageStats(all);
  // The pressed page and the entry page of one address are one page.
  assert.deepEqual(out.map((p) => [p.key, p.conversations, p.entry]), [
    ["example.com/a", 2, 1],
    ["example.com/b", 1, 0],
    ["direct", 4, 0],
    [UNKNOWN_PAGE.key, 5, 0],
  ]);
  assert.equal(out[0].soldRate, 50);
  assert.equal(out[0].revenue, 500);
  assert.ok(Math.abs(out.reduce((sum, p) => sum + p.share, 0) - 100) < 1e-9);
  assert.deepEqual(pageStats([]), []);
  // A chat with no lead at all is of no known page.
  assert.deepEqual(pageStats(buildConversations([msg("X", "a", NOW.getTime())], new Map(), NOW)).map((p) => p.key), [UNKNOWN_PAGE.key]);
});

test("pagePromptName sends the path only, shortened and without personal data", () => {
  assert.equal(pagePromptName(PAGE_A), "/a");
  assert.ok(!pagePromptName(sourcePageOf("https://example.com/u/0812345678", null)).includes("0812345678"));
  assert.ok(pagePromptName(sourcePageOf(`https://example.com/${"long-".repeat(60)}`, null)).length <= 70);
});

test("pageHighlights points out the pages that stand out from the average of all chats", () => {
  const all = pageConversations(
    pageChats("A", PAGE_A, 10, { sold: 2, value: 1000, hours: 40, quiet: 6 }),
    pageChats("B", PAGE_B, 6, { sold: 5, value: 100, hours: 2 }),
    pageChats("U", undefined, 20, { sold: 2, value: 9000, hours: 1 }),
  );
  assert.deepEqual(pageHighlights(pageStats(all), computeStats(all)).map((h) => [h.kind, h.stat.key]), [
    ["chats", "example.com/a"],
    ["sold", "example.com/b"],
    ["revenue", "example.com/a"],
    ["fast", "example.com/b"],
    ["ghost", "example.com/a"],
  ]);
});

test("pageHighlights calls no rate a pattern from few chats, a small gap or a single page", () => {
  // One lucky chat fewer than the limit: only the most chats and the sales are named.
  const few = pageConversations(
    pageChats("A", PAGE_A, 10),
    pageChats("B", PAGE_B, MIN_CHATS_TO_COMPARE_PAGE - 1, { sold: MIN_CHATS_TO_COMPARE_PAGE - 1, value: 10, hours: 1 }),
  );
  assert.deepEqual(pageHighlights(pageStats(few), computeStats(few)).map((h) => h.kind), ["chats", "revenue"]);
  // A page as good as the average, and the only one.
  const one = pageConversations(pageChats("A", PAGE_A, 10, { sold: 5, value: 10, hours: 1 }));
  assert.deepEqual(pageHighlights(pageStats(one), computeStats(one)).map((h) => h.kind), ["chats"]);
  const none = pageConversations(pageChats("U", undefined, 10, { sold: 5, value: 10, hours: 1 }));
  assert.deepEqual(pageHighlights(pageStats(none), computeStats(none)), []);
});
