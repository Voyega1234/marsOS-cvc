import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bkkDay,
  buildConversations,
  channelStats,
  SOURCE_KINDS,
  sourceStats,
  CHARS_TOTAL,
  computeStats,
  pageStats,
  SAMPLE_MAX,
  UNKNOWN_CHANNEL,
  type ChatMessage,
  type Conversation,
  type LeadFacts,
} from "./chatInsights";
import {
  bucketStart,
  buildBuckets,
  buildReport,
  buildReportPrompt,
  channelsToDescribe,
  chatPeriodLabel,
  coverageLabel,
  firstChatDay,
  isChatId,
  MAX_CHANNELS,
  MAX_CHANNELS_ASKED,
  MAX_EVIDENCE,
  MAX_PAGES,
  MAX_PAGES_ASKED,
  MAX_SEGMENTS,
  MAX_SOURCES_ASKED,
  MAX_SOURCES_PER_CHANNEL,
  MIN_READ_PER_BUCKET,
  MIN_READ_PER_CHANNEL,
  MIN_READ_PER_PAGE,
  MIN_READ_PER_SOURCE,
  nextBucketStart,
  OTHER_SEGMENT_NAME,
  outcomeTrend,
  pagesToDescribe,
  parseInsightsAnswer,
  parseSavedReport,
  resolveGranularity,
  segmentStats,
  segmentTrend,
  sourcesToDescribe,
  verifyQuote,
  type ChatReport,
  type InsightsAnswer,
} from "./chatInsightsReport";
import { sourcePageOf } from "./sourcePage";

const DAY = 86_400_000;
const NOW = new Date("2026-12-15T12:00:00Z");

/** A moment on a day of December 2026 (Bangkok date = UTC date for hours before 17). */
const at = (dayOfMonth: number, hourUtc = 5) => Date.UTC(2026, 11, dayOfMonth, hourUtc);
const dayOf = (iso: string) => bkkDay(Date.parse(iso));
const approx = (actual: number | null, expected: number) => {
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);
};

