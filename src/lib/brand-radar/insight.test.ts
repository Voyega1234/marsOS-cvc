// Brand Radar insight (pure helpers): npx tsx src/lib/brand-radar/insight.test.ts
import {
  INSIGHT_LIMITS, aggregateInsight, bangkokDay, cleanFoundSources, cleanQueries, dailyTrend, answerLead, emptyInsight, factorPassage, fallbackQuote, mentionStyleOf, normalizeQueryKey,
  parseStoredFoundSources, parseStoredQueries, parseStoredSentiment, sanitizeSentiment, foundOnlyDomains, platformViews, sourceStatusOf,
  type FoundSource, type InsightRow, type SentimentEntityRef,
} from './insight'
import type { Dataset } from './metrics'
import { SENTIMENT_FACTOR_LABEL, answerZone, type AnswerSentiment, type EntityShare } from './types'

let passed = 0
function ok(cond: boolean, msg: string) {
  if (!cond) throw new Error(`FAIL: ${msg}`)
  passed++
}
function eq(actual: unknown, expected: unknown, msg: string) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) throw new Error(`FAIL: ${msg}\n  actual:   ${a}\n  expected: ${e}`)
  passed++
}

// normalizeQueryKey
eq(normalizeQueryKey('  Best   CRM  '), 'best crm', 'key: case + whitespace')
eq(normalizeQueryKey(''), '', 'key: empty')
eq(normalizeQueryKey('   \n\t '), '', 'key: whitespace only')
eq(normalizeQueryKey('ＡＢＣ'), 'abc', 'key: NFKC full-width')
eq(normalizeQueryKey('a'.repeat(400)).length, INSIGHT_LIMITS.queryMaxLen, 'key: capped')

// cleanQueries
eq(cleanQueries(null), [], 'clean: null')
eq(cleanQueries('abc'), [], 'clean: string')
eq(cleanQueries({ a: 1 }), [], 'clean: object')
eq(cleanQueries(['a', 1, null, {}, 'b']), ['a', 'b'], 'clean: non-string items skipped')
eq(cleanQueries(['Best CRM', 'best   crm', ' BEST CRM ', 'other']), ['Best CRM', 'other'], 'clean: dupes keep first spelling')
eq(cleanQueries(['', '   ']), [], 'clean: blanks dropped')
eq(cleanQueries(['x'.repeat(500)])[0].length, INSIGHT_LIMITS.queryMaxLen, 'clean: long capped')
eq(cleanQueries(['a  b\n c']), ['a b c'], 'clean: inner whitespace collapsed')
eq(cleanQueries(Array.from({ length: 50 }, (_, i) => `q${i}`)).length, INSIGHT_LIMITS.queriesPerAnswer, 'clean: count capped')
eq(cleanQueries(Array.from({ length: 50 }, (_, i) => `q${i}`))[19], 'q19', 'clean: first 20 kept')

// parseStoredQueries
eq(parseStoredQueries('not json'), [], 'stored queries: bad json')
eq(parseStoredQueries('{"a":1}'), [], 'stored queries: non-array json')
eq(parseStoredQueries(null), [], 'stored queries: null')
eq(parseStoredQueries(undefined), [], 'stored queries: undefined')
eq(parseStoredQueries(''), [], 'stored queries: empty')
eq(parseStoredQueries('["a","B","a"]'), ['a', 'B'], 'stored queries: valid')

// sanitizeSentiment
const resolve = (key: string): SentimentEntityRef | null =>
  key === 'brand' ? { entityType: 'brand', key: 'brand', name: 'Acme' }
  : key === 'c1' ? { entityType: 'competitor', key: 'c1', name: 'Rival' }
  : null
