/** A report with every source and every block filled in. Only the tests use it. Customer data has no Thai letter in English; what the app itself writes in Thai is left in for the translation to catch. */
import type { LanguageId } from "./language";
import type { MarsReport, SourceResult } from "./types";

const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
const before = Array.from({ length: 30 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
const wave = (i: number, base: number, by: number) => Math.round(base + by * Math.sin(i / 3) + (by / 3) * Math.cos(i * 1.7) + i * (by / 40));

export function fixtureReport(language: LanguageId | undefined, text = true): MarsReport {
  const th = !language || language === "th";
  const t = (thai: string, english: string) => (th ? thai : english);
  const period = { from: "2026-11-01", to: "2026-11-30", label: "พฤศจิกายน 2026", compareFrom: "2026-10-01", compareTo: "2026-10-31", compareLabel: "ตุลาคม 2026" };
  const src = (source: string, name: string, data: unknown, facts: object, tables: SourceResult["tables"], notes: string[] = []) => ({ source, target: { id: source, name }, period, empty: false, data, facts, tables, notes }) as unknown as SourceResult;

  const words = th
    ? ["เช่าคอนโดใกล้รถไฟฟ้า", "คอนโดให้เช่าราคาถูก", "วิธีเลือกคอนโดสำหรับคนทำงาน", "ค่าส่วนกลางคอนโดคืออะไร", "ซื้อหรือเช่าคอนโดดีกว่ากัน", "คอนโดเลี้ยงสัตว์ได้", "รีวิวคอนโดสุขุมวิท", "สัญญาเช่าคอนโดต้องดูอะไรบ้าง"]
    : ["condo for rent near the train", "cheap condo for rent", "how to choose a condo", "what is a common fee", "rent or buy a condo", "pet friendly condo", "sukhumvit condo review", "condo rental contract checklist"];
  const queries = Array.from({ length: 20 }, (_, i) => ({ query: words[i % 8] + (i > 7 ? ` ${i}` : ""), clicks: 940 - i * 41, prevClicks: 820 - i * 33, changeClicks: 120 - i * 8, impressions: 21000 - i * 830, ctr: 0.045 - i * 0.0012, position: 3.2 + i * 0.7, bucketAvgCtr: 0.082, bestPage: null }));
  const pages = queries.map((q, i) => ({ ...q, page: `https://www.example.com/blog/${encodeURIComponent(q.query.replace(/ /g, "-"))}${i}/` }));
  const day = (d: string, i: number, by: number) => ({ date: d, clicks: wave(i, 420 * by, 90), impressions: wave(i, 9800 * by, 1500), ctr: 0.043, position: 8.1 });
  const bucket = (n: number[]) => ["1-3", "4-10", "11-20", "21-50", "51+"].map((b, i) => ({ bucket: b, count: n[i], clicks: 0, impressions: 0 }));
  const gsc = src("gsc", "www.example.com", {
    siteUrl: "sc-domain:example.com", overview: { deltaPct: { clicks: 24.6, impressions: 18.2, ctr: 5.3, position: -8.9 } }, daily: days.map((d, i) => day(d, i, 1)), dailyPrev: before.map((d, i) => day(d, i, 0.8)), queries, pages,
    positionBuckets: { current: bucket([84, 212, 301, 440, 190]), previous: bucket([61, 188, 320, 471, 230]) }, strikingDistance: queries, lowCtr: queries.slice(0, 12),
    cannibalization: queries.slice(0, 5).map((q, i) => ({ query: q.query, totalClicks: 100, totalImpressions: 1000, pages: pages.slice(i, i + 3).map((p, k) => ({ page: p.page, share: [0.6, 0.3, 0.1][k], clicks: 60, impressions: 600, ctr: 0.1, position: 5 + k })) })),
    devices: ["MOBILE", "DESKTOP", "TABLET"].map((label, i) => ({ label, clicks: [9120, 3010, 224][i] })), countries: [["tha", "ไทย"], ["sgp", "สิงคโปร์"], ["usa", "สหรัฐอเมริกา"], ["aut", "AUT"]].map(([label, name], i) => ({ label, name, clicks: [11800, 260, 190, 60][i] })), searchAppearance: [], uploadedArticles: [],
  }, { totals: { clicks: 12354, impressions: 294120, ctrPct: 4.2, avgPositionLowerIsBetter: 8.1 }, previousTotals: { ctrPct: 3.99, avgPositionLowerIsBetter: 8.9 }, changePct: { clicks: 24.6, impressions: 18.2 } }, [
    { key: "gsc-queries", title: "Search Console: คำค้นหา", columns: ["คำค้นหา", "คลิก", "คลิกช่วงก่อน", "การแสดงผล", "CTR (%)", "อันดับ"], rows: queries.map((q) => [q.query, q.clicks, q.prevClicks, q.impressions, +(q.ctr * 100).toFixed(2), +q.position.toFixed(1)]) },
    { key: "gsc-pages", title: "Search Console: หน้าเว็บ", columns: ["หน้าเว็บ", "คลิก", "คลิกช่วงก่อน", "การแสดงผล", "CTR (%)", "อันดับ"], rows: pages.map((q) => [q.page, q.clicks, q.prevClicks, q.impressions, +(q.ctr * 100).toFixed(2), +q.position.toFixed(1)]) },
    { key: "gsc-striking", title: "Search Console: คำใกล้หน้าแรก", columns: ["คำค้นหา", "อันดับ", "การแสดงผล", "คลิก", "CTR (%)"], rows: queries.map((q) => [q.query, +q.position.toFixed(1), q.impressions, q.clicks, 4.1]) },
    { key: "gsc-articles", title: "Search Console: บทความที่อัปโหลด", columns: ["บทความ", "URL", "คลิก", "คลิกช่วงก่อน", "การแสดงผล"], rows: queries.slice(0, 9).map((q, i) => [q.query, pages[i].page, q.clicks, q.prevClicks, q.impressions]) },
  ]);

  const kinds = (a: number, b: number, c: number, d: number) => ({ both: a, mention_only: b, citation_only: c, none: d });
  const brands = ["Example Living", "Rival Homes", "City Nest", "Urban Key", "Sky Place"];
  const entity = (name: string, i: number) => ({ entityType: i ? "competitor" : "brand", key: `k${i}`, name, mentions: 90 - i * 14, mentionRate: 0.42 - i * 0.07 + (i === 1 ? 0.16 : 0), visible: 0, visibilityRate: null, recommended: 10, cited: 5, occurrences: 100, avgPosition: 2.1 });
  const factor = (label: string, i: number) => ({ code: "x", label, answers: 40 - i * 5, positive: 26 - i * 4, neutral: 10, negative: 4 + i });
  const factors = ["ราคา / ความคุ้มค่า", "คุณภาพ", "การบริการ", "ความน่าเชื่อถือ", "ทำเล / สาขา", "อื่น ๆ"].map(factor);
  const month = (m: string, by: number) => ({ month: m, scans: 4, asked: 180, mentionRate: 0.42 * by, citationRate: 0.18 * by, appearRate: 0.47 * by, avgPosition: 2.4 });
  const radar = src("brand-radar", "Example Living", { brand: {}, feed: {
    totals: { asked: 240, mentioned: 101, mentionRate: 0.42, recommended: 30, ownedCited: 43, citationRate: 0.18, appeared: 113, appearRate: 0.47, kinds: kinds(31, 70, 12, 127), occurrences: 200, avgPosition: 2.4 },
    entities: brands.map(entity), byProvider: ["ChatGPT", "Gemini", "Perplexity", "Google AI Overview"].map((label, i) => ({ provider: label, label, asked: 60, mentioned: 30, mentionRate: 0.5, ownedCited: 9, kinds: kinds(10 - i, 20 - i * 3, 3, 27 + i * 4) })),
    trend: { series: brands.map((name, i) => ({ key: `k${i}`, name, entityType: i ? "competitor" : "brand" })), points: days.filter((_, i) => i % 3 === 0).map((date, i) => ({ date, asked: 24, values: brands.map((_, k) => 0.36 - k * 0.05 + 0.05 * Math.sin(i + k)) })) },
    sources: ["example.com", "rivalhomes.com", "wikipedia.org", "youtube.com", "citynest.co", "medium.com"].map((domain, i) => ({ domain, ownerType: i === 0 ? "own" : i === 1 || i === 4 ? "competitor" : "external", competitorName: null, answers: 43 - i * 6, rate: 0.2 })),
    scans: ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"].map((d, i) => ({ runId: d, date: `${d}T03:00:00Z`, label: d, asked: 48, mentioned: 20, mentionRate: 0.33 + i * 0.03, ownedCited: 8, citationRate: 0.12 + i * 0.02, appeared: 22, appearRate: 0.38 + i * 0.03, avgPosition: 2.4 })),
    scorecard: { grades: [{ metric: "mention", value: 0.42, bestCompetitor: { name: "Rival Homes", value: 0.51 }, grade: "fair", rank: 2, outOf: 5 }, { metric: "citation", value: 0.18, bestCompetitor: { name: "Rival Homes", value: 0.12 }, grade: "good", rank: 1, outOf: 5 }, { metric: "position", value: 2.4, bestCompetitor: { name: "City Nest", value: 1.9 }, grade: "poor", rank: 4, outOf: 5 }], months: { current: month("2026-11", 1), previous: month("2026-10", 0.85), first: month("2026-08", 0.6) } },
    insight: { available: true, analyzed: 101, factors: [], overallTones: { positive: 61, neutral: 30, negative: 4, mixed: 6 }, answersWithQueries: 90, searches: 210,
      entities: brands.map((name, i) => ({ entityType: i ? "competitor" : "brand", key: `k${i}`, name, answers: 90 - i * 14, tones: { positive: 50 - i * 9, neutral: 26, negative: 6 + i * 2, mixed: 8 }, positioning: null, factors, summaries: [], descriptors: [] })),
      queryGroups: ["Price", "Location", "Review", "Contract"].map((group, i) => ({ group, searches: 80 - i * 17, answers: 30, providers: [], prompts: [], queries: words.slice(i * 2, i * 2 + 2).map((query, k) => ({ query, searches: 24 - i * 3 - k })) })) },
    items: words.map((promptText, i) => ({ promptId: `${i}`, promptText, topic: null, provider: "chatgpt", providerLabel: "ChatGPT", asked: 8, mentioned: 5 - (i % 4), mentionRate: 0.5, recommended: 1, ownedCited: 2, competitors: [], lastCollectedAt: null })),
  } }, { totals: { mentionRatePct: 42.1, citationRatePct: 17.9, visibilityPct: 47.1 }, changeInPercentagePoints: { mentionRate: 6.3, citationRate: 2.1, visibility: -1.2 } }, []);

  const statuses = [["pushed", 24], ["approved", 6], ["review", 5], ["writing", 2], ["failed", 1]] as const;
  const articles = src("articles", "Example Living", { articles: [], total: 38, previousTotal: 30, pushed: 24, previousPushed: 19, byStatus: statuses.map(([status, count]) => ({ status, count })), bySource: [{ source: "seo-sme", count: 14, pushed: 9 }, { source: "upload-article", count: 20, pushed: 13 }, { source: "pbn", count: 4, pushed: 2 }], byDay: days.map((d, i) => ({ day: d, count: (i * 7) % 4 })), undated: 0 },
    { totals: { articles: 38, pushedToWebsite: 24 }, changePct: { articles: 26.7, pushedToWebsite: 26.3 } }, [{ key: "articles-list", title: "บทความในช่วงนี้", columns: ["วันเผยแพร่", "ชื่อบทความ", "Keyword", "ระบบ", "สถานะ"], rows: words.concat(words).map((w, i) => [days[i], w, words[(i + 1) % 8], "Upload Article", "Pushed"]) }]);

  const months = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
  const links = src("backlinks", "Example Living", { from: "2026-07", to: "2026-11", totals: {}, byMonth: months.map((m, i) => ({ period: m, requests: 8 + i, published: 6 + i, live: 6, spend: 18000 + i * 4200 })), byVendor: [], byStatus: [{ status: "VERIFIED", count: 31 }, { status: "REQUESTED", count: 4 }] },
    { totals: { published: 31, spend: 132000 }, changePct: { published: 24, spend: 11.5 } }, [{ key: "backlinks-sites", title: "Backlink แยกตามเว็บ", columns: ["เว็บ", "คำขอ", "เผยแพร่", "ลิงก์ปกติ", "ค่าใช้จ่ายจริง (บาท)", "ลิงก์ยังอยู่ (%)"], rows: ["news.example.org", "home.example.net", "city.example.co"].map((d, i) => [d, 9 - i, 8 - i, 8 - i, 32000 - i * 5000, 100]) }]);

  const monitor = src("website-monitor", "www.example.com", { monitor: { name: "Example", url: "https://www.example.com", status: "up", slowThresholdMs: 3000 }, measuredFrom: days[0], measuredTo: days[29], current: {}, previous: null, daily: days.map((d, i) => ({ day: d, uptime: i === 12 ? 97.8 : 100, downSec: 0, checks: 288, avgMs: wave(i, 640, 120), minMs: 300, maxMs: 2000 })), incidents: [{}, {}], incidentsTruncated: false },
    { uptimePct: 99.93, avgMs: 648, change: { uptimePctPoints: -0.05, avgMsPct: 8.2 } }, [{ key: "website-monitor-incidents", title: "เหตุการณ์เว็บล่ม", columns: ["เริ่ม (เวลาไทย)", "สิ้นสุด (เวลาไทย)", "สถานะ", "สาเหตุ", "รายละเอียด", "HTTP", "ระยะเวลา"], rows: [["2026-11-13 02:10", "2026-11-13 02:41", "แก้ไขแล้ว", "หมดเวลา", null, null, "31 นาที"], ["2026-11-21 14:00", "2026-11-21 14:06", "แก้ไขแล้ว", "HTTP 5xx", "Service Unavailable", 503, "1.2 ชม."]] }]);

  const grid = (k: number) => ({ size: 7, cells: Array.from({ length: 49 }, (_, i) => ({ row: Math.floor(i / 7), col: i % 7, rank: (i * 3 + k * 5) % 11 === 0 ? null : 1 + Math.round(Math.hypot(Math.floor(i / 7) - 3, (i % 7) - 3) * (2 + k)), status: i === 6 ? "ERROR" : "DONE" })) });
  const sum = { points: 49, found: 45, avgRank: 5.8, bestRank: 1, top3: 18, top10: 36, top20: 45 };
  const maps = src("local-seo", "Example Living, Sukhumvit", { location: { name: "Example Living", rating: 4.6, votesCount: 218 }, scan: { createdAt: "2026-11-28T00:00:00Z", gridSize: 7, radiusKm: 3 }, compare: null, scansInPeriod: 4, overall: sum, prevOverallAvgRank: 6.9, overallAvgRankChange: -1.1,
    keywords: words.slice(0, 5).map((keyword, k) => ({ keyword, keywordId: `${k}`, summary: { ...sum, avgRank: 4.1 + k * 1.3 }, prevAvgRank: null, avgRankChange: null, grid: grid(k) })), competitors: brands.map((title, i) => ({ title, isUs: i === 0, avgRank: 5.8 + i, bestRank: 1, appearances: 40, share: 0.92 - i * 0.1, top3: 18 - i * 3, rating: 4.6 - i * 0.1, votesCount: 218 + i * 60, totalPhotos: 40, category: null, domain: null })) },
    { overall: { avgRank_lowerIsBetter: 5.8, avgRankChange_negativeIsImprovement: -1.1 }, rating: 4.6 }, []);

  const line = src("line-tracking", "Example Living", { projectName: "Example", clientName: "Example Living", currency: "THB", mode: "SALE", current: { leads: 412, purchases: 58, revenue: 1284500 }, compared: { leads: 366, purchases: 61, revenue: 1190000 }, daily: { points: days.map((d, i) => ({ day: d, leads: wave(i, 14, 5), purchases: 2, revenue: wave(i, 42000, 16000) })), capped: false, partialEnd: false, spanDays: 30 }, channels: [{ channelGroup: "Google Ads", leads: 188, purchases: 30, revenue: 700000 }, { channelGroup: "Facebook", leads: 140, purchases: 18, revenue: 400000 }, { channelGroup: "Organic Search", leads: 84, purchases: 10, revenue: 184500 }], statuses: [{ status: "NEW", label: "Lead ใหม่", count: 220 }, { status: "PURCHASED", label: "ปิดการขาย", count: 58 }] },
    { totals: { leads: 412, purchases: 58, revenue: 1284500 }, changePct: { leads: 12.6, purchases: -4.9, revenue: 7.9 }, currency: "THB" }, [{ key: "line-tracking-channels", title: "ผลแยกตามช่องทาง", columns: ["ช่องทาง", "Leads", "ปิดการขาย", "ยอดขาย"], rows: [["Google Ads", 188, 30, 700000], ["Facebook", 140, 18, 400000], ["Organic Search", 84, 10, 184500]] }]);

  const results = [gsc, radar, articles, links, monitor, maps, line];
  const say = { headline: t("คลิกจาก Google เพิ่ม 24.6% เพราะคำค้นหาในกลุ่มเช่าคอนโดขึ้นหน้าแรกมากขึ้น", "Clicks from Google rose 24.6% because more rental queries reached the first page"), points: [t("คำค้นหาอันดับ 1 ถึง 3 เพิ่มจาก 61 เป็น 84 คำ ส่งผลให้คลิกเฉลี่ยต่อวันสูงขึ้นตั้งแต่สัปดาห์ที่สอง", "Queries in positions 1 to 3 went from 61 to 84, and daily clicks have been higher since the second week."), t("หน้าบทความ 3 หน้าทำคลิกรวมกันเกือบครึ่งของทั้งเว็บ ควรรักษาอันดับไว้ก่อนขยายหัวข้อใหม่", "Three articles bring almost half of all clicks, so protect their positions before adding topics."), t("คลิกจากมือถือคิดเป็น 74% ของทั้งหมด", "Mobile brings 74% of all clicks.")] };
  const ids: Record<string, string[]> = { gsc: ["kpi-trend", "buckets", "queries", "pages", "articles", "striking", "low-ctr", "cannibalization", "devices-countries"], "brand-radar": ["overview", "sentiment-card", "scan-progress", "answers", "query-groups", "competitors", "sources", "sentiment", "scorecard"], articles: ["kpi", "charts", "table"], backlinks: ["kpi", "spend", "vendors"], "website-monitor": ["kpi", "response", "incidents"], "local-seo": ["summary", "grids", "gap"], "line-tracking": ["performance", "daily", "donuts", "channels"] };
  return {
    id: "r", createdAt: "2026-12-01T02:30:00Z", request: "x", period, subject: "Example Living", results, language,
    analysis: text ? {
      title: t("รายงานผลงาน SEO และ AI Search ประจำเดือนพฤศจิกายน 2026", "SEO and AI Search performance report, November 2026"),
      summary: [t("เดือนพฤศจิกายนเว็บได้คลิกจาก Google 12,354 ครั้ง เพิ่มขึ้น 24.6% จากเดือนก่อน และ AI พูดถึงแบรนด์ใน 42.1% ของคำตอบ เพิ่มขึ้น 6.3 จุด", "In November the site had 12,354 clicks from Google, up 24.6% on the month before, and AI named the brand in 42.1% of answers, up 6.3 points."), t("ยอดขายจาก LINE อยู่ที่ 1,284,500 บาท เพิ่มขึ้น 7.9% แม้จำนวนการปิดการขายลดลงเล็กน้อย แปลว่ามูลค่าต่อรายการสูงขึ้น", "Sales from LINE came to THB 1,284,500, up 7.9% although slightly fewer deals closed, so each deal was worth more."), t("เรื่องที่ควรทำก่อนคือหน้าเว็บที่แย่งอันดับกันเอง และเวลาตอบกลับของเว็บที่ช้าลง 8.2%", "Fix the pages that compete with each other first, then the response time, which is 8.2% slower.")],
      highlights: (["good", "good", "bad", "neutral"] as const).map((tone, i) => ({ tone, title: say.headline, detail: say.points[i % 3] })),
      sections: Object.fromEntries(results.map((x) => [x.source, { headline: "", paragraphs: [], watch: [], blocks: Object.fromEntries(ids[x.source].map((id) => [`${x.source}.${id}`, say])) }])),
      actions: (["high", "high", "medium", "medium", "low", "low"] as const).map((priority, i) => ({ priority, title: t("รวมหน้าบทความที่แย่งอันดับกันเองให้เหลือหน้าเดียว", "Merge the articles that compete for the same query"), reason: say.points[i % 3], source: results[i].source })),
      unverified: ["31%"],
    } : null,
    outside: [{ title: t("Google ปรับอัลกอริทึมช่วงกลางเดือน", "Google released a core update in mid November"), detail: t("เว็บในกลุ่มอสังหาริมทรัพย์หลายแห่งมีอันดับเปลี่ยนแปลงหลังการอัปเดต ใช้เวลาประมาณสองสัปดาห์กว่าผลจะนิ่ง", "Many real estate sites moved after the update, which took about two weeks to settle."), url: "https://www.example.org/news/core-update-november", site: "example.org" }],
  } as unknown as MarsReport;
}