function msg(lineUserId: string, text: string, atMs: number): ChatMessage {
  return { lineUserId, at: atMs, kind: "text", text, key: `${lineUserId}:${atMs}` };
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

// ---- Days, weeks and months ------------------------------------------------

test("resolveGranularity chooses the unit by the length of the period", () => {
  assert.deepEqual(resolveGranularity(undefined, 7), { granularity: "day", coarsened: false });
  assert.deepEqual(resolveGranularity(null, 31), { granularity: "day", coarsened: false });
  assert.deepEqual(resolveGranularity(undefined, 32), { granularity: "week", coarsened: false });
  assert.deepEqual(resolveGranularity(undefined, 182), { granularity: "week", coarsened: false });
  assert.deepEqual(resolveGranularity(undefined, 183), { granularity: "month", coarsened: false });
  assert.deepEqual(resolveGranularity("bogus", 10), { granularity: "day", coarsened: false });
  assert.deepEqual(resolveGranularity("", 400), { granularity: "month", coarsened: false });
});

test("resolveGranularity makes a requested unit coarser only when it would give too many points", () => {
  assert.deepEqual(resolveGranularity("day", 200), { granularity: "week", coarsened: true });
  assert.deepEqual(resolveGranularity("day", 120), { granularity: "day", coarsened: false });
  assert.deepEqual(resolveGranularity("week", 30), { granularity: "week", coarsened: false });
  assert.deepEqual(resolveGranularity("week", 900), { granularity: "month", coarsened: true });
  assert.deepEqual(resolveGranularity("month", 5), { granularity: "month", coarsened: false });
});

test("bucketStart: a week starts on Monday and a month on the 1st", () => {
  const tuesday = dayOf("2026-12-15T12:00:00Z");
  assert.equal(bucketStart(tuesday, "day"), tuesday);
  assert.equal(bucketStart(tuesday, "week"), dayOf("2026-12-14T12:00:00Z"));
  // A Monday is its own week start; the Sunday before the next Monday still belongs to the same week.
  assert.equal(bucketStart(dayOf("2026-12-14T12:00:00Z"), "week"), dayOf("2026-12-14T12:00:00Z"));
  assert.equal(bucketStart(dayOf("2026-12-20T12:00:00Z"), "week"), dayOf("2026-12-14T12:00:00Z"));
  // Sunday 17:00 UTC is already Monday in Bangkok.
  assert.equal(bucketStart(dayOf("2026-12-20T17:00:00Z"), "week"), dayOf("2026-12-21T12:00:00Z"));
  assert.equal(bucketStart(tuesday, "month"), dayOf("2026-12-01T12:00:00Z"));
  assert.equal(bucketStart(dayOf("2026-12-31T12:00:00Z"), "month"), dayOf("2026-12-01T12:00:00Z"));
});

test("nextBucketStart steps a day, a week or a month, across a year boundary", () => {
  const dec = dayOf("2026-12-01T12:00:00Z");
  assert.equal(nextBucketStart(dec, "day"), dec + 1);
  assert.equal(nextBucketStart(dec, "week"), dec + 7);
  assert.equal(nextBucketStart(dec, "month"), dayOf("2027-01-01T12:00:00Z"));
  const jan = dayOf("2027-01-01T12:00:00Z");
  assert.equal(nextBucketStart(jan, "month"), dayOf("2027-02-01T12:00:00Z"));
  assert.equal(nextBucketStart(dayOf("2027-02-01T12:00:00Z"), "month"), dayOf("2027-03-01T12:00:00Z"));
});

test("buildBuckets is contiguous, covers both ends and has the right count", () => {
  const from = dayOf("2026-12-01T12:00:00Z");
  const to = dayOf("2026-12-15T12:00:00Z");

  const days = buildBuckets(from, to, "day");
  assert.equal(days.length, 15);
  assert.equal(days[0].start, from);
  assert.equal(days[days.length - 1].end, to + 1);

  // 1 December 2026 is a Tuesday: weeks start 30 Nov, 7 Dec, 14 Dec.
  const weeks = buildBuckets(from, to, "week");
  assert.equal(weeks.length, 3);
  assert.equal(weeks[0].start, dayOf("2026-11-30T12:00:00Z"));
  assert.ok(weeks[0].start <= from);
  assert.ok(weeks[weeks.length - 1].end > to);

  const months = buildBuckets(dayOf("2026-11-20T12:00:00Z"), dayOf("2027-01-05T12:00:00Z"), "month");
  assert.deepEqual(
    months.map((b) => b.label),
    ["พ.ย. 69", "ธ.ค. 69", "ม.ค. 70"],
  );

  for (const buckets of [days, weeks, months]) {
    for (let i = 1; i < buckets.length; i++) assert.equal(buckets[i - 1].end, buckets[i].start);
    for (const b of buckets) {
      assert.equal(typeof b.label, "string");
      assert.ok(b.label.length > 0);
      assert.equal(typeof b.title, "string");
      assert.ok(b.title.length > 0);
      assert.ok(b.end > b.start);
    }
  }
  assert.equal(days[0].label, "1 ธ.ค.");
  assert.equal(days[0].title, "1 ธ.ค. 69");
  assert.ok(weeks[0].title.startsWith("สัปดาห์ "));
  assert.equal(months[1].title, "เดือน ธ.ค. 69");
});

// ---- Counted trend ----------------------------------------------------------

function trendConversations(): Conversation[] {
  const messages = [
    msg("U1", "a", at(10, 5)),
    msg("U1", "b", at(10, 8)), // same day as the first: counted once
    msg("U1", "c", at(12, 5)),
    msg("U2", "d", at(12, 6)),
    msg("U3", "e", at(10, 6)),
    msg("U4", "f", at(14, 5)),
  ];
  const leads = new Map<string, LeadFacts>([
    ["U1", lead({ status: "PAID" })],
    ["U2", lead({ status: "LOST" })],
  ]);
  return buildConversations(messages, leads, NOW);
}

test("outcomeTrend counts a customer once in each day bucket they wrote in", () => {
  const conversations = trendConversations();
  const buckets = buildBuckets(dayOf("2026-12-10T12:00:00Z"), dayOf("2026-12-14T12:00:00Z"), "day");
  const points = outcomeTrend(conversations, buckets, "day");
  assert.equal(points.length, 5);

  const [d10, d11, d12, d13, d14] = points;
  assert.deepEqual([d10.total, d10.SOLD, d10.GHOSTED, d10.LOST, d10.ACTIVE], [2, 1, 1, 0, 0]);
  assert.deepEqual([d12.total, d12.SOLD, d12.GHOSTED, d12.LOST, d12.ACTIVE], [2, 1, 0, 1, 0]);
  assert.deepEqual([d14.total, d14.SOLD, d14.GHOSTED, d14.LOST, d14.ACTIVE], [1, 0, 0, 0, 1]);
  assert.equal(d11.total, 0);
  assert.equal(d13.total, 0);
  // U1 wrote on two days: counted in both.
  assert.equal(points.reduce((sum, p) => sum + p.total, 0), 5);
  assert.equal(d10.label, buckets[0].label);
  assert.equal(d10.title, buckets[0].title);
});

test("outcomeTrend counts a customer only once in a week bucket that holds both days", () => {
  const conversations = trendConversations();
  const buckets = buildBuckets(dayOf("2026-12-10T12:00:00Z"), dayOf("2026-12-14T12:00:00Z"), "week");
  // 10 to 12 December fall in the week of 7 December; 14 December starts the next week.
  assert.equal(buckets.length, 2);
  const [first, second] = outcomeTrend(conversations, buckets, "week");
  assert.deepEqual([first.total, first.SOLD, first.LOST, first.GHOSTED, first.ACTIVE], [3, 1, 1, 1, 0]);
  assert.deepEqual([second.total, second.ACTIVE], [1, 1]);
});

test("outcomeTrend gives null rates for an empty bucket and a percentage otherwise", () => {
  const buckets = buildBuckets(dayOf("2026-12-10T12:00:00Z"), dayOf("2026-12-14T12:00:00Z"), "day");
  const points = outcomeTrend(trendConversations(), buckets, "day");
  assert.equal(points[1].soldRate, null);
  assert.equal(points[1].ghostRate, null);
  approx(points[0].soldRate, 50);
  approx(points[0].ghostRate, 50);
  approx(points[4].soldRate, 0);
  approx(points[4].ghostRate, 0);

  const week = outcomeTrend(trendConversations(), buildBuckets(dayOf("2026-12-10T12:00:00Z"), dayOf("2026-12-12T12:00:00Z"), "week"), "week");
  approx(week[0].soldRate, 100 / 3);

  // No chat at all: every bucket is kept, with zeros.
  const empty = outcomeTrend([], buckets, "day");
  assert.equal(empty.length, 5);
  assert.ok(empty.every((p) => p.total === 0 && p.soldRate === null && p.ghostRate === null));
});

test("chatPeriodLabel names the range, and says so differently for all", () => {
  const from = dayOf("2026-11-16T12:00:00Z");
  const to = dayOf("2026-12-15T12:00:00Z");
  const label = chatPeriodLabel("30d", from, to);
  assert.ok(label.includes("30 วัน"));
  assert.ok(label.includes("16 พ.ย. 69"));
  assert.ok(label.includes("15 ธ.ค. 69"));
  const all = chatPeriodLabel("all", from, to);
  assert.ok(all.includes("ทั้งหมด"));
  assert.notEqual(all, label);
  assert.ok(!all.includes("30 วัน"));
});

test("firstChatDay is the earliest message day, or the fallback with no chat", () => {
  const conversations = trendConversations();
  const fallback = dayOf("2026-12-14T12:00:00Z");
  assert.equal(firstChatDay(conversations, fallback), dayOf("2026-12-10T12:00:00Z"));
  assert.equal(firstChatDay([], fallback), fallback);
  // A fallback earlier than the first chat wins.
  assert.equal(firstChatDay(conversations, dayOf("2026-12-01T12:00:00Z")), dayOf("2026-12-01T12:00:00Z"));
});

// ---- The request sent to the AI ---------------------------------------------

test("buildReportPrompt numbers chats in order, names the project and holds no id or raw contact", () => {
  const messages = [
    msg("Usecretuserid001", "สนใจคอร์สครับ โทร 0812345678 เมล buyer@example.com", at(10, 5)),
    msg("Usecretuserid002", "ราคาเท่าไหร่คะ", at(11, 5)),
    msg("Usecretuserid003", "ขอรายละเอียด", at(12, 5)),
  ];
  const conversations = buildConversations(messages, new Map(), NOW);
  const stats = computeStats(conversations);
  const { prompt, included } = buildReportPrompt(conversations, {
    projectName: "Project A",
    businessType: null,
    periodLabel: "30 วันล่าสุด (ทดสอบ)",
    stats,
    trend: [],
    trendUnit: "วัน",
  });
  assert.deepEqual(
    included.map((c) => c.lineUserId),
    conversations.map((c) => c.lineUserId),
  );
  assert.ok(prompt.includes("#1 ["));
  assert.ok(prompt.includes("#3 ["));
  assert.ok(!prompt.includes("#4 ["));
  assert.ok(prompt.includes("Project A"));
  assert.ok(prompt.includes("30 วันล่าสุด (ทดสอบ)"));
  assert.ok(!prompt.includes("Usecretuserid"));
  assert.ok(!prompt.includes("0812345678"));
  assert.ok(!prompt.includes("buyer@example.com"));
  assert.ok(prompt.includes("[เลข]"));
  assert.ok(prompt.includes("[อีเมล]"));
});

test("buildReportPrompt stops adding chats before the total would pass CHARS_TOTAL", () => {
  const messages: ChatMessage[] = [];
  for (let i = 0; i < 400; i++) messages.push(msg(`G${i}`, "ก".repeat(2000), at(1, 5) + i));
  const sample = buildConversations(messages, new Map(), NOW);
  assert.equal(sample.length, 400);
  const { prompt, included } = buildReportPrompt(sample, {
    projectName: "Project A",
    businessType: "Retail",
    periodLabel: "p",
    stats: computeStats(sample),
    trend: [],
    trendUnit: "วัน",
  });
  assert.ok(included.length > 0);
  assert.ok(included.length < sample.length);
  const lines = prompt.split("\n").filter((l) => /^#\d+ \[/.test(l));
  assert.equal(lines.length, included.length);
  assert.ok(lines.reduce((sum, l) => sum + l.length, 0) <= CHARS_TOTAL);
  assert.ok(prompt.includes("Project A (Retail)"));
});

// ---- Channels ---------------------------------------------------------------

/** 4 chats from Paid Social (3 read), 1 from Paid Search, 3 with no channel. */
function channelFixture(): { all: Conversation[]; included: Conversation[] } {
  const messages = [
    msg("P1", "สนใจสินค้าเอ ราคาเท่าไหร่ครับ", at(10, 5)),
    msg("P1", "โอนเงินแล้วนะครับ", at(11, 5)),
    msg("P2", "ขอดูรีวิวก่อนค่ะ", at(10, 6)),
    msg("P3", "ผ่อนได้ไหมคะ", at(10, 7)),
    msg("P4", "มีสีอื่นไหม", at(10, 8)),
    msg("Q1", "ส่งต่างจังหวัดไหม", at(10, 9)),
    msg("U1", "สวัสดีค่ะ สนใจ", at(10, 10)),
    msg("U2", "ขอราคาหน่อย", at(10, 11)),
    msg("U3", "ร้านเปิดกี่โมง", at(10, 12)),
  ];
  const leads = new Map<string, LeadFacts>([
    ["P1", lead({ status: "PAID", value: 1500, channelGroup: "Paid Social" })],
    ["P2", lead({ channelGroup: "Paid Social" })],
    ["P3", lead({ channelGroup: " Paid Social " })],
    ["P4", lead({ channelGroup: "Paid Social" })],
    ["Q1", lead({ channelGroup: "Paid Search" })],
    ["U1", lead()], // a lead with no channel
  ]);
  const all = buildConversations(messages, leads, NOW);
  const included = ["P1", "P2", "P3", "Q1", "U1", "U2", "U3"].map((id) => {
    const found = all.find((c) => c.lineUserId === id);
    assert.ok(found, `no chat ${id}`);
    return found;
  });
  return { all, included };
}

const PROMPT_CONTEXT = { projectName: "Project A", businessType: null, periodLabel: "p", trend: [], trendUnit: "วัน" };

test("channelsToDescribe names the channels with enough chats read, biggest first, the unknown one last", () => {
  const { all, included } = channelFixture();
  assert.deepEqual(channelsToDescribe(included, channelStats(all)), ["Paid Social", UNKNOWN_CHANNEL]);
  // One chat fewer of a channel read: it is no longer described.
  assert.deepEqual(
    channelsToDescribe(
      included.filter((c) => c.lineUserId !== "P3"),
      channelStats(all),
    ),
    [],
  );
});

test("channelsToDescribe asks nothing when no tracked channel has enough chats, and at most MAX_CHANNELS_ASKED", () => {
  const { all, included } = channelFixture();
  const unknownOnly = included.filter((c) => c.lineUserId.startsWith("U"));
  assert.equal(unknownOnly.length, MIN_READ_PER_CHANNEL);
  assert.deepEqual(channelsToDescribe(unknownOnly, channelStats(all)), []);

  const messages: ChatMessage[] = [];
  const leads = new Map<string, LeadFacts>();
  for (let channel = 0; channel < MAX_CHANNELS_ASKED + 2; channel++) {
    for (let i = 0; i < MIN_READ_PER_CHANNEL; i++) {
      messages.push(msg(`C${channel}x${i}`, "สนใจ", at(10, 5) + channel * 10 + i));
      leads.set(`C${channel}x${i}`, lead({ channelGroup: `Channel ${channel}` }));
    }
  }
  const many = buildConversations(messages, leads, NOW);
  assert.equal(channelsToDescribe(many, channelStats(many)).length, MAX_CHANNELS_ASKED);
});

test("buildReportPrompt lists the channels with their counted numbers and their sample chats, and asks for each", () => {
  const { all, included } = channelFixture();
  const { prompt, included: sent } = buildReportPrompt(included, { ...PROMPT_CONTEXT, stats: computeStats(all), channels: channelStats(all) });
  assert.deepEqual(sent, included);
  assert.match(prompt, /- Paid Social: 4 แชท \(50%\) · ปิดการขาย 25% · ทักแล้วหาย \d+% · แชทตัวอย่าง #1 #2 #3\n/);
  assert.match(prompt, /- Paid Search: 1 แชท \(13%\) · .* · แชทตัวอย่าง #4\n/);
  assert.match(prompt, /- ไม่ทราบช่องทาง: 3 แชท \(38%\) · .* · แชทตัวอย่าง #5 #6 #7\n/);
  assert.ok(prompt.includes("ช่องทางที่ต้องอธิบาย: Paid Social, ไม่ทราบช่องทาง\n"));
  assert.ok(prompt.includes("5. อธิบายพฤติกรรมของลูกค้าแต่ละช่องทาง"));
  assert.ok(prompt.includes('"channels": [{"channel":'));
  // The chat of a channel that is not read says so.
  const withoutSearch = buildReportPrompt(
    included.filter((c) => c.lineUserId !== "Q1"),
    { ...PROMPT_CONTEXT, stats: computeStats(all), channels: channelStats(all) },
  ).prompt;
  assert.match(withoutSearch, /- Paid Search: 1 แชท .* · แชทตัวอย่าง ไม่มี\n/);
});

test("buildReportPrompt leaves the channel part out when no channel is given or none can be described", () => {
  const { all, included } = channelFixture();
  const context = { ...PROMPT_CONTEXT, stats: computeStats(all) };
  const unknownOnly = included.filter((c) => c.lineUserId.startsWith("U"));
  for (const prompt of [
    buildReportPrompt(included, context).prompt,
    buildReportPrompt(included, { ...context, channels: [] }).prompt,
    buildReportPrompt(unknownOnly, { ...context, channels: channelStats(all) }).prompt,
  ]) {
    assert.ok(!prompt.includes("ช่องทางที่ต้องอธิบาย"));
    assert.ok(!prompt.includes('"channels"'));
    assert.ok(!prompt.includes("5. อธิบาย"));
    assert.ok(prompt.includes("4. ให้คำแนะนำในฐานะ Marketing Agent"));
  }
});

test("buildReport matches a channel by its stored name, its Thai label or the unknown label, once each", () => {
  const { all, included } = channelFixture();
  const answer = parseInsightsAnswer({
    summary: "s",
    channels: [
      {
        channel: "ช่องทาง โฆษณา  social",
        behaviour: "ถามราคาแล้วโอนเร็ว",
        signals: ["ถามราคา"],
        advice: "ส่งราคาทันที",
        evidence: [
          { chat: 1, quote: "ราคาเท่าไหร่" },
          { chat: 3, quote: "ผ่อนได้ไหมคะ" },
          { chat: 5, quote: "สวัสดีค่ะ สนใจ" }, // a real quote of a chat with no channel
          { chat: 2, quote: "ข้อความที่ไม่มีอยู่จริง" },
        ],
      },
      { channel: "Paid Social", behaviour: "ซ้ำ", evidence: [] }, // the same channel again
      { channel: "Paid Search", behaviour: "อ่านแชทเดียว", evidence: [{ chat: 4, quote: "ส่งต่างจังหวัดไหม" }] }, // 1 chat read
      { channel: "TikTok", behaviour: "ไม่มีช่องทางนี้", evidence: [] },
      { channel: "ไม่ทราบช่องทาง", behaviour: "ทักสั้น ๆ", evidence: [{ chat: 6, quote: "ขอราคาหน่อย" }] },
    ],
  });
  assert.ok(answer);
  const report = buildReport(answer, included, all, {
    generatedAt: "2026-12-15T05:00:00.000Z",
    generatedBy: "staff@example.com",
    range: "30d",
    periodLabel: "30 วันล่าสุด",
    fromDay: dayOf("2026-12-10T12:00:00Z"),
    toDay: dayOf("2026-12-14T12:00:00Z"),
  });
  assert.deepEqual(report.channels, [
    {
      key: "Paid Social",
      read: 3,
      behaviour: "ถามราคาแล้วโอนเร็ว",
      signals: ["ถามราคา"],
      advice: "ส่งราคาทันที",
      evidence: [
        { id: "P1", quote: "สนใจสินค้าเอ ราคาเท่าไหร่ครับ", at: at(10, 5), outcome: "SOLD" },
        { id: "P3", quote: "ผ่อนได้ไหมคะ", at: at(10, 7), outcome: "GHOSTED" },
      ],
      sources: [],
    },
    {
      key: UNKNOWN_CHANNEL,
      read: 3,
      behaviour: "ทักสั้น ๆ",
      signals: [],
      advice: "",
      evidence: [{ id: "U2", quote: "ขอราคาหน่อย", at: at(10, 11), outcome: "GHOSTED" }],
      sources: [],
    },
  ]);
  assert.deepEqual(parseSavedReport(JSON.stringify(report)), report);
});

// ---- Campaigns and keywords ---------------------------------------------------

/**
 * Paid Search: 6 chats of one campaign (5 read), 4 of them of one keyword (3 read) and 2 of
 * another keyword. Paid Social: 3 chats of one campaign, no keyword. 1 chat with no channel.
 */
function sourceFixture(): { all: Conversation[]; included: Conversation[] } {
  const search = (keyword: string, over: Partial<LeadFacts> = {}) =>
    lead({ channelGroup: "Paid Search", campaign: "Brand Search", keyword, ...over });
  const messages = [
    msg("K1", "ครีมกันแดดตัวไหนดีคะ", at(10, 1)),
    msg("K1", "โอนแล้วค่ะ", at(11, 1)),
    msg("K2", "กันน้ำไหมคะ", at(10, 2)),
    msg("K3", "มีขนาดเล็กไหม", at(10, 3)),
    msg("K4", "ส่งกี่วัน", at(10, 4)),
    msg("K5", "ราคาเท่าไหร่", at(10, 5)),
    msg("K6", "แพงกว่าร้านอื่นไหม", at(10, 6)),
    msg("S1", "เห็นโปรจากโฆษณา", at(10, 7)),
    msg("S2", "โปรหมดวันไหน", at(10, 8)),
    msg("S3", "ขอโค้ดส่วนลด", at(10, 9)),
    msg("U1", "สวัสดีค่ะ", at(10, 10)),
  ];
  const leads = new Map<string, LeadFacts>([
    ["K1", search("ครีมกันแดด", { status: "PAID", value: 900 })],
    ["K2", search(" ครีมกันแดด ")],
    ["K3", search("ครีมกันแดด")],
    ["K4", search("ครีมกันแดด")],
    ["K5", search("sunscreen ราคา")],
    ["K6", search("sunscreen ราคา")],
    ["S1", lead({ channelGroup: "Paid Social", campaign: "Promo 12.12" })],
    ["S2", lead({ channelGroup: "Paid Social", campaign: "Promo 12.12" })],
    ["S3", lead({ channelGroup: "Paid Social", campaign: "Promo 12.12" })],
  ]);
  const all = buildConversations(messages, leads, NOW);
  const included = ["K1", "K2", "K3", "K5", "K6", "S1", "S2", "S3", "U1"].map((id) => {
    const found = all.find((c) => c.lineUserId === id);
    assert.ok(found, `no chat ${id}`);
    return found;
  });
  return { all, included };
}

const allSources = (all: Conversation[]) => SOURCE_KINDS.flatMap((kind) => sourceStats(all, kind));

test("sourcesToDescribe names the campaigns and keywords of the described channels with enough chats read", () => {
  const { all, included } = sourceFixture();
  const asked = channelsToDescribe(included, channelStats(all));
  assert.deepEqual(asked, ["Paid Search", "Paid Social"]);
  assert.deepEqual(sourcesToDescribe(included, asked), [
    { channel: "Paid Search", kind: "campaign", name: "Brand Search", read: 5 },
    { channel: "Paid Social", kind: "campaign", name: "Promo 12.12", read: 3 },
    { channel: "Paid Search", kind: "keyword", name: "ครีมกันแดด", read: 3 },
  ]);
  // Only of the channels that are described.
  assert.deepEqual(
    sourcesToDescribe(included, ["Paid Social"]).map((s) => s.name),
    ["Promo 12.12"],
  );
  assert.deepEqual(sourcesToDescribe(included, []), []);
});

test("sourcesToDescribe asks for at most MAX_SOURCES_ASKED", () => {
  const messages: ChatMessage[] = [];
  const leads = new Map<string, LeadFacts>();
  for (let campaign = 0; campaign < MAX_SOURCES_ASKED + 3; campaign++) {
    for (let i = 0; i < MIN_READ_PER_SOURCE; i++) {
      messages.push(msg(`M${campaign}x${i}`, "สนใจ", at(10, 5) + campaign * 10 + i));
      leads.set(`M${campaign}x${i}`, lead({ channelGroup: "Paid Social", campaign: `Campaign ${campaign}` }));
    }
  }
  const many = buildConversations(messages, leads, NOW);
  assert.equal(sourcesToDescribe(many, ["Paid Social"]).length, MAX_SOURCES_ASKED);
});

test("buildReportPrompt lists the campaigns and keywords to describe with their counted numbers and sample chats", () => {
  const { all, included } = sourceFixture();
  const context = { ...PROMPT_CONTEXT, stats: computeStats(all), channels: channelStats(all) };
  const { prompt, sources: askedSources } = buildReportPrompt(included, { ...context, sources: allSources(all) });
  // The asked list comes back in the order of the references.
  assert.deepEqual(askedSources.map((src) => src.name), ["Brand Search", "Promo 12.12", "ครีมกันแดด"]);
  assert.deepEqual(buildReportPrompt(included, context).sources, []);
  assert.ok(prompt.includes("แคมเปญและคีย์เวิร์ดที่ต้องอธิบาย"));
  assert.ok(prompt.includes('- [S1] ช่องทาง Paid Search · แคมเปญ "Brand Search": 6 แชท · ปิดการขาย 17% · ทักแล้วหาย 83% · แชทตัวอย่าง #1 #2 #3 #4 #5\n'));
  assert.ok(prompt.includes('- [S3] ช่องทาง Paid Search · คีย์เวิร์ด "ครีมกันแดด": 4 แชท · ปิดการขาย 25% · ทักแล้วหาย 75% · แชทตัวอย่าง #1 #2 #3\n'));
  assert.ok(prompt.includes('- [S2] ช่องทาง Paid Social · แคมเปญ "Promo 12.12": 3 แชท · ปิดการขาย 0% · ทักแล้วหาย 100% · แชทตัวอย่าง #6 #7 #8\n'));
  assert.ok(!prompt.includes('คีย์เวิร์ด "sunscreen ราคา"')); // only 2 of its chats are read
  assert.ok(prompt.includes('"sources": [{"ref": "S1", "type": "campaign | keyword"'));
  assert.ok(prompt.includes('ใส่รหัสอ้างอิงของรายการนั้นใน "ref"'));
  assert.ok(prompt.includes('ใน "sources" ของช่องทางนั้น'));
  // Each chat line names its campaign and keyword.
  assert.ok(prompt.includes("· ช่องทาง Paid Search · แคมเปญ Brand Search · คีย์เวิร์ด ครีมกันแดด]"));

  // Without the counted campaigns and keywords the channel part stays as it was.
  const plain = buildReportPrompt(included, context).prompt;
  assert.ok(plain.includes("ช่องทางที่ต้องอธิบาย: Paid Search, Paid Social\n"));
  assert.ok(!plain.includes("แคมเปญและคีย์เวิร์ดที่ต้องอธิบาย"));
  assert.ok(!plain.includes('"sources"'));
});

test("buildReport keeps a campaign or keyword only for its own channel and with enough chats read", () => {
  const { all, included } = sourceFixture();
  const answer = parseInsightsAnswer({
    summary: "s",
    channels: [
      {
        channel: "Paid Search",
        behaviour: "ค้นหาแล้วถามรายละเอียด",
        sources: [
          { type: "keyword", name: '"ครีมกันแดด"', behaviour: "ถามคุณสมบัติก่อนซื้อ" },
          { type: "แคมเปญ", name: "brand  search", behaviour: "รู้จักแบรนด์อยู่แล้ว" },
          { type: "keyword", name: "sunscreen ราคา", behaviour: "อ่านแค่ 2 แชท" },
          { type: "campaign", name: "Promo 12.12", behaviour: "แคมเปญของช่องทางอื่น" },
          { type: "keyword", name: "ครีมกันแดด", behaviour: "ซ้ำ" },
          { type: "keyword", name: "Brand Search", behaviour: "ชื่อนี้เป็นแคมเปญ ไม่ใช่คีย์เวิร์ด" },
          { type: "campaign", name: "ไม่มีแคมเปญนี้", behaviour: "x" },
        ],
      },
      { channel: "Paid Social", behaviour: "มาจากโปร", sources: [{ kind: "campaign", name: "Promo 12.12", behaviour: "ถามวันหมดโปร" }] },
    ],
  });
  assert.ok(answer);
  const report = buildReport(answer, included, all, {
    generatedAt: "2026-12-15T05:00:00.000Z",
    generatedBy: "staff@example.com",
    range: "30d",
    periodLabel: "30 วันล่าสุด",
    fromDay: dayOf("2026-12-10T12:00:00Z"),
    toDay: dayOf("2026-12-14T12:00:00Z"),
  });
  assert.deepEqual(
    report.channels.map((ch) => [ch.key, ch.sources]),
    [
      [
        "Paid Search",
        [
          { kind: "keyword", name: "ครีมกันแดด", read: 3, behaviour: "ถามคุณสมบัติก่อนซื้อ" },
          { kind: "campaign", name: "Brand Search", read: 5, behaviour: "รู้จักแบรนด์อยู่แล้ว" },
        ],
      ],
      ["Paid Social", [{ kind: "campaign", name: "Promo 12.12", read: 3, behaviour: "ถามวันหมดโปร" }]],
    ],
  );
  assert.deepEqual(parseSavedReport(JSON.stringify(report)), report);
});

test("buildReport tells apart campaigns stored as an ad platform's campaign id by their reference", () => {
  // The id of a campaign is a long number, which is removed from the name sent to the AI:
  // both campaigns read "[เลข]" there.
  const ids = ["21000000001", "21000000002"];
  const messages: ChatMessage[] = [];
  const leads = new Map<string, LeadFacts>();
  ids.forEach((campaign, c) => {
    for (let i = 0; i < MIN_READ_PER_SOURCE; i++) {
      messages.push(msg(`N${c}x${i}`, "สนใจค่ะ", at(10, 2) + c * 10 + i));
      leads.set(`N${c}x${i}`, lead({ channelGroup: "Paid Search", campaign }));
    }
  });
  for (let i = 0; i < 3; i++) {
    messages.push(msg(`P${i}`, "ขอโปร", at(10, 6) + i));
    leads.set(`P${i}`, lead({ channelGroup: "Paid Social", campaign: "Promo 12.12" }));
  }
  const all = buildConversations(messages, leads, NOW);
  const context = { ...PROMPT_CONTEXT, stats: computeStats(all), channels: channelStats(all), sources: allSources(all) };
  const { prompt, included, sources: askedSources } = buildReportPrompt(all, context);
  assert.deepEqual(askedSources.map((src) => src.name), [...ids, "Promo 12.12"]);
  assert.ok(prompt.includes('- [S1] ช่องทาง Paid Search · แคมเปญ "[เลข]": 3 แชท'));
  assert.ok(prompt.includes('- [S2] ช่องทาง Paid Search · แคมเปญ "[เลข]": 3 แชท'));
  assert.ok(!prompt.includes(ids[0]) && !prompt.includes(ids[1]));

  const answer = parseInsightsAnswer({
    summary: "s",
    channels: [
      {
        channel: "Paid Search",
        behaviour: "ค้นหาแล้วทัก",
        sources: [
          { ref: "S2", type: "campaign", name: "[เลข]", behaviour: "ของแคมเปญที่สอง" },
          { ref: "[s1]", type: "campaign", behaviour: "ของแคมเปญแรก" },
          { type: "campaign", name: "[เลข]", behaviour: "ไม่มีรหัส บอกไม่ได้ว่าแคมเปญไหน" },
          { ref: "S3", type: "campaign", name: "[เลข]", behaviour: "รหัสของช่องทางอื่น ชื่อก็บอกไม่ได้" },
          { ref: "S9", type: "campaign", name: "x", behaviour: "ไม่มีรหัสนี้" },
        ],
      },
      // A wrong reference falls back to the name, which is the only one of its channel.
      { channel: "Paid Social", behaviour: "มาจากโปร", sources: [{ ref: "S1", type: "campaign", name: "Promo 12.12", behaviour: "ถามโปร" }] },
    ],
  });
  assert.ok(answer);
  const meta = {
    generatedAt: "2026-12-15T05:00:00.000Z",
    generatedBy: "staff@example.com",
    range: "30d",
    periodLabel: "30 วันล่าสุด",
    fromDay: dayOf("2026-12-10T12:00:00Z"),
    toDay: dayOf("2026-12-14T12:00:00Z"),
  };
  const report = buildReport(answer, included, all, meta, askedSources);
  assert.deepEqual(
    report.channels.map((ch) => [ch.key, ch.sources]),
    [
      [
        "Paid Search",
        [
          { kind: "campaign", name: ids[1], read: 3, behaviour: "ของแคมเปญที่สอง" },
          { kind: "campaign", name: ids[0], read: 3, behaviour: "ของแคมเปญแรก" },
        ],
      ],
      ["Paid Social", [{ kind: "campaign", name: "Promo 12.12", read: 3, behaviour: "ถามโปร" }]],
    ],
  );
  // Without the asked list no reference can be read: a name two campaigns share is dropped.
  assert.deepEqual(
    buildReport(answer, included, all, meta).channels.map((ch) => ch.sources.map((src) => src.name)),
    [[], ["Promo 12.12"]],
  );
});

// ---- The AI's answer --------------------------------------------------------

test("parseInsightsAnswer reads the reference of a campaign or keyword in the forms the AI writes it", () => {
  const sources = [
    { ref: "S2", type: "campaign", name: "a", behaviour: "b" },
    { ref: " [s 3] ", type: "campaign", name: "a", behaviour: "b" },
    { ref: 4, type: "keyword", name: "a", behaviour: "b" },
    { id: "S5", type: "keyword", behaviour: "b" },
    { ref: "S0", type: "campaign", name: "a", behaviour: "b" },
    { ref: "campaign 7", type: "campaign", name: "a", behaviour: "b" },
    { ref: "S0", type: "campaign", behaviour: "no name and no usable reference" },
  ];
  const out = parseInsightsAnswer({ summary: "s", channels: [{ channel: "Paid Search", behaviour: "b", sources }] });
  assert.ok(out);
  assert.deepEqual(out.channels[0].sources, [
    { kind: "campaign", name: "a", behaviour: "b", ref: 2 },
    { kind: "campaign", name: "a", behaviour: "b", ref: 3 },
    { kind: "keyword", name: "a", behaviour: "b", ref: 4 },
    { kind: "keyword", name: "", behaviour: "b", ref: 5 },
    { kind: "campaign", name: "a", behaviour: "b" },
    { kind: "campaign", name: "a", behaviour: "b" },
  ]);
});

test("parseInsightsAnswer reads the campaigns and keywords of a channel and drops what it cannot use", () => {
  const sources = [
    { type: " Keyword ", name: "  ครีมกันแดด ", behavior: "โทร 0812345678 แล้วถาม" },
    { kind: "คีย์เวิร์ด", name: "k2", description: "d" },
    { type: "คำค้น", name: "k3", behaviour: "b".repeat(500) },
    { type: "campaign", name: "c1", behaviour: "b" },
    { type: "adset", name: "a1", behaviour: "b" },
    { type: "campaign", name: "", behaviour: "b" },
    { type: "campaign", name: "c2" },
    { name: "c3", behaviour: "b" },
    "junk",
    null,
    ...Array.from({ length: MAX_SOURCES_PER_CHANNEL }, (_, i) => ({ type: "campaign", name: `more ${i}`, behaviour: "b" })),
  ];
  const out = parseInsightsAnswer({ summary: "s", channels: [{ channel: "Paid Search", behaviour: "b", sources }, { channel: "Direct", behaviour: "b", sources: "x" }] });
  assert.ok(out);
  const kept = out.channels[0].sources;
  assert.equal(kept.length, MAX_SOURCES_PER_CHANNEL);
  assert.deepEqual(
    kept.slice(0, 4).map((s) => [s.kind, s.name]),
    [
      ["keyword", "ครีมกันแดด"],
      ["keyword", "k2"],
      ["keyword", "k3"],
      ["campaign", "c1"],
    ],
  );
  assert.ok(!kept[0].behaviour.includes("0812345678"));
  assert.equal(kept[1].behaviour, "d");
  assert.equal(kept[2].behaviour.length, 300);
  assert.equal(kept[4].name, "more 0");
  assert.deepEqual(out.channels[1].sources, []);
});

test("parseInsightsAnswer reads the channel part, takes both spellings and drops what has no name or no text", () => {
  const out = parseInsightsAnswer({
    summary: "s",
    channels: [
      { channel: "  Paid Social ", behavior: "โทร 0812345678 แล้วถามราคา", signals: ["s1", "", 5, "x".repeat(200)], advice: "a".repeat(700), evidence: [{ chat: 1, quote: " q " }] },
      { channel: "Paid Search" },
      { behaviour: "no name" },
      "junk",
      null,
      { channel: "Direct", description: "เข้ามาเอง" },
    ],
  });
  assert.ok(out);
  assert.equal(out.channels.length, 2);
  assert.equal(out.channels[0].channel, "Paid Social");
  assert.ok(!out.channels[0].behaviour.includes("0812345678"));
  assert.deepEqual(out.channels[0].signals, ["s1", "x".repeat(80)]);
  assert.equal(out.channels[0].advice.length, 600);
  assert.deepEqual(out.channels[0].evidence, [{ chat: 1, quote: "q" }]);
  assert.deepEqual(out.channels[1], { channel: "Direct", behaviour: "เข้ามาเอง", signals: [], advice: "", evidence: [], sources: [] });
});

test("parseInsightsAnswer gives no channel without the key, caps the count, and channels alone are not an answer", () => {
  assert.deepEqual(parseInsightsAnswer({ summary: "s" })?.channels, []);
  assert.deepEqual(parseInsightsAnswer({ summary: "s", channels: "x" })?.channels, []);
  const many = Array.from({ length: MAX_CHANNELS + 5 }, (_, i) => ({ channel: `C${i}`, behaviour: "b" }));
  assert.equal(parseInsightsAnswer({ summary: "s", channels: many })?.channels.length, MAX_CHANNELS);
  assert.equal(parseInsightsAnswer({ channels: [{ channel: "Paid Social", behaviour: "b" }] }), null);
});

test("parseInsightsAnswer rejects what is not usable", () => {
  assert.equal(parseInsightsAnswer(null), null);
  assert.equal(parseInsightsAnswer(undefined), null);
  assert.equal(parseInsightsAnswer("text"), null);
  assert.equal(parseInsightsAnswer(5), null);
  assert.equal(parseInsightsAnswer([]), null);
  assert.equal(parseInsightsAnswer({}), null);
  assert.equal(parseInsightsAnswer({ summary: "  ", segments: [{ description: "no name" }], blockers: [{ detail: "no title" }] }), null);
  assert.ok(parseInsightsAnswer({ summary: "มีแค่สรุป" }));
});

test("parseInsightsAnswer keeps valid fields", () => {
  const out = parseInsightsAnswer({
    summary: " สรุป ",
    trendNote: "แนวโน้ม",
    segments: [{ name: "กลุ่ม A", description: "d", signals: ["s1", "", 5], advice: "adv", chats: [1, 2], evidence: [{ chat: 1, quote: " q " }] }],
    blockers: [{ title: "t", detail: "d", tip: "tp", chats: [3], evidence: [] }],
    actions: [{ title: "a", why: "w", how: "h", area: "การตอบแชท" }],
  });
  assert.ok(out);
  assert.equal(out.summary, "สรุป");
  assert.equal(out.trendNote, "แนวโน้ม");
  assert.deepEqual(out.segments, [
    { name: "กลุ่ม A", description: "d", signals: ["s1"], advice: "adv", chats: [1, 2], evidence: [{ chat: 1, quote: "q" }] },
  ]);
  assert.deepEqual(out.findings.blockers, [{ title: "t", detail: "d", tip: "tp", chats: [3], evidence: [] }]);
  assert.deepEqual(out.findings.sells, []);
  assert.deepEqual(out.findings.easySells, []);
  assert.deepEqual(out.findings.easyPayers, []);
  assert.deepEqual(out.findings.ghosters, []);
  assert.deepEqual(out.actions, [{ title: "a", why: "w", how: "h", area: "การตอบแชท" }]);
});

test("parseInsightsAnswer keeps only chat numbers 1 to SAMPLE_MAX, once each, and reads #3 and \"4\"", () => {
  const out = parseInsightsAnswer({
    segments: [{ name: "A", chats: [0, -1, 1.5, 1, 1, SAMPLE_MAX + 1, SAMPLE_MAX, "#3", "4", "x", null, {}] }],
  });
  assert.ok(out);
  assert.deepEqual(out.segments[0].chats, [1, SAMPLE_MAX, 3, 4]);
});

test("parseInsightsAnswer caps the number of groups and takes a plain-string action as a title", () => {
  const segments = Array.from({ length: 8 }, (_, i) => ({ name: `Group ${i}` }));
  const out = parseInsightsAnswer({ segments, actions: ["ทำสิ่งนี้", "", 7, { title: "สองครับ" }] });
  assert.ok(out);
  assert.equal(out.segments.length, MAX_SEGMENTS);
  assert.deepEqual(out.actions, [
    { title: "ทำสิ่งนี้", why: "", how: "", area: "" },
    { title: "สองครับ", why: "", how: "", area: "" },
  ]);
});

test("parseInsightsAnswer masks personal data in text and bounds every length", () => {
  const masked = parseInsightsAnswer({ summary: "ลูกค้าโทร 0812345678 และเมล a@example.com" });
  assert.ok(masked);
  assert.ok(!masked.summary.includes("0812345678"));
  assert.ok(!masked.summary.includes("a@example.com"));
  assert.ok(masked.summary.includes("[เลข]"));
  assert.ok(masked.summary.includes("[อีเมล]"));

  const finding = (i: number) => ({
    title: "t".repeat(500) + i,
    detail: "d".repeat(2000),
    tip: "p".repeat(2000),
    chats: [1],
    evidence: Array.from({ length: 10 }, () => ({ chat: 1, quote: "q".repeat(1000) })),
  });
  const out = parseInsightsAnswer({
    summary: "x".repeat(5000),
    trendNote: "y".repeat(5000),
    segments: Array.from({ length: 8 }, (_, i) => ({
      name: `Seg ${i}${"n".repeat(200)}`,
      description: "d".repeat(2000),
      signals: Array.from({ length: 10 }, (_, j) => `signal ${j} ${"s".repeat(200)}`),
      advice: "a".repeat(2000),
      chats: [1],
      evidence: Array.from({ length: 10 }, () => ({ chat: 1, quote: "q".repeat(1000) })),
    })),
    blockers: Array.from({ length: 10 }, (_, i) => finding(i)),
    actions: Array.from({ length: 12 }, (_, i) => ({
      title: "t".repeat(500) + i,
      why: "w".repeat(2000),
      how: "h".repeat(2000),
      area: "z".repeat(100),
    })),
  });
  assert.ok(out);
  assert.equal(out.summary.length, 1500);
  assert.equal(out.trendNote.length, 800);
  assert.equal(out.segments.length, MAX_SEGMENTS);
  const seg = out.segments[0];
  assert.equal(seg.name.length, 80);
  assert.equal(seg.description.length, 600);
  assert.equal(seg.advice.length, 600);
  assert.equal(seg.signals.length, 6);
  assert.ok(seg.signals.every((s) => s.length === 80));
  assert.equal(seg.evidence.length, 6);
  assert.equal(seg.evidence[0].quote.length, 400);
  assert.equal(out.findings.blockers.length, 6);
  const f = out.findings.blockers[0];
  assert.equal(f.title.length, 200);
  assert.equal(f.detail.length, 800);
  assert.equal(f.tip.length, 600);
  assert.equal(out.actions.length, 8);
  const a = out.actions[0];
  assert.equal(a.title.length, 200);
  assert.equal(a.why.length, 500);
  assert.equal(a.how.length, 700);
  assert.equal(a.area.length, 40);
});

// ---- Evidence ---------------------------------------------------------------

function quoteChat(): { chat: Conversation; other: Conversation } {
  const longText = "ราคาดีมาก ".repeat(20) + "ขอส่วนลดพิเศษหน่อยครับ" + " ราคาดีมาก".repeat(5);
  const extra: ChatMessage[] = [
    { lineUserId: "Uone", at: at(10, 9), kind: "image", key: "img", text: "secret image caption" },
    { lineUserId: "Uone", at: at(10, 10), kind: "sticker", key: "stk", text: "secret sticker words" },
  ];
  const [chat, other] = (() => {
    const all = buildConversations(
      [
        msg("Uone", "สนใจคอร์สนี้ราคาเท่าไหร่ครับ", at(10, 5)),
        msg("Uone", "Hello There, I want the Blue one", at(10, 6)),
        msg("Uone", "โทร 0812345678 นะคะ ขอบคุณ", at(10, 7)),
        msg("Uone", "ok", at(10, 8)),
        msg("Uone", longText, at(10, 11)),
        ...extra,
        msg("Utwo", "ส่งของวันไหนคะ", at(11, 5)),
      ],
      new Map(),
      NOW,
    );
    return [all.find((c) => c.lineUserId === "Uone") as Conversation, all.find((c) => c.lineUserId === "Utwo") as Conversation];
  })();
  return { chat, other };
}

test("verifyQuote accepts words that are really in a message and returns the real text and time", () => {
  const { chat } = quoteChat();
  assert.deepEqual(verifyQuote(chat, "ราคาเท่าไหร่"), { quote: "สนใจคอร์สนี้ราคาเท่าไหร่ครับ", at: at(10, 5) });
  assert.equal(verifyQuote(chat, "ข้อความที่ไม่มีอยู่ในแชทนี้เลย"), null);
});

test("verifyQuote does not take a quote from another chat", () => {
  const { chat, other } = quoteChat();
  assert.equal(verifyQuote(chat, "ส่งของวันไหนคะ"), null);
  assert.deepEqual(verifyQuote(other, "ส่งของวันไหน"), { quote: "ส่งของวันไหนคะ", at: at(11, 5) });
});

test("verifyQuote ignores letter case for Latin text and strips quotation marks", () => {
  const { chat } = quoteChat();
  assert.deepEqual(verifyQuote(chat, "hello there"), { quote: "Hello There, I want the Blue one", at: at(10, 6) });
  assert.deepEqual(verifyQuote(chat, "HELLO THERE, I WANT"), { quote: "Hello There, I want the Blue one", at: at(10, 6) });
  assert.equal(verifyQuote(chat, '"ราคาเท่าไหร่"')?.at, at(10, 5));
  assert.equal(verifyQuote(chat, "“ราคาเท่าไหร่”")?.at, at(10, 5));
  assert.equal(verifyQuote(chat, "'hello there'")?.at, at(10, 6));
});

test("verifyQuote matches a quote joined from pieces through its longest matching piece", () => {
  const { chat } = quoteChat();
  // The longest piece is tried first.
  assert.equal(verifyQuote(chat, "hello there, i want … ไม่มีข้อความนี้")?.at, at(10, 6));
  assert.equal(verifyQuote(chat, "ok | hello there, i want the blue")?.at, at(10, 6));
  // When the longest piece is not in the chat, the next one is tried.
  assert.equal(verifyQuote(chat, "ราคาเท่าไหร่ … ข้อความที่ไม่มีอยู่จริงในแชท")?.at, at(10, 5));
  assert.equal(verifyQuote(chat, "ราคาเท่าไหร่...hello there")?.at, at(10, 5));
});

test("verifyQuote rejects a piece under 4 characters unless it is a whole message of 2 or more", () => {
  const { chat } = quoteChat();
  assert.equal(verifyQuote(chat, "the"), null); // inside "Hello There ..." but too short
  assert.equal(verifyQuote(chat, "ab"), null);
  assert.equal(verifyQuote(chat, "o"), null);
  assert.deepEqual(verifyQuote(chat, "ok"), { quote: "ok", at: at(10, 8) });
  assert.deepEqual(verifyQuote(chat, "OK"), { quote: "ok", at: at(10, 8) });
  assert.equal(verifyQuote(chat, ""), null);
});

test("verifyQuote never matches an image or a sticker message", () => {
  const { chat } = quoteChat();
  assert.equal(verifyQuote(chat, "secret image caption"), null);
  assert.equal(verifyQuote(chat, "secret sticker words"), null);
});

test("verifyQuote clips a long message around the quoted words", () => {
  const { chat } = quoteChat();
  const middle = verifyQuote(chat, "ขอส่วนลดพิเศษหน่อยครับ");
  assert.ok(middle);
  assert.equal(middle.quote, "…ขอส่วนลดพิเศษหน่อยครับ…");
  assert.equal(middle.at, at(10, 11));

  // Words at the very start get no leading mark, but the cut end is marked.
  const start = verifyQuote(chat, "ราคาดีมาก ราคาดีมาก");
  assert.ok(start);
  assert.ok(start.quote.startsWith("ราคาดีมาก ราคาดีมาก"));
  assert.ok(!start.quote.startsWith("…"));
  assert.ok(start.quote.endsWith("…"));
});

test("verifyQuote returns the real message with personal data masked", () => {
  const { chat } = quoteChat();
  const found = verifyQuote(chat, "นะคะ ขอบคุณ");
  assert.ok(found);
  assert.equal(found.quote, "โทร [เลข] นะคะ ขอบคุณ");
  // Quoting the raw number cannot bring it back either.
  const byNumber = verifyQuote(chat, "0812345678");
  assert.ok(byNumber);
  assert.ok(!byNumber.quote.includes("0812345678"));
});

// ---- The stored report ------------------------------------------------------

function reportFixture(): { all: Conversation[]; included: Conversation[]; answer: InsightsAnswer; report: ChatReport } {
  const messages = [
    msg("S1", "สนใจสินค้าเอ ราคาเท่าไหร่ครับ", at(10, 5)),
    msg("S1", "ขอรายละเอียดเพิ่ม", at(10, 8)),
    msg("S1", "โอนเงินแล้วนะครับ", at(12, 5)),
    msg("G1", "สนใจโปรโมชั่นไหมคะ", at(10, 6)),
    msg("S2", "สนใจสินค้าบี", at(10, 7)),
    msg("S2", "ส่งสลิปให้แล้ว", at(12, 6)),
    msg("S3", "สนใจสินค้าซี", at(10, 9)),
    msg("S4", "สนใจสินค้าดี", at(10, 10)),
    msg("G2", "สนใจแพ็กเกจ", at(11, 5)),
    msg("L1", "สนใจแต่แพงไป", at(13, 5)),
    msg("A1", "สนใจสินค้าเอ", at(14, 5)),
  ];
  const leads = new Map<string, LeadFacts>([
    ["S1", lead({ status: "PAID", channelGroup: "Paid Social" })],
    ["S2", lead({ status: "PAID", channelGroup: "Paid Social" })],
    ["S3", lead({ status: "PAID" })],
    ["S4", lead({ status: "PAID" })],
    ["L1", lead({ status: "LOST" })],
  ]);
  const all = buildConversations(messages, leads, NOW);
  const byId = (id: string): Conversation => {
    const found = all.find((c) => c.lineUserId === id);
    assert.ok(found, `no chat ${id}`);
    return found;
  };
  // 2 of the 4 sold chats and both ghosted chats are read, plus the active one; the lost one is not.
  const included = ["S1", "G1", "S2", "A1", "G2"].map(byId);
  const answer: InsightsAnswer = {
    summary: "สรุปภาพรวม",
    trendNote: "แนวโน้มคงที่",
    segments: [
      {
        name: "Seg1",
        description: "d1",
        signals: ["x"],
        advice: "a1",
        chats: [1, 2],
        evidence: [
          { chat: 1, quote: "ราคาเท่าไหร่" },
          { chat: 2, quote: "ข้อความที่ไม่มีอยู่จริง" }, // not in chat 2
          { chat: 99, quote: "สนใจ" }, // no such chat
        ],
      },
      { name: "Seg2", description: "d2", signals: [], advice: "a2", chats: [2, 3, SAMPLE_MAX], evidence: [] },
    ],
    findings: {
      blockers: [
        {
          title: "b1",
          detail: "dd",
          tip: "tt",
          chats: [1, 3, 99, 4],
          evidence: [1, 2, 3, 4, 5].map((chat) => ({ chat, quote: "สนใจ" })),
        },
      ],
      sells: [{ title: "s1", detail: "", tip: "", chats: [1, 3], evidence: [] }],
      easySells: [],
      easyPayers: [],
      ghosters: [],
    },
    actions: [{ title: "act", why: "w", how: "h", area: "โฆษณา" }],
    channels: [
      {
        channel: "ไม่ทราบช่องทาง",
        behaviour: "ทักสั้น ๆ แล้วเงียบ",
        signals: ["ถามโปรโมชั่น"],
        advice: "ตอบพร้อมราคา",
        evidence: [
          { chat: 2, quote: "สนใจโปรโมชั่นไหมคะ" },
          { chat: 1, quote: "ราคาเท่าไหร่" }, // a real quote, but chat 1 came from another channel
        ],
        sources: [],
      },
      // Only 2 chats of this channel were read: too few to describe it.
      { channel: "Paid Social", behaviour: "ถามราคาแล้วโอน", signals: [], advice: "", evidence: [{ chat: 1, quote: "ราคาเท่าไหร่" }], sources: [] },
    ],
    pages: [],
  };
  const report = buildReport(answer, included, all, {
    generatedAt: "2026-12-15T05:00:00.000Z",
    generatedBy: "staff@example.com",
    range: "30d",
    periodLabel: "30 วันล่าสุด",
    fromDay: dayOf("2026-12-10T12:00:00Z"),
    toDay: dayOf("2026-12-14T12:00:00Z"),
  });
  return { all, included, answer, report };
}

test("buildReport counts the strata and keeps the meta", () => {
  const { report } = reportFixture();
  assert.equal(report.v, 2);
  assert.equal(report.generatedAt, "2026-12-15T05:00:00.000Z");
  assert.equal(report.range, "30d");
  assert.equal(report.conversations, 8);
  assert.equal(report.analysed, 5);
  assert.deepEqual(report.strata, {
    SOLD: { total: 4, read: 2 },
    GHOSTED: { total: 2, read: 2 },
    LOST: { total: 1, read: 0 },
    ACTIVE: { total: 1, read: 1 },
  });
  assert.equal(report.summary, "สรุปภาพรวม");
  assert.equal(report.trendNote, "แนวโน้มคงที่");
  assert.deepEqual(report.actions, [{ title: "act", why: "w", how: "h", area: "โฆษณา" }]);
});

test("buildReport drops evidence that cannot be verified or points at no chat, and caps it", () => {
  const { report } = reportFixture();
  assert.deepEqual(report.segments[0].evidence, [
    { id: "S1", quote: "สนใจสินค้าเอ ราคาเท่าไหร่ครับ", at: at(10, 5), outcome: "SOLD" },
  ]);
  assert.deepEqual(report.segments[1].evidence, []);
  const evidence = report.findings.blockers[0].evidence;
  assert.equal(MAX_EVIDENCE, 3);
  assert.equal(evidence.length, MAX_EVIDENCE);
  assert.deepEqual(
    evidence.map((e) => e.id),
    ["S1", "G1", "S2"],
  );
});

test("buildReport keeps a chat named in two groups in the first and leaves the others without a group", () => {
  const { report } = reportFixture();
  // Chats in prompt order: S1, G1, S2, A1, G2. Group 1 names #1 and #2; group 2 names #2, #3 and #260.
  assert.deepEqual(
    report.chats.map((c) => [c.id, c.s]),
    [
      ["S1", 0],
      ["G1", 0],
      ["S2", 1],
      ["A1", -1],
      ["G2", -1],
    ],
  );
});

test("buildReport scales each named chat by the share of its outcome that was read", () => {
  const { report } = reportFixture();
  // Chat 99 is out of range. S1 and S2 stand for 2 sold chats each, A1 for 1.
  const blocker = report.findings.blockers[0];
  assert.equal(blocker.read, 3);
  assert.equal(blocker.est, 5);
  const sells = report.findings.sells[0];
  assert.equal(sells.read, 2);
  assert.equal(sells.est, 4);
});

test("buildReport stores sorted unique Bangkok days and only id, outcome, group and days for each chat", () => {
  const { report } = reportFixture();
  assert.deepEqual(report.chats[0].d, [dayOf("2026-12-10T12:00:00Z"), dayOf("2026-12-12T12:00:00Z")]);
  for (const chat of report.chats) {
    assert.deepEqual(chat.d, Array.from(new Set(chat.d)).sort((a, b) => a - b));
  }
  assert.deepEqual(Object.keys(report.chats[0]).sort(), ["d", "id", "o", "s"]);
  assert.equal(report.chats[0].o, "SOLD");
});

test("parseSavedReport reads back what buildReport made", () => {
  const { report } = reportFixture();
  assert.deepEqual(parseSavedReport(JSON.stringify(report)), report);
  // A row that still carries a run mark is a report as well.
  assert.deepEqual(parseSavedReport(JSON.stringify({ ...report, running: "2026-12-15T06:00:00.000Z" })), report);
});

test("buildReport keeps a described channel only when enough of its chats were read, with quotes of that channel only", () => {
  const { report } = reportFixture();
  assert.deepEqual(report.channels, [
    {
      key: UNKNOWN_CHANNEL,
      read: 3,
      behaviour: "ทักสั้น ๆ แล้วเงียบ",
      signals: ["ถามโปรโมชั่น"],
      advice: "ตอบพร้อมราคา",
      evidence: [{ id: "G1", quote: "สนใจโปรโมชั่นไหมคะ", at: at(10, 6), outcome: "GHOSTED" }],
      sources: [],
    },
  ]);
});

test("parseSavedReport reads a report saved before the channel part existed, and drops bad channel entries", () => {
  const { report } = reportFixture();
  const { channels: _channels, ...old } = report;
  void _channels;
  assert.deepEqual(parseSavedReport(JSON.stringify(old)), { ...report, channels: [] });
  assert.deepEqual(parseSavedReport(JSON.stringify({ ...report, channels: "x" }))?.channels, []);

  const stored = JSON.parse(JSON.stringify(report));
  stored.channels = [
    { key: "Paid Social", read: 4, behaviour: "b", signals: ["s", 5, ""], advice: 7, evidence: [{ id: "a/b", quote: "x", at: 1, outcome: "SOLD" }] },
    { key: "Paid Social", read: 1, behaviour: "again" },
    { key: 5, behaviour: "no key" },
    { key: "Paid Search", behaviour: "" },
    null,
    { key: "x".repeat(100), read: -2, behaviour: "long key" },
  ];
  const out = parseSavedReport(JSON.stringify(stored));
  assert.ok(out);
  assert.deepEqual(out.channels, [
    { key: "Paid Social", read: 4, behaviour: "b", signals: ["s"], advice: "", evidence: [], sources: [] },
    { key: "x".repeat(64), read: 0, behaviour: "long key", signals: [], advice: "", evidence: [], sources: [] },
  ]);
});

test("parseSavedReport reads the campaigns and keywords of a channel and drops bad entries", () => {
  const { report } = reportFixture();
  const stored = JSON.parse(JSON.stringify(report));
  stored.channels = [
    {
      key: "Paid Search",
      read: 5,
      behaviour: "b",
      sources: [
        { kind: "keyword", name: "k1", read: 3, behaviour: "kb" },
        { kind: "keyword", name: "k1", read: 9, behaviour: "again" },
        { kind: "campaign", name: "k1", read: 4, behaviour: "same name, other kind" },
        { kind: "adset", name: "a", read: 3, behaviour: "b" },
        { kind: "campaign", name: "", read: 3, behaviour: "b" },
        { kind: "campaign", name: "c", read: 3, behaviour: "" },
        { kind: "campaign", name: "n".repeat(200), read: -1, behaviour: "t".repeat(400) },
        null,
        "x",
      ],
    },
    { key: "Direct", read: 3, behaviour: "b", sources: "x" },
  ];
  const out = parseSavedReport(JSON.stringify(stored));
  assert.ok(out);
  assert.deepEqual(out.channels[0].sources, [
    { kind: "keyword", name: "k1", read: 3, behaviour: "kb" },
    { kind: "campaign", name: "k1", read: 4, behaviour: "same name, other kind" },
    { kind: "campaign", name: "n".repeat(120), read: 0, behaviour: "t".repeat(300) },
  ]);
  assert.deepEqual(out.channels[1].sources, []);
});

test("parseSavedReport returns null for anything that is not a report of this version", () => {
  const { report } = reportFixture();
  assert.equal(parseSavedReport(null), null);
  assert.equal(parseSavedReport(undefined), null);
  assert.equal(parseSavedReport(""), null);
  assert.equal(parseSavedReport("not json"), null);
  assert.equal(parseSavedReport("null"), null);
  assert.equal(parseSavedReport("[]"), null);
  assert.equal(parseSavedReport('{"v":1,"generatedAt":"2026-12-01T00:00:00.000Z","result":{"summary":"s"}}'), null);
  assert.equal(parseSavedReport('{"v":1,"running":"2026-12-15T06:00:00.000Z"}'), null);
  assert.equal(parseSavedReport(JSON.stringify({ ...report, generatedAt: "not a date" })), null);
  assert.equal(parseSavedReport(JSON.stringify({ ...report, generatedAt: 123 })), null);
  const { generatedAt: _generatedAt, ...withoutDate } = report;
  void _generatedAt;
  assert.equal(parseSavedReport(JSON.stringify(withoutDate)), null);
});

test("parseSavedReport drops evidence with a bad id or outcome and fixes a group index that does not exist", () => {
  const { report } = reportFixture();
  const stored = JSON.parse(JSON.stringify(report));
  stored.segments[0].evidence = [
    { id: "a/b", quote: "x", at: 1, outcome: "SOLD" },
    { id: "x".repeat(65), quote: "x", at: 1, outcome: "SOLD" },
    { id: "Uok1", quote: "x", at: 1, outcome: "WEIRD" },
    { id: "Uok2", quote: "", at: 1, outcome: "SOLD" },
    { id: "Uok3", quote: "keep me", at: 7, outcome: "LOST" },
  ];
  stored.chats[0].s = 7;
  stored.chats[1].s = -3;
  stored.chats.push({ id: "bad id", o: "SOLD", s: 0, d: [1] }, { id: "Uok4", o: "NOPE", s: 0, d: [1] });
  const out = parseSavedReport(JSON.stringify(stored));
  assert.ok(out);
  assert.deepEqual(out.segments[0].evidence, [{ id: "Uok3", quote: "keep me", at: 7, outcome: "LOST" }]);
  assert.equal(out.chats[0].s, -1);
  assert.equal(out.chats[1].s, -1);
  assert.equal(out.chats.length, report.chats.length);
});

test("isChatId accepts LINE-style ids and nothing else", () => {
  assert.equal(isChatId("Uabc123_-"), true);
  assert.equal(isChatId("a".repeat(64)), true);
  assert.equal(isChatId(""), false);
  assert.equal(isChatId("a".repeat(65)), false);
  assert.equal(isChatId("has space"), false);
  assert.equal(isChatId("a/b"), false);
  assert.equal(isChatId("../x"), false);
  assert.equal(isChatId(123), false);
  assert.equal(isChatId(null), false);
  assert.equal(isChatId(undefined), false);
  assert.equal(isChatId({}), false);
});

// ---- Estimates from the report ----------------------------------------------

test("segmentStats scales the chats read by their outcome and adds an other row only when needed", () => {
  const { report } = reportFixture();
  // Weights: sold 2 (2 of 4 read), ghosted 1, active 1.
  const rows = segmentStats(report);
  assert.deepEqual(
    rows.map((r) => [r.index, r.name, r.read, r.est]),
    [
      [0, "Seg1", 2, 3],
      [1, "Seg2", 1, 2],
      [-1, OTHER_SEGMENT_NAME, 2, 2],
    ],
  );
  approx(rows.reduce((sum, r) => sum + r.share, 0), 100);
  approx(rows[0].share, (3 / 7) * 100);
  approx(rows[1].share, (2 / 7) * 100);
  approx(rows[0].soldRate, (2 / 3) * 100);
  approx(rows[0].ghostRate, (1 / 3) * 100);
  approx(rows[1].soldRate, 100);
  approx(rows[1].ghostRate, 0);
  approx(rows[2].soldRate, 0);
  approx(rows[2].ghostRate, 50);

  // Every chat in a group: no other row.
  const grouped: ChatReport = { ...report, chats: report.chats.map((c) => ({ ...c, s: c.s === -1 ? 0 : c.s })) };
  assert.deepEqual(
    segmentStats(grouped).map((r) => r.index),
    [0, 1],
  );
});

test("segmentStats gives null rates and zero share for a group nobody was put in", () => {
  const { report } = reportFixture();
  const withEmpty: ChatReport = {
    ...report,
    segments: [...report.segments, { name: "Seg3", description: "", signals: [], advice: "", evidence: [] }],
  };
  const row = segmentStats(withEmpty).find((r) => r.name === "Seg3");
  assert.ok(row);
  assert.equal(row.read, 0);
  assert.equal(row.est, 0);
  assert.equal(row.share, 0);
  assert.equal(row.soldRate, null);
  assert.equal(row.ghostRate, null);
});

test("segmentTrend is null without groups", () => {
  const { report } = reportFixture();
  assert.equal(segmentTrend({ ...report, segments: [] }, "day"), null);
  assert.equal(segmentTrend({ ...report, chats: [] }, "day"), null);
});

test("segmentTrend leaves a bucket with too few chats read empty and gives shares that sum to 100", () => {
  const { report } = reportFixture();
  assert.equal(MIN_READ_PER_BUCKET, 3);
  const trend = segmentTrend(report, "day");
  assert.ok(trend);
  assert.deepEqual(trend.names, ["Seg1", "Seg2", OTHER_SEGMENT_NAME]);
  assert.equal(trend.rows.length, 5); // 10 to 14 December
  // 10 December: S1 (weight 2, Seg1), G1 (1, Seg1) and S2 (2, Seg2): three chats read.
  const d10 = trend.rows[0];
  assert.equal(d10.read, 3);
  assert.equal(d10.values.length, 3);
  approx(d10.values[0], 60);
  approx(d10.values[1], 40);
  approx(d10.values[2], 0);
  approx((d10.values as number[]).reduce((a, b) => a + b, 0), 100);
  // The other days hold fewer than 3 chats read.
  for (const row of trend.rows.slice(1)) {
    assert.ok(row.read < MIN_READ_PER_BUCKET);
    assert.ok(row.values.every((v) => v === null));
    assert.equal(row.values.length, 3);
  }
});

test("segmentTrend over weeks counts a chat once per week and names the other group only when needed", () => {
  const { report } = reportFixture();
  const weeks = segmentTrend(report, "week");
  assert.ok(weeks);
  assert.equal(weeks.rows.length, 2);
  // Week of 7 December: S1 (2, Seg1), G1 (1, Seg1), S2 (2, Seg2), G2 (1, other).
  assert.equal(weeks.rows[0].read, 4);
  approx(weeks.rows[0].values[0], 50);
  approx(weeks.rows[0].values[1], (2 / 6) * 100);
  approx(weeks.rows[0].values[2], (1 / 6) * 100);
  assert.ok(weeks.rows[1].values.every((v) => v === null));

  const grouped: ChatReport = { ...report, chats: report.chats.map((c) => ({ ...c, s: c.s === -1 ? 0 : c.s })) };
  const noOther = segmentTrend(grouped, "day");
  assert.ok(noOther);
  assert.deepEqual(noOther.names, ["Seg1", "Seg2"]);
  assert.equal(noOther.rows[0].values.length, 2);
  approx((noOther.rows[0].values as number[]).reduce((a, b) => a + b, 0), 100);
});

test("coverageLabel says all chats were read, or how many of how many", () => {
  assert.equal(coverageLabel({ analysed: 120, conversations: 120 }), "AI อ่านครบทั้ง 120 แชท");
  assert.equal(coverageLabel({ analysed: 130, conversations: 120 }), "AI อ่านครบทั้ง 120 แชท");
  assert.equal(coverageLabel({ analysed: 260, conversations: 1204 }), "ประมาณจากแชทที่ AI อ่าน 260 จาก 1,204 แชท");
});

// ---- Website pages ----------------------------------------------------------

/** Nine chats: product A (4), home (3), product B (1, too few), one with no known page. */
function pageFixture(): { all: Conversation[]; included: Conversation[] } {
  const product = sourcePageOf("https://www.example.com/product-a", null);
  const home = sourcePageOf(null, "https://example.com/?utm_source=x");
  const other = sourcePageOf("https://example.com/product-b", null);
  const chats: Array<[string, string, Partial<LeadFacts> | null]> = [
    ["A1", "สินค้าเอมีกี่ขนาดคะ", { page: product, status: "PAID", value: 1000 }],
    ["A2", "สินค้าเอส่งกี่วัน", { page: product }],
    ["A3", "ขอราคาสินค้าเอ", { page: product }],
    ["A4", "สินค้าเอมีสีดำไหม", { page: product }],
    ["H1", "ร้านอยู่ที่ไหนคะ", { page: home }],
    ["H2", "เปิดกี่โมงครับ", { page: home }],
    ["H3", "มีหน้าร้านไหม", { page: home }],
    ["B1", "สนใจสินค้าบี", { page: other }],
    ["U1", "สวัสดีค่ะ", null],
  ];
  const messages = chats.map(([id, text], i) => msg(id, text, at(10, 1 + i)));
  const leads = new Map(chats.flatMap(([id, , facts]) => (facts ? [[id, lead(facts)] as const] : [])));
  const all = buildConversations(messages, leads, NOW);
  const included = ["A1", "A2", "A3", "H1", "H2", "H3", "B1", "U1"].map((id) => {
    const found = all.find((c) => c.lineUserId === id);
    assert.ok(found, `no chat ${id}`);
    return found;
  });
  return { all, included };
}

test("pagesToDescribe names the website pages with enough chats read, never the unknown one", () => {
  const { all, included } = pageFixture();
  assert.equal(MIN_READ_PER_PAGE, 3);
  assert.deepEqual(pagesToDescribe(included, pageStats(all)).map((p) => p.key), ["example.com/product-a", "example.com/"]);
  assert.deepEqual(
    pagesToDescribe(included.filter((c) => c.lineUserId !== "H3"), pageStats(all)).map((p) => p.key),
    ["example.com/product-a"],
  );
  // Three chats of no known page are not a page.
  const unknown = buildConversations(["X1", "X2", "X3"].map((id) => msg(id, "สวัสดี", at(10))), new Map(), NOW);
  assert.deepEqual(pagesToDescribe(unknown, pageStats(unknown)), []);
});

test("pagesToDescribe asks about a limited number of pages", () => {
  const ids = Array.from({ length: (MAX_PAGES_ASKED + 2) * 3 }, (_, i) => i);
  const all = buildConversations(
    ids.map((i) => msg(`U${i}`, "สนใจ", at(10) + i)),
    new Map(ids.map((i) => [`U${i}`, lead({ page: sourcePageOf(`https://example.com/p${Math.floor(i / 3)}`, null) })])),
    NOW,
  );
  assert.equal(pagesToDescribe(all, pageStats(all)).length, MAX_PAGES_ASKED);
});

test("buildReportPrompt asks about the website pages with their figures and example chats", () => {
  const { all, included } = pageFixture();
  const context = { ...PROMPT_CONTEXT, stats: computeStats(all) };
  const { prompt, included: read, pages } = buildReportPrompt(included, { ...context, pages: pageStats(all) });
  assert.deepEqual(read, included);
  assert.deepEqual(pages.map((p) => p.key), ["example.com/product-a", "example.com/"]);
  assert.ok(prompt.includes("- [P1] /product-a: 4 แชท (44%) · ปิดการขาย 25%"));
  assert.ok(prompt.includes("แชทตัวอย่าง #1 #2 #3\n- [P2] "));
  assert.ok(prompt.includes("แชทตัวอย่าง #4 #5 #6\n"));
  assert.ok(!prompt.includes("/product-b"));
  assert.ok(prompt.includes("\n5. อธิบายลูกค้าที่มาจากแต่ละหน้าเว็บ")); // no channel task before it
  assert.ok(prompt.includes('"pages": [{"ref": "P1"'));

  // With the channel task the page task is number 6.
  const leads = all.map((c) => ({ ...c, lead: c.lead ? { ...c.lead, channelGroup: "Paid Social" } : null }));
  const both = buildReportPrompt(leads, { ...context, channels: channelStats(leads), pages: pageStats(leads) }).prompt;
  assert.ok(both.includes("\n5. ") && both.includes("\n6. อธิบายลูกค้าที่มาจากแต่ละหน้าเว็บ"));
});

test("buildReportPrompt says nothing about website pages when there is none to describe", () => {
  const { all, included } = pageFixture();
  const context = { ...PROMPT_CONTEXT, stats: computeStats(all) };
  const plain = buildReportPrompt(included, context);
  assert.deepEqual(plain.pages, []);
  assert.ok(!plain.prompt.includes('"pages"') && !plain.prompt.includes("หน้าเว็บ"));
  const few = included.slice(0, 2);
  assert.equal(buildReportPrompt(few, { ...context, pages: pageStats(all) }).prompt, buildReportPrompt(few, context).prompt);
});

test("parseInsightsAnswer reads the pages by reference and drops unusable ones", () => {
  const segment = { name: "s", description: "d", signals: [], advice: "a", chats: [1], evidence: [] };
  const read = (pages: unknown) => {
    const out = parseInsightsAnswer({ summary: "x", segments: [segment], pages });
    assert.ok(out);
    return out.pages;
  };
  assert.deepEqual(read(undefined), []);
  assert.deepEqual(read("x"), []);
  assert.deepEqual(
    read([
      { ref: "P1", page: "/a", behaviour: "b1", signals: ["s", 5], advice: "tip", evidence: [{ chat: 1, quote: "q" }] },
      { ref: "[p2]", behaviour: "b2" },
      { ref: 3, behaviour: "b3" },
      { ref: "S4", behaviour: "a campaign reference, no page name" },
      { ref: "S4", page: "/d", behaviour: "b4" },
      { ref: "P5", behaviour: "" },
      null,
    ]).map((p) => [p.ref, p.page, p.behaviour]),
    [[1, "/a", "b1"], [2, "", "b2"], [3, "", "b3"], [undefined, "/d", "b4"]],
  );
  assert.equal(read(Array.from({ length: MAX_PAGES + 5 }, (_, i) => ({ ref: i + 1, behaviour: "b" }))).length, MAX_PAGES);
});

test("buildReport keeps the asked pages, with quotes of their own chats only", () => {
  const { all, included } = pageFixture();
  const { answer } = reportFixture();
  const asked = pagesToDescribe(included, pageStats(all));
  const page = (over: Partial<InsightsAnswer["pages"][number]>) => ({ page: "", behaviour: "b", signals: [], advice: "", evidence: [], ...over });
  const build = (pages: InsightsAnswer["pages"], askedPages = asked) =>
    buildReport(
      { ...answer, pages },
      included,
      all,
      {
        generatedAt: NOW.toISOString(),
        generatedBy: "staff@example.com",
        range: "30d",
        periodLabel: "p",
        fromDay: dayOf("2026-12-01T00:00:00Z"),
        toDay: dayOf("2026-12-15T00:00:00Z"),
      },
      [],
      askedPages,
    ).pages;

  const out = build([
    page({ ref: 1, behaviour: "ถามรายละเอียดสินค้า", signals: ["ขนาด"], advice: "ใส่ตารางขนาด", evidence: [
      { chat: 1, quote: "สินค้าเอมีกี่ขนาดคะ" },
      { chat: 4, quote: "ร้านอยู่ที่ไหนคะ" }, // a chat of the home page
      { chat: 2, quote: "ไม่เคยพิมพ์แบบนี้" },
    ] }),
    page({ ref: 1, behaviour: "again" }),
    page({ ref: 9, behaviour: "no such reference" }),
    page({ page: "/product-b", behaviour: "not asked about" }),
  ]);
  assert.deepEqual(out.map((p) => [p.key, p.read, p.behaviour, p.signals, p.advice]), [
    ["example.com/product-a", 3, "ถามรายละเอียดสินค้า", ["ขนาด"], "ใส่ตารางขนาด"],
  ]);
  assert.deepEqual(out[0].evidence.map((e) => [e.id, e.quote]), [["A1", "สินค้าเอมีกี่ขนาดคะ"]]);
  // Without a reference the path is enough, unless two asked pages read the same.
  assert.deepEqual(build([page({ page: "/product-a" })]).map((p) => p.key), ["example.com/product-a"]);
  const twin = { ...asked[1], page: { ...asked[1].page, label: "/product-a" } };
  assert.deepEqual(build([page({ page: "/product-a" })], [asked[0], twin]), []);
  assert.deepEqual(build([page({ ref: 1 })], []), []);
});

test("parseSavedReport reads the pages back, none from an older report, and drops bad entries", () => {
  const { report } = reportFixture();
  const { pages: _pages, ...old } = report;
  void _pages;
  assert.deepEqual(parseSavedReport(JSON.stringify(old))?.pages, []);
  assert.deepEqual(parseSavedReport(JSON.stringify({ ...report, pages: "x" }))?.pages, []);

  const good = {
    key: "example.com/product-a",
    read: 3,
    behaviour: "b",
    signals: ["s"],
    advice: "a",
    evidence: [{ id: "A1", quote: "q", at: at(10), outcome: "SOLD" as const }],
  };
  assert.deepEqual(parseSavedReport(JSON.stringify({ ...report, pages: [good] })), { ...report, pages: [good] });
  const out = parseSavedReport(
    JSON.stringify({
      ...report,
      pages: [good, { ...good, behaviour: "again" }, { key: 5, behaviour: "x" }, { key: "", behaviour: "x" }, { key: "k", behaviour: "" }, null, { key: "k2", behaviour: "b2", read: -1, signals: "x", advice: 7, evidence: [{ id: "a/b", quote: "x", at: 1, outcome: "SOLD" }] }],
    }),
  );
  assert.deepEqual(out?.pages, [good, { key: "k2", read: 0, behaviour: "b2", signals: [], advice: "", evidence: [] }]);
  const many = Array.from({ length: MAX_PAGES + 5 }, (_, i) => ({ ...good, key: `k${i}` }));
  assert.equal(parseSavedReport(JSON.stringify({ ...report, pages: many }))?.pages.length, MAX_PAGES);
});