eq(sanitizeSentiment(null, resolve), null, 'sanitize: null')
eq(sanitizeSentiment('x', resolve), null, 'sanitize: string')
eq(sanitizeSentiment([], resolve), null, 'sanitize: array')
eq(sanitizeSentiment(5, resolve), null, 'sanitize: number')
eq(sanitizeSentiment({}, resolve), null, 'sanitize: nothing usable')
eq(sanitizeSentiment({ entities: [{ key: 'zzz', tone: 'positive' }] }, resolve), null, 'sanitize: unknown entity dropped')
eq(sanitizeSentiment({ entities: [{ key: 'brand', tone: 'ecstatic' }] }, resolve), null, 'sanitize: unknown tone dropped')
eq(sanitizeSentiment({ factors: ['price', 'bogus', 'price', 'quality'] }, resolve), { factors: ['price', 'quality'], entities: [] }, 'sanitize: unknown/dupe factors')
eq(sanitizeSentiment({ factors: ['price', 'quality', 'service', 'trust', 'expertise', 'reviews', 'convenience'] }, resolve)!.factors.length, INSIGHT_LIMITS.factorsPerAnswer, 'sanitize: answer factors capped')
const full = sanitizeSentiment({
  factors: ['price'],
  entities: [
    { key: 'brand', tone: 'positive', positioning: ['leader', 'bogus', 'premium', 'value', 'trusted'], summary: ` ${'s'.repeat(400)} `,
      factors: [{ code: 'price', polarity: 'negative' }, { code: 'price', polarity: 'positive' }, { code: 'nope', polarity: 'positive' }, { code: 'quality', polarity: 'weird' }, 'x', null],
      descriptors: ['Reliable', 'reliable', 'one two three four five', '', 'cheap  deal', 'fast', 'extra', 7] },
    { key: 'c1', tone: 'mixed' },
    { key: 'brand', tone: 'negative' },
    { key: 'ghost', tone: 'neutral' },
    'junk',
  ],
}, resolve)!
eq(full.entities.map((e) => e.key), ['brand', 'c1'], 'sanitize: unknown + duplicate entity dropped')
eq(full.entities[0].name, 'Acme', 'sanitize: name from resolve')
eq(full.entities[0].entityType, 'brand', 'sanitize: type from resolve')
eq(full.entities[0].positioning, ['leader', 'premium', 'value'], 'sanitize: positioning filtered + capped at 3')
eq(full.entities[0].summary.length, INSIGHT_LIMITS.summaryMax, 'sanitize: summary capped')
eq(full.entities[0].descriptors, ['reliable', 'cheap deal', 'fast'], 'sanitize: descriptors lowercased, <=4 words, deduped, capped at 3')
eq(full.entities[0].factors, [{ code: 'price', polarity: 'negative' }, { code: 'quality', polarity: 'neutral' }], 'sanitize: entity factors deduped, bad polarity = neutral')
eq(full.entities[1].tone, 'mixed', 'sanitize: tone kept')
eq(full.entities[1].summary, '', 'sanitize: missing summary empty')
const manyFactors = sanitizeSentiment({
  entities: [{ key: 'brand', tone: 'neutral', factors: ['price', 'quality', 'service', 'trust', 'expertise', 'reviews', 'convenience', 'variety'].map((code) => ({ code, polarity: 'positive' })) }],
}, resolve)!
eq(manyFactors.entities[0].factors.length, INSIGHT_LIMITS.factorsPerEntity, 'sanitize: entity factors capped at 6')
eq(sanitizeSentiment({ entities: [{ key: 'brand', tone: 'neutral', descriptors: ['a'.repeat(100)] }] }, resolve)!.entities[0].descriptors, [('a'.repeat(40))], 'sanitize: descriptor length capped')
eq(sanitizeSentiment({ entities: [{ key: 5, tone: 'neutral' }] }, resolve), null, 'sanitize: non-string key dropped')

// parseStoredSentiment
eq(parseStoredSentiment('nope'), null, 'stored sentiment: bad json')
eq(parseStoredSentiment(null), null, 'stored sentiment: null')
eq(parseStoredSentiment('[]'), null, 'stored sentiment: array')
const stored: AnswerSentiment = {
  factors: ['price'],
  entities: [
    { entityType: 'brand', key: 'brand', name: 'Acme', tone: 'positive', positioning: ['leader'], factors: [{ code: 'price', polarity: 'positive' }], summary: 'Good.', descriptors: ['reliable'] },
    { entityType: 'competitor', key: 'c1', name: 'Rival', tone: 'negative', positioning: [], factors: [], summary: '', descriptors: [] },
  ],
}
eq(parseStoredSentiment(JSON.stringify(stored)), stored, 'stored sentiment: round trip')
eq(parseStoredSentiment(JSON.stringify({ entities: [{ key: 'brand', tone: 'neutral' }] }))!.entities[0].entityType, 'brand', 'stored sentiment: key brand = brand')

// bangkokDay
eq(bangkokDay(new Date('2026-11-01T18:00:00Z')), '2026-11-02', 'bangkokDay: rolls over at 17:00Z')
eq(bangkokDay(new Date('2026-11-01T16:59:00Z')), '2026-11-01', 'bangkokDay: before rollover')

// aggregateInsight
const unavailable = aggregateInsight({ available: false, rows: [], groups: new Map(), promptText: new Map(), entityNames: new Map() })
eq(unavailable, emptyInsight(false), 'aggregate: unavailable = empty')
eq(unavailable.available, false, 'aggregate: unavailable flag')
const none = aggregateInsight({ available: true, rows: [], groups: new Map(), promptText: new Map(), entityNames: new Map() })
eq(none, emptyInsight(true), 'aggregate: no rows = empty available')
eq([none.analyzed, none.searches, none.queryGroups, none.entities], [0, 0, [], []], 'aggregate: empty counts')

const sent1: AnswerSentiment = {
  factors: ['price'],
  entities: [
    { entityType: 'brand', key: 'brand', name: 'old', tone: 'positive', positioning: ['trusted'], factors: [{ code: 'price', polarity: 'positive' }], summary: 'S1', descriptors: ['reliable'] },
    { entityType: 'competitor', key: 'c1', name: 'Rival', tone: 'negative', positioning: [], factors: [], summary: '', descriptors: [] },
  ],
}
const sent3: AnswerSentiment = {
  factors: ['price', 'quality'],
  entities: [
    { entityType: 'brand', key: 'brand', name: 'old', tone: 'mixed', positioning: [], factors: [{ code: 'price', polarity: 'negative' }], summary: 'S2', descriptors: ['reliable', 'cheap'] },
  ],
}
const rows: InsightRow[] = [
  { responseId: 'r1', promptId: 'p1', provider: 'openai', at: 1, searchQueries: ['Best CRM', 'best  crm', 'Pricing'], sentiment: sent1 },
  { responseId: 'r2', promptId: 'p1', provider: 'gemini', at: 2, searchQueries: ['hidden query'], sentiment: null },
  { responseId: 'r3', promptId: 'p2', provider: 'openai', at: 3, searchQueries: ['best crm'], sentiment: sent3 },
]
const agg = aggregateInsight({
  available: true, rows,
  groups: new Map([['best crm', 'CRM tools']]),
  promptText: new Map([['p1', 'Which CRM?'], ['p2', 'CRM cost?']]),
  entityNames: new Map([['brand', 'Acme']]),
})
eq(agg.answersWithQueries, 2, 'aggregate: hidden provider not counted')
eq(agg.searches, 4, 'aggregate: searches')
eq(agg.queryGroups.map((g) => [g.group, g.searches, g.answers]), [['CRM tools', 3, 2], ['Pricing', 1, 1]], 'aggregate: groups ordered by searches')
eq(agg.queryGroups[0].prompts, [{ promptId: 'p1', text: 'Which CRM?', searches: 2 }, { promptId: 'p2', text: 'CRM cost?', searches: 1 }], 'aggregate: prompts per group')
eq(agg.queryGroups[0].queries, [{ query: 'Best CRM', searches: 3 }], 'aggregate: first spelling kept')
eq(agg.queryGroups[0].providers, ['openai'], 'aggregate: providers')
eq(agg.analyzed, 2, 'aggregate: analyzed')
eq(agg.factors.map((f) => ({ code: f.code, label: f.label, answers: f.answers, rate: f.rate })), [{ code: 'price', label: agg.factors[0].label, answers: 2, rate: 1 }, { code: 'quality', label: agg.factors[1].label, answers: 1, rate: 0.5 }], 'aggregate: factor counts + rates')
eq(agg.factors[0].examples!.map((x) => [x.responseId, x.prompt]), [['r3', 'CRM cost?'], ['r1', 'Which CRM?']], 'aggregate: factor examples newest first')
eq(agg.overallTones, { positive: 1, neutral: 0, negative: 1, mixed: 1 }, 'aggregate: overall tones')
eq(agg.entities.map((e) => [e.key, e.name, e.answers]), [['brand', 'Acme', 2], ['c1', 'Rival', 1]], 'aggregate: brand first, current name wins')
eq(agg.entities[0].tones, { positive: 1, neutral: 0, negative: 0, mixed: 1 }, 'aggregate: brand tones')
eq(agg.entities[0].summaries, ['S2', 'S1'], 'aggregate: summaries newest first')
eq(agg.entities[0].descriptors, [{ text: 'reliable', answers: 2 }, { text: 'cheap', answers: 1 }], 'aggregate: descriptors by count')
eq(agg.entities[0].positioning.map((p) => [p.code, p.answers, p.rate]), [['trusted', 1, 0.5]], 'aggregate: positioning rate')
eq(agg.entities[0].factors.map((f) => [f.code, f.answers, f.positive, f.negative, f.neutral]), [['price', 2, 1, 1, 0]], 'aggregate: entity factor polarity')

// mentionStyleOf
const ms = [
  { responseId: 'a', recommended: true, compared: false, position: 1 },
  { responseId: 'a', recommended: false, compared: false, position: 1 },
  { responseId: 'b', recommended: false, compared: true, position: 2 },
  { responseId: 'c', recommended: false, compared: false, position: 1 },
  { responseId: 'd', recommended: true, compared: true, position: null },
]
eq(mentionStyleOf(ms), { recommended: 2, compared: 1, listed: 1, first: 2, zones: { early: 0, middle: 0, late: 0 } }, 'mentionStyle: counts, one row per answer')
eq(mentionStyleOf(ms, new Set(['a', 'b'])), { recommended: 1, compared: 1, listed: 0, first: 1, zones: { early: 0, middle: 0, late: 0 } }, 'mentionStyle: subset')
eq(mentionStyleOf([]), { recommended: 0, compared: 0, listed: 0, first: 0, zones: { early: 0, middle: 0, late: 0 } }, 'mentionStyle: empty')
eq(mentionStyleOf(ms, new Set()), { recommended: 0, compared: 0, listed: 0, first: 0, zones: { early: 0, middle: 0, late: 0 } }, 'mentionStyle: empty subset')

// mentionStyleOf zones (null pct not counted)
const zs = [
  { responseId: 'a', recommended: false, compared: false, position: 1, positionPct: 0 },
  { responseId: 'b', recommended: false, compared: false, position: 1, positionPct: 0.5 },
  { responseId: 'c', recommended: false, compared: false, position: 1, positionPct: 0.9 },
  { responseId: 'd', recommended: false, compared: false, position: 1, positionPct: null },
  { responseId: 'e', recommended: false, compared: false, position: 1 },
]
eq(mentionStyleOf(zs).zones, { early: 1, middle: 1, late: 1 }, 'mentionStyle zones: null/missing pct not counted')
eq(answerZone(1 / 3), 'middle', 'answerZone: 1/3 is middle')
eq(answerZone(2 / 3), 'late', 'answerZone: 2/3 is late')
eq([answerZone(null), answerZone(undefined), answerZone(NaN)], [null, null, null], 'answerZone: unknown -> null')

// dailyTrend
const resp = (id: string, at: string | null, brandMentioned: boolean | null) => ({
  id, runId: 'run', promptId: 'p', provider: 'openai' as const, collectedAt: at ? new Date(at) : null,
  brandMentioned, brandOccurrences: null, brandRecommended: null, ownedCited: null, citationCount: null,
})
const mention = (responseId: string, competitorId: string) => ({
  responseId, runId: 'run', promptId: 'p', provider: 'openai' as const, entityType: 'competitor' as const, entityKey: competitorId,
  competitorId, entityName: competitorId, occurrences: 1, recommended: false, compared: false, position: null,
})
const ds = {
  brandName: 'Acme',
  responses: [
    resp('r1', '2026-11-01T10:00:00Z', true),
    resp('r2', '2026-11-01T18:00:00Z', false), // 2026-11-02 in Bangkok
    resp('r3', '2026-11-02T05:00:00Z', true),
    resp('r4', null, true), // no date: ignored
  ],
  mentions: [mention('r2', 'c1'), mention('r3', 'c1'), mention('r3', 'c1')],
  citations: [], prompts: [], competitors: [],
} as unknown as Dataset
const share = (key: string, entityType: 'brand' | 'competitor', mentions: number, visible = mentions) => ({ key, name: key, entityType, mentions, visible }) as unknown as EntityShare
const trend = dailyTrend(ds, [share('brand', 'brand', 2), share('c1', 'competitor', 2), share('c2', 'competitor', 0)])
eq(trend.trend.series.map((s) => s.key), ['brand', 'c1'], 'trend: brand + competitors with mentions')
eq(trend.trend.points, [{ date: '2026-11-01', asked: 1, values: [1, 0] }, { date: '2026-11-02', asked: 2, values: [0.5, 1] }], 'trend: per Bangkok day, distinct answers')
eq(trend.change, -0.5, 'trend: brand change')
eq(trend.entityChange, { brand: -0.5, c1: 1, c2: 0 }, 'trend: entity changes')
const oneDay = dailyTrend({ ...ds, responses: [resp('r1', '2026-11-01T10:00:00Z', true)], mentions: [] } as unknown as Dataset, [share('brand', 'brand', 1)])
eq(oneDay.change, null, 'trend: one day = null change')
eq(oneDay.trend.points.length, 1, 'trend: one point')
const emptyTrend = dailyTrend({ brandName: 'A', responses: [], mentions: [], citations: [], prompts: [], competitors: [] } as unknown as Dataset, [share('brand', 'brand', 0)])
eq(emptyTrend.trend.points, [], 'trend: empty points')
eq(emptyTrend.change, null, 'trend: empty change')
eq(emptyTrend.trend.series.map((s) => s.key), ['brand'], 'trend: empty keeps brand series')
const manyComps = dailyTrend(ds, [share('brand', 'brand', 1), ...Array.from({ length: 8 }, (_, i) => share(`k${i}`, 'competitor', 5))])
eq(manyComps.trend.series.length, 1 + INSIGHT_LIMITS.trendCompetitors, 'trend: competitor series capped')

// dailyTrend: Visibility = named or cited
{
  const vds = {
    brandName: 'Acme',
    responses: [
      { ...resp('v1', '2026-11-01T10:00:00Z', false), ownedCited: true }, // not named, but our site is cited
      resp('v2', '2026-11-01T11:00:00Z', false),
    ],
    mentions: [],
    citations: [{ responseId: 'v2', competitorId: 'c1', ownerType: 'competitor' }, { responseId: 'v2', competitorId: null, ownerType: 'external' }],
    prompts: [], competitors: [],
  } as unknown as Dataset
  const vt = dailyTrend(vds, [share('brand', 'brand', 0, 1), share('c1', 'competitor', 0, 1)])
  eq(vt.trend.series.map((s) => s.key), ['brand', 'c1'], 'visibility trend: cited-only competitor keeps a line')
  eq(vt.trend.points, [{ date: '2026-11-01', asked: 2, values: [0.5, 0.5] }], 'visibility trend: owned citation counts for the brand, competitor citation for the competitor')
}

// found-but-not-cited sources
eq(cleanFoundSources(null), [], 'found: null')
eq(cleanFoundSources('x'), [], 'found: string')
const fs1 = cleanFoundSources([
  { url: 'https://a.com/x', domain: 'a.com', title: '  Hello \n world ', ownerType: 'own' },
  { url: 'https://a.com/x', domain: 'a.com', title: 'dupe', ownerType: 'own' },
  { url: 'javascript:alert(1)', domain: 'evil', title: 't', ownerType: 'own' },
  { url: 'ftp://a.com/f', domain: 'a.com', title: 't', ownerType: 'own' },
  { url: 'http://b.com', domain: 'b.com', title: 'x'.repeat(500), ownerType: 'weird' },
  null, 5, { title: 'no url' },
])
eq(fs1.map((f) => f.url), ['https://a.com/x', 'http://b.com'], 'found: http(s) only, de-duplicated')
eq(fs1[0].title, 'Hello world', 'found: title whitespace collapsed')
eq(fs1[1].title.length, 300, 'found: title capped')
eq(fs1[1].ownerType, 'external', 'found: unknown owner -> external')
eq(cleanFoundSources(Array.from({ length: 40 }, (_, i) => ({ url: `https://a.com/${i}`, domain: 'a.com', title: '', ownerType: 'own' }))).length, 30, 'found: capped at 30')
eq(parseStoredFoundSources('not json'), [], 'found: malformed JSON')
eq(parseStoredFoundSources(null), [], 'found: null stored')
eq(parseStoredFoundSources(JSON.stringify([{ url: 'https://c.com', domain: 'c.com', title: 't', ownerType: 'competitor' }])).length, 1, 'found: round trip')

// ── Quotes ───────────────────────────────────────────────────────────────────
const ANSWER = 'Acme is  the\ncheapest option in town.\nRival is fine too.'
const q1 = sanitizeSentiment({
  entities: [
    { key: 'brand', tone: 'positive', factors: [{ code: 'price', polarity: 'positive', quote: 'THE cheapest   option in town.' }, { code: 'quality', polarity: 'positive', quote: 'made up text' }],
      descriptors: [{ label: 'Budget Pick', quote: 'cheapest option' }, 'plain label', { label: 'bad', quote: 'not there' }] },
    { key: 'c1', tone: 'neutral', factors: [{ code: 'price', polarity: 'neutral', quote: 'Rival is fine too.' }], descriptors: [{ label: 'fine', quote: 'Rival is fine too.' }] },
  ],
}, resolve, { answer: ANSWER })!
eq(q1.entities[0].factors, [{ code: 'price', polarity: 'positive', quote: 'THE cheapest option in town.' }, { code: 'quality', polarity: 'positive' }], 'quote: substring kept (case/whitespace), fake dropped, factor kept')
eq(q1.entities[0].descriptors, ['budget pick', 'plain label', 'bad'], 'quote: descriptor object + string both accepted')
eq(q1.entities[0].descriptorQuotes, { 'budget pick': 'cheapest option' }, 'quote: only verified descriptor quote kept')
eq(q1.entities[1].factors, [{ code: 'price', polarity: 'neutral' }], 'quote: dropped for competitors')
eq(q1.entities[1].descriptors, ['fine'], 'quote: competitor descriptor object keeps label')
ok(!('descriptorQuotes' in q1.entities[1]), 'quote: no descriptorQuotes key on competitor')
const longAnswer = 'x'.repeat(300)
eq(sanitizeSentiment({ entities: [{ key: 'brand', tone: 'neutral', factors: [{ code: 'price', polarity: 'neutral', quote: 'x'.repeat(300) }] }] }, resolve, { answer: longAnswer })!.entities[0].factors[0].quote!.length, INSIGHT_LIMITS.quoteMax, 'quote: capped')
eq(sanitizeSentiment({ entities: [{ key: 'brand', tone: 'neutral', factors: [{ code: 'price', polarity: 'neutral', quote: '  ' }] }] }, resolve, { answer: ANSWER })!.entities[0].factors, [{ code: 'price', polarity: 'neutral' }], 'quote: empty dropped')
// old stored JSON (no quotes) is unchanged
const oldJson = { factors: ['price'], entities: [{ key: 'brand', entityType: 'brand', name: 'Acme', tone: 'positive', positioning: ['leader'], factors: [{ code: 'price', polarity: 'positive' }], summary: 'Good.', descriptors: ['reliable'] }] }
eq(parseStoredSentiment(JSON.stringify(oldJson)), { factors: ['price'], entities: [{ entityType: 'brand', key: 'brand', name: 'Acme', tone: 'positive', positioning: ['leader'], factors: [{ code: 'price', polarity: 'positive' }], summary: 'Good.', descriptors: ['reliable'] }] }, 'quote: old stored JSON parses as before')
// stored JSON with quotes round-trips
const withQuotes: AnswerSentiment = {
  factors: ['price'],
  entities: [{ entityType: 'brand', key: 'brand', name: 'Acme', tone: 'positive', positioning: [], factors: [{ code: 'price', polarity: 'positive', quote: 'the cheapest' }], summary: '', descriptors: ['budget', 'other'], descriptorQuotes: { budget: 'cheapest option' } }],
}
eq(parseStoredSentiment(JSON.stringify(withQuotes)), withQuotes, 'quote: stored JSON with quotes round-trips')
eq(parseStoredSentiment(JSON.stringify({ entities: [{ key: 'brand', tone: 'neutral', descriptors: ['a'], descriptorQuotes: { zzz: 'nope', a: 'yes' } }] }))!.entities[0].descriptorQuotes, { a: 'yes' }, 'quote: stored descriptorQuotes only for kept descriptors')

// aggregation
const qrow = (id: string, at: number, quote: string, dq?: string): InsightRow => ({
  responseId: id, promptId: 'p1', runId: 'r1', provider: 'openai', at, searchQueries: [],
  sentiment: { factors: [], entities: [{ entityType: 'brand', key: 'brand', name: 'Acme', tone: 'positive', positioning: [], factors: [{ code: 'price', polarity: 'positive', quote }], summary: '', descriptors: ['budget'], ...(dq ? { descriptorQuotes: { budget: dq } } : {}) }] },
})
const aggQ = aggregateInsight({
  available: true, groups: new Map(), promptText: new Map(), entityNames: new Map(),
  rows: [qrow('a', 1, 'old one', 'd-old'), qrow('b', 5, 'newest'), qrow('c', 3, 'mid', 'd-mid'), qrow('d', 4, 'mid'), qrow('e', 2, 'older'), qrow('f', 0, 'oldest')],
})
const aggBrand = aggQ.entities[0]
eq(aggBrand.factors[0].quotes!.map((x) => x.text), ['newest', 'mid', 'older'], 'aggregate: <=3 distinct, newest first')
eq(aggBrand.factors[0].quotes![0], { text: 'newest', responseId: 'b', promptId: 'p1', runId: 'r1', provider: 'openai', polarity: 'positive' }, 'aggregate: quote carries answer ids + polarity')
eq(aggBrand.descriptors[0].quotes!.map((x) => x.text), ['d-mid', 'd-old'], 'aggregate: descriptor quotes')
ok(!('quotes' in aggregateInsight({ available: true, groups: new Map(), promptText: new Map(), entityNames: new Map(), rows: [{ ...qrow('z', 1, ''), sentiment: { factors: [], entities: [{ entityType: 'brand', key: 'brand', name: 'Acme', tone: 'positive', positioning: [], factors: [{ code: 'price', polarity: 'positive' }], summary: '', descriptors: [] }] } }] }).entities[0].factors[0]), 'aggregate: no quotes key when none')

// fallbackQuote
eq(fallbackQuote('Intro\n## **Acme** is cheap\nOther', { label: 'cheap', brandTerms: ['acme'] }), { text: 'Acme is cheap', approx: false }, 'fallback: label match, markdown stripped')
eq(fallbackQuote('Intro\n- Rival\n1. Acme rocks\n| Acme | x |', { brandTerms: ['ACME'] }), { text: 'Acme rocks', approx: true }, 'fallback: brand term, list marker stripped')
eq(fallbackQuote('| Acme | yes |', { brandTerms: ['acme'] }), { text: 'Acme yes', approx: true }, 'fallback: table pipes stripped')
eq(fallbackQuote('Nothing here', { label: 'cheap', brandTerms: ['acme'] }), null, 'fallback: no match')
eq(fallbackQuote('Acme is a brand and cheap', { label: 'zzz', brandTerms: ['acme'] }), { text: 'Acme is a brand and cheap', approx: true }, 'fallback: missing label falls back to brand')
const longLine = 'a'.repeat(300) + ' Acme ' + 'b'.repeat(300)
const win = fallbackQuote(longLine, { brandTerms: ['acme'] })!
ok(win.text.startsWith('…') && win.text.endsWith('…') && win.text.includes('Acme'), 'fallback: long line cut around the match on both sides')
ok(win.text.length <= 202, 'fallback: window is about 200 chars')
const startLine = 'Acme ' + 'b'.repeat(400)
const w2 = fallbackQuote(startLine, { brandTerms: ['acme'] })!
ok(!w2.text.startsWith('…') && w2.text.endsWith('…') && w2.text.length <= 201, 'fallback: ellipsis only on the cut side')
eq(fallbackQuote('', { brandTerms: ['acme'] }), null, 'fallback: empty answer')

// toneAnswers
const tRow = (id: string, at: number, tone: 'positive' | 'mixed' | 'negative' | 'neutral', extra: Partial<AnswerSentiment['entities'][number]> = {}, comp?: { key: string; tone: 'positive' | 'mixed' }): InsightRow => ({
  responseId: id, promptId: 'p1', runId: 'run1', provider: 'openai', at, searchQueries: [],
  sentiment: {
    factors: [],
    entities: [
      { entityType: 'brand', key: 'brand', name: 'Acme', tone, positioning: [], factors: [], summary: 'sum ' + id, descriptors: [], ...extra },
      ...(comp ? [{ entityType: 'competitor' as const, key: comp.key, name: comp.key, tone: comp.tone, positioning: [], factors: [], summary: 'c ' + id, descriptors: [] }] : []),
    ],
  },
})
const tInput = (rs: InsightRow[], names: Array<[string, string]> = [['brand', 'Acme']]) =>
  aggregateInsight({ available: true, rows: rs, groups: new Map(), promptText: new Map([['p1', 'Which CRM?']]), entityNames: new Map(names) })
const tBrand = tInput([
  tRow('a', 1, 'positive'),
  tRow('b', 5, 'mixed', { summary: '  mixed new  ', factors: [{ code: 'quality', polarity: 'negative', quote: '  said so ' }, { code: 'price', polarity: 'positive' }, { code: 'service', polarity: 'neutral' }] }),
  tRow('c', 3, 'mixed'),
]).entities[0]
eq(tBrand.toneAnswers!.mixed!.map((x) => x.responseId), ['b', 'c'], 'toneAnswers: mixed answers, newest first')
eq(tBrand.toneAnswers!.mixed![0], {
  responseId: 'b', promptId: 'p1', runId: 'run1', provider: 'openai', at: 5, prompt: 'Which CRM?', summary: 'mixed new',
  points: [
    { code: 'price', label: SENTIMENT_FACTOR_LABEL.price, polarity: 'positive' },
    { code: 'quality', label: SENTIMENT_FACTOR_LABEL.quality, polarity: 'negative', quote: 'said so' },
    { code: 'service', label: SENTIMENT_FACTOR_LABEL.service, polarity: 'neutral' },
  ],
}, 'toneAnswers: fields, point order, quote only when stored')
eq(tBrand.toneAnswers!.positive!.map((x) => x.responseId), ['a'], 'toneAnswers: positive list')
ok(!('negative' in tBrand.toneAnswers!) && !('neutral' in tBrand.toneAnswers!), 'toneAnswers: tone with no answers is absent')
const manyRows: InsightRow[] = []
for (let i = 0; i < INSIGHT_LIMITS.toneAnswersBrand + 3; i++) manyRows.push(tRow('m' + String(i).padStart(2, '0'), i, 'negative'))
const tMany = tInput(manyRows).entities[0]
eq(tMany.toneAnswers!.negative!.length, INSIGHT_LIMITS.toneAnswersBrand, 'toneAnswers: brand list capped')
eq(tMany.tones.negative, INSIGHT_LIMITS.toneAnswersBrand + 3, 'toneAnswers: tone count keeps the full number')
const compRows: InsightRow[] = []
for (let i = 0; i < INSIGHT_LIMITS.toneAnswersCompetitor + 3; i++) compRows.push(tRow('k' + i, i, 'positive', {}, { key: 'c1', tone: 'mixed' }))
const tComp = tInput(compRows, [['brand', 'Acme'], ['c1', 'Rival']]).entities.find((x) => x.key === 'c1')!
eq(tComp.toneAnswers!.mixed!.length, INSIGHT_LIMITS.toneAnswersCompetitor, 'toneAnswers: tracked competitor capped')
eq(tComp.tones.mixed, INSIGHT_LIMITS.toneAnswersCompetitor + 3, 'toneAnswers: competitor count is full')
const tUntracked = tInput(compRows).entities.find((x) => x.key === 'c1')!
eq(tUntracked.toneAnswers, undefined, 'toneAnswers: untracked competitor has none')

// factor examples: the answers counted under "what the AI weighs"
const fRows: InsightRow[] = []
for (let i = 0; i < INSIGHT_LIMITS.factorExamples + 2; i++) {
  fRows.push({ responseId: 'f' + i, promptId: 'p1', runId: 'run1', provider: 'openai', at: i, searchQueries: [], sentiment: { factors: i === 0 ? ['trust', 'price'] : ['trust'], entities: [] } })
}
const fOut = tInput(fRows).factors
const fTrust = fOut.find((x) => x.code === 'trust')!
eq(fTrust.answers, INSIGHT_LIMITS.factorExamples + 2, 'factor examples: count is full')
eq(fTrust.examples!.length, INSIGHT_LIMITS.factorExamples, 'factor examples: capped')
eq(fTrust.examples![0].responseId, 'f' + (INSIGHT_LIMITS.factorExamples + 1), 'factor examples: newest first')
eq(fTrust.examples![0].prompt, 'Which CRM?', 'factor examples: carries the question')
eq(fOut.find((x) => x.code === 'price')!.examples!.map((x) => x.responseId), ['f0'], 'factor examples: only answers that weigh the factor')
eq(fTrust.examples![0].quote, undefined, 'factor examples: no passage when the analysis kept none')

// factor examples: the passage the analysis copied for our brand under the same factor is carried along
const fqRow = (id: string, at: number, quote?: string): InsightRow => ({
  responseId: id, promptId: 'p1', runId: 'run1', provider: 'openai', at, searchQueries: [],
  sentiment: { factors: ['trust'], entities: [{ entityType: 'brand', key: 'brand', name: 'Acme', tone: 'positive', factors: [{ code: 'trust', polarity: 'positive', ...(quote ? { quote } : {}) }, { code: 'price', polarity: 'positive', quote: 'cheap one' }], descriptors: [], positioning: [], summary: '' }] },
})
const fqTrust = tInput([fqRow('q1', 1, '  Acme is  widely trusted '), fqRow('q2', 2)]).factors.find((x) => x.code === 'trust')!
eq(fqTrust.examples!.map((x) => x.quote), [undefined, 'Acme is widely trusted'], 'factor examples: brand passage of the same factor only, cleaned')
eq(fqTrust.examples!.map((x) => x.quoteFrom), [undefined, 'analysis'], 'factor examples: passage marked as chosen by the analysis')

// factorPassage
eq(factorPassage('Intro\n## ราคา\n- **Acme** เป็นเอเจนซี่ที่มีชื่อเสียงและโปร่งใสเรื่องผลงาน\nOther', 'trust'), 'Acme เป็นเอเจนซี่ที่มีชื่อเสียงและโปร่งใสเรื่องผลงาน', 'passage: Thai word, markdown stripped')
eq(factorPassage('Pick by price.\nAcme has a strong reputation with enterprise clients.', 'trust'), 'Acme has a strong reputation with enterprise clients.', 'passage: English word')
eq(factorPassage('They serve breakfast daily to every single guest who stays.', 'speed'), null, 'passage: Latin word must start a word')
eq(factorPassage('Trust\nAcme earns trust through transparent monthly reporting.', 'trust'), 'Acme earns trust through transparent monthly reporting.', 'passage: sentence preferred over heading')
eq(factorPassage('| Trust | high |', 'trust'), 'Trust high', 'passage: short line when nothing longer')
eq(factorPassage('Nothing relevant in this answer at all.', 'trust'), null, 'passage: no match')
eq(factorPassage('Anything about price and trust.', 'other'), null, 'passage: no words for other')
eq(factorPassage('', 'trust'), null, 'passage: empty answer')
eq(answerLead('# Top picks\n\n- **Acme** is a full-service agency based in Bangkok.\nMore'), 'Acme is a full-service agency based in Bangkok.', 'lead: first sentence-length line, markdown stripped')
eq(answerLead('Short\nTiny'), 'Short', 'lead: first line when none is long')
eq(answerLead('\n \n'), null, 'lead: nothing to show')
const longLead = answerLead('z'.repeat(500))!
ok(longLead.length <= 201 && longLead.startsWith('z') && longLead.endsWith('…'), 'lead: long line cut from its start')
const longPassage = factorPassage('x'.repeat(300) + ' reputation ' + 'y'.repeat(300), 'trust')!
ok(longPassage.includes('reputation') && longPassage.length <= 202 && longPassage.startsWith('…') && longPassage.endsWith('…'), 'passage: long line cut around the word')

// platformViews / foundOnlyDomains / sourceStatusOf
const pResp = (id: string, provider: 'openai' | 'gemini', promptId = 'p1') => ({
  id, runId: 'run', promptId, provider, collectedAt: new Date('2026-11-01T10:00:00Z'),
  brandMentioned: null, brandOccurrences: null, brandRecommended: null, ownedCited: null, citationCount: null,
})
const pCite = (responseId: string, provider: 'openai' | 'gemini', domain: string, ownerType: 'own' | 'competitor' | 'external' = 'external', path = '/a') => ({
  responseId, runId: 'run', promptId: 'p1', provider, url: `https://${domain}${path}`, normalizedUrl: `https://${domain}${path}`,
  domain, title: '', ownerType, competitorId: null, createdAt: null,
})
const fnd = (domain: string, path = '/x', ownerType: 'own' | 'competitor' | 'external' = 'external'): FoundSource =>
  ({ url: `https://${domain}${path}`, domain, title: `${domain}${path}`, ownerType })
const pds = {
  brandName: 'Acme',
  responses: [pResp('a1', 'openai'), pResp('a2', 'openai', 'p2'), pResp('a3', 'openai'), pResp('g1', 'gemini')],
  mentions: [],
  citations: [
    pCite('a1', 'openai', 'cited.example'), pCite('a2', 'openai', 'cited.example'), pCite('a1', 'openai', 'acme.example', 'own'),
    pCite('g1', 'gemini', 'gem.example'), pCite('g1', 'gemini', 'cited.example'),
  ],
  prompts: [], competitors: [],
} as unknown as Dataset

const views = platformViews(pds, (k) => `L:${k}`)
eq(views.map((v) => v.provider), ['openai', 'gemini'], 'platformViews: only platforms with answers, fixed order')
eq(views.map((v) => [v.label, v.asked]), [['L:openai', 3], ['L:gemini', 1]], 'platformViews: label + answers per platform')
const oSrc = views[0].sources
eq(oSrc.find((x) => x.domain === 'cited.example')?.answers, 2, 'platformViews: answers counted inside the platform only')
eq(oSrc.find((x) => x.domain === 'cited.example')?.rate, 2 / 3, 'platformViews: rate over that platform\'s answers')
ok(!oSrc.some((x) => x.domain === 'gem.example'), 'platformViews: a website another platform cited is not listed')
eq(views[1].sources.map((x) => [x.domain, x.answers, x.rate]).sort(), [['cited.example', 1, 1], ['gem.example', 1, 1]], 'platformViews: second platform recalculated')
eq(platformViews({ ...pds, responses: [], citations: [] } as unknown as Dataset, (k) => k), [], 'platformViews: no answers -> no views')

const foundOf = new Map<string, FoundSource[]>([
  // a1 cites cited.example: reading another page of it is still Cited. read.example is only read.
  ['a1', [fnd('cited.example', '/other'), fnd('read.example', '/x'), fnd('read.example', '/y')]],
  // a3 cites nothing: cited.example counts as found only here.
  ['a3', [fnd('cited.example', '/other'), fnd('read.example', '/x'), fnd('rival.example', '/z', 'competitor')]],
  ['a2', []],
  ['zz', [fnd('outside.example')]], // answer outside the dataset
])
const fo = foundOnlyDomains(pds, foundOf)
eq(fo.withFound, 2, 'foundOnly: answers that carry found pages (empty list not counted)')
eq(fo.providers, ['openai'], 'foundOnly: platforms of those answers')
eq(fo.rows.map((r) => [r.domain, r.answers]), [['read.example', 2], ['cited.example', 1], ['rival.example', 1]], 'foundOnly: most answers first, then name')
ok(!fo.rows.some((r) => r.domain === 'outside.example'), 'foundOnly: answers outside the dataset ignored')
const readRow = fo.rows[0]
eq(readRow.urls.map((u) => [u.url, u.count]), [['https://read.example/x', 2], ['https://read.example/y', 1]], 'foundOnly: pages with answer counts')
eq([readRow.prompts, readRow.providers, readRow.lastSeenAt], [1, ['openai'], '2026-11-01T10:00:00.000Z'], 'foundOnly: prompts, platforms, last seen')
eq(fo.rows.find((r) => r.domain === 'rival.example')?.ownerType, 'competitor', 'foundOnly: owner type kept')
eq(foundOnlyDomains(pds, new Map()), { rows: [], withFound: 0, providers: [] }, 'foundOnly: no found data')
eq(foundOnlyDomains(pds, new Map([['a3', [{ url: 'https://www.nodomain.example/p', domain: '', title: '', ownerType: 'external' as const }]]])).rows.length, 1, 'foundOnly: domain taken from the URL when missing')

const ownerOf = (domain: string, stored: 'own' | 'competitor' | 'external') =>
  ({ ownerType: stored, competitorId: null, competitorName: domain === 'rival.example' ? 'Rival' : '' })
const st = sourceStatusOf(pds, fo, ownerOf)
const stRow = (d: string) => st.rows.find((r) => r.domain === d)
eq([stRow('cited.example')?.cited, stRow('cited.example')?.foundOnly], [3, 1], 'status: cited website keeps both counts')
eq([stRow('read.example')?.cited, stRow('read.example')?.foundOnly], [0, 2], 'status: found-only website has cited 0')
eq([stRow('rival.example')?.ownerType, stRow('rival.example')?.competitorName], ['competitor', 'Rival'], 'status: found-only owner from the resolver')
eq(stRow('acme.example')?.ownerType, 'own', 'status: cited website keeps the owner of its citations')
eq(st.counts, { all: 5, cited: 3, foundOnly: 3, neverCited: 2 }, 'status: counts')
eq([st.withFound, st.providers, st.truncated], [2, ['openai'], false], 'status: found coverage + not truncated')
const st1 = sourceStatusOf(pds, fo, ownerOf, 1)
eq(st1.rows.map((r) => r.domain).sort(), ['cited.example', 'read.example'], 'status: cap keeps the top cited and the top found-only website')
eq([st1.truncated, st1.counts.all], [true, 5], 'status: truncated flag, counts stay complete')
const stNone = sourceStatusOf(pds, foundOnlyDomains(pds, new Map()), ownerOf)
eq([stNone.counts.foundOnly, stNone.counts.neverCited, stNone.withFound], [0, 0, 0], 'status: no found data -> cited websites only')

console.log(`insight.test.ts: ${passed} checks passed`)
