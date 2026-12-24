import { NextRequest, NextResponse } from 'next/server'
import { orChat, orChatStream } from '@/lib/openrouter'
import { clientSlugFromProject, withOrClient } from '@/lib/orClient'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { callGeminiImage } from '@/lib/geminiImage'
import { resolveCeModel } from '@/lib/ce-ai-models-server'
import { STUDIO_SCOPE_KEY } from '@/lib/ce-ai-models'
import { extractCoverExtras } from '@/lib/cover-extras'
import { resolveContentEngine, type CEScope } from '@/lib/content-engine-resolve'
import {
  buildRestrictionsBlock, cleanPlainText, cleanSeoMetaBlock, cleanSlug, findBannedInText, hasRestrictions, hitWarnings,
  keywordWarnings, bannedTermsOf, restrictionsValidatorNote, type RestrictionsContext,
} from '@/lib/ce-restrictions'
import {
  buildClientCommentsBlock,
  clientCommentsValidatorNote,
  hasClientComments,
  joinPromptBlocks,
  type ClientCommentsContext,
} from '@/lib/ce-client-comments'
import { checkAgainstComments } from '@/lib/ce-comment-check'
import { checkAgainstBrief } from '@/lib/ce-brief-check'
import { BRIEF_MATCH_DEFAULT, briefViolationWarnings, buildBriefRevisePrompt } from '@/lib/ce-brief-match'
import { isTruncatedFinish } from '@/lib/upload-article/writer'
import { enforceRestrictions, judgeRelatedProducts, loadClientComments, loadRestrictions } from '@/lib/ce-restrictions-server'
import { type ArticleElementStyles, buildBrandIdentityBlock, resolveImagePalette } from '@/lib/articleTheme'
import { MARS_COMPONENT_SPEC, buildArticleCss, wrapArticleHtml, normalizeCtaItems, type ArticleStyleMode, type CtaMode, type CtaCustomDesign, type CtaBanner, type CtaItem } from '@/lib/articleComponents'
import { sampleForPrompt } from '@/lib/articleSample'
import { buildAuthorCardHtml, DEFAULT_AUTHOR_CARD_STYLE, normalizeAuthorCardStyle, type AuthorCardStyle } from '@/lib/articleAuthorCard'
import { sanitizeArticleHtml } from '@/lib/articleSanitize'
import { buildArticleSchema, stripSchemaScripts } from '@/lib/articleSchema'
import { readLanguagePrefs, resolveArticleLanguage } from '@/lib/keyword-language'
import { articleIntentSkillBlock } from '@/lib/article-intent-skill'
import { humanVoiceSkillBlock, stripEditorialNotes, voiceProfilePrecedenceLine } from '@/lib/article-human-voice-skill'
import { articleStructureSkillBlock, normalizeFaqAndTakeaways, spaceLatinThai } from '@/lib/article-structure'
import { readArticleImageSettings, type ArticleImageSettings, readArticleAuthorPick, type ArticleAuthorPick, pickAuthorIndex, STUDIO_ARTICLE_SETTINGS_KEY, readStudioArticleSettings } from '@/lib/article-settings'
import { pickAuthorForArticle } from '@/lib/upload-article/author'
import { rankLinksByTopic } from '@/lib/upload-article/internal-links'
import { normalizeTablesInHtml } from '@/lib/upload-article/table-markup'
import { buildProjectArticleCss, projectThemeToUpload } from '@/lib/project-theme'
import { boxReferencesSection, structureOptionsFromDetail } from '@/lib/upload-article/references'
import { citableLibrary, mergeEvidence, prepareReferences, withReadReferences } from '@/lib/upload-article/reference-search'

// Allow up to 5 minutes for article generation (large prompt + long output)
// 800 (เดิม 300): Validator Pack > Brief Match ต้องมีเวลาให้ตัวเขียนเขียนใหม่เมื่อบทความไม่ตรง Brief
// ทุกจุดที่เช็คเวลาในไฟล์นี้คิดจากเวลาที่เหลือก่อนเส้นตาย (msLeft) ไม่ใช่เวลาที่ผ่านไป
export const maxDuration = 800
/** Validator Pack > Brief Match: เขียนใหม่ได้สูงสุดกี่รอบเมื่อบทความไม่ตรง Brief */
const BRIEF_MAX_REWRITES = 2
/** เวลาที่ต้องเหลือไว้ให้ขั้นหลังตรวจ Brief: คำต้องห้าม + Comment + สร้างรูป + บันทึก */
const BRIEF_RESERVE_MS = 240_000

// Fallback pricing (per 1M tokens) — ใช้เฉพาะตอนที่ OpenRouter ไม่คืน usage.costUsd จริงมาให้
// (เดิมตั้งราคาแบบ Claude Opus ทั้งที่โมเดลจริงคือ gpt-5.6-sol — ใช้ costUsd จริงจาก orChat/orChatStream ก่อนเสมอ)
const COST_PER_M_INPUT  = 5.00
const COST_PER_M_OUTPUT = 25.00

function calcCost(inputTokens: number, outputTokens: number): number {
  return (inputTokens / 1_000_000) * COST_PER_M_INPUT + (outputTokens / 1_000_000) * COST_PER_M_OUTPUT
}

async function logAIJob(opts: {
  orgId: string; userId: string; projectId?: string; articleId?: string
  jobType: string; modelName: string
  inputTokens: number; outputTokens: number; status: 'COMPLETED' | 'FAILED'
  errorMessage?: string
  /** ค่าใช้จ่ายจริงจาก OpenRouter (usage.costUsd) — ใช้ก่อนเสมอถ้ามากกว่า 0 */
  realCostUsd?: number
}) {
  const tokenUsed = opts.inputTokens + opts.outputTokens
  const estimatedCost = (opts.realCostUsd && opts.realCostUsd > 0) ? opts.realCostUsd : calcCost(opts.inputTokens, opts.outputTokens)
  try {
    await (prisma.aIJob as any).create({
      data: {
        organizationId: opts.orgId,
        createdById: opts.userId,
        ...(opts.projectId && { projectId: opts.projectId }),
        ...(opts.articleId && { articleId: opts.articleId }),
        jobType: opts.jobType,
        status: opts.status,
        modelProvider: 'OPENROUTER',
        modelName: opts.modelName,
        tokenUsed,
        estimatedCost,
        ...(opts.errorMessage && { errorMessage: opts.errorMessage }),
      },
    })
  } catch { /* non-fatal */ }
}

// CtaSettings = รูปดิบจาก body/DB — อาจเป็น shape เก่า (CTA ชุดเดียว) หรือใหม่ (items[])
// normalizeCtaItems (src/lib/articleComponents.ts) แปลงเป็น items[] เสมอก่อนใช้งานจริง
interface CtaChannel { type: string; label: string; value: string }
interface CtaSettings {
  enabled: boolean; headline?: string; subtext?: string; channels?: CtaChannel[]
  mode?: CtaMode; custom?: CtaCustomDesign; banners?: CtaBanner[]
  perArticle?: number; items?: CtaItem[]
}

const CTA_CHANNEL_LINES = (channels: CtaItem['channels']) =>
  channels.filter(c => c.value).map(c => `  - ${c.label || c.type}: ${c.value}`).join('\n')

/** สุ่มเลือก item ให้ครบ perArticle จุด — ไม่ซ้ำเท่าที่พอ แล้ววนซ้ำถ้าจุดมากกว่าจำนวน item */
function pickCtaItemsForArticle(items: CtaItem[], perArticle: number): CtaItem[] {
  if (!items.length) return []
  const count = Math.max(1, Math.min(5, perArticle))
  const shuffled = [...items]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  const picked: CtaItem[] = []
  for (let i = 0; i < count; i++) picked.push(shuffled[i % shuffled.length])
  return picked
}

// ข้อความ CTA ของ "ปุ่มมาตรฐาน/ออกแบบเอง" แบบ legacy 3 จุด — คงคำเดิมเป๊ะสำหรับโปรเจกต์เก่า (1 item, perArticle=3)
function buildLegacyButtonsBlock(item: CtaItem): string {
  const channelLines = CTA_CHANNEL_LINES(item.channels)
  return `
==================================================
CTA (Call-to-Action) — ต้องใส่ในบทความ
==================================================
Headline: ${item.headline}
Subtext: ${item.subtext}
ช่องทาง:
${channelLines}

INSTRUCTION: วาง CTA 3 จุด และทุกจุดต้องเขียนข้อความใหม่ให้ตรง pain point ของบทความนั้น (ห้ามใช้ headline/subtext ข้างบนแบบคำต่อคำซ้ำทุกจุด — ใช้เป็นวัตถุดิบ):
1. จุดที่ 1 หลังกล่อง Short Answer: ประโยคชวน 1 บรรทัดพร้อมลิงก์ช่องทางหลัก (ข้อความธรรมดา ไม่ใช่กล่อง)
2. จุดที่ 2 กลางบทความ: .content-cta แบบสั้น (headline + ปุ่มเดียว)
3. จุดที่ 3 ก่อน FAQ: .content-cta เต็ม (headline + subtext + ปุ่มครบทุกช่องทาง)
กติกา: ใช้โครง .content-cta จาก COMPONENT STANDARD เท่านั้น / URL → <a class="content-cta__button" href="..."> / phone → tel: / email → mailto: / ปุ่มแรก content-cta__button ปุ่มถัดไปเพิ่ม content-cta__button--secondary / ห้าม hard sell ห้ามใส่สีหรือ style เอง${item.mode === 'custom' ? '\nสีและกรอบของกล่อง CTA ระบบใส่ให้เอง ห้ามใส่ style' : ''}
`
}

// ข้อความ CTA แบนเนอร์ legacy 2 จุด — คงคำเดิมเป๊ะสำหรับโปรเจกต์เก่า (1 item mode=banner, perArticle=2)
function buildLegacyBannerBlock(item: CtaItem): string {
  const channelLines = CTA_CHANNEL_LINES(item.channels)
  const channelLine = item.channels.find(c => c.value)
    ? `1. จุดที่ 1 หลังกล่อง Short Answer: ประโยคชวน 1 บรรทัดพร้อมลิงก์ช่องทางหลัก (ข้อความธรรมดา ไม่ใช่กล่อง) — ใช้ข้อมูลจากหัวข้อ "ช่องทาง" ด้านบนเท่านั้น\n`
    : ''
  return `
==================================================
CTA (Call-to-Action) — โหมดแบนเนอร์รูป
==================================================
Headline: ${item.headline}
Subtext: ${item.subtext}
ช่องทาง:
${channelLines || '  (ไม่มี)'}

INSTRUCTION: โหมดนี้ CTA เป็นรูปแบนเนอร์ที่ระบบแทรกให้เองทีหลัง ห้ามวาดกล่อง .content-cta เอง และห้ามแต่งเบอร์โทร/LINE/อีเมล/ลิงก์ติดต่อเอง:
${channelLine}วาง marker <!-- CTA_BANNER --> บนบรรทัดของตัวเอง (ไม่มี tag ครอบ) เป๊ะ 2 ตำแหน่ง:
  - กลางบทความ (หลังหัวข้อ H2 ลำดับที่ 2 หรือ 3)
  - ก่อนหัวข้อ FAQ
`
}

// หลาย CTA / จุดจำนวนอื่นนอกเหนือ legacy — สร้างคำสั่งทีละจุด ใช้ item ที่ถูกสุ่มมาของจุดนั้น
function buildGenericCtaBlock(spots: CtaItem[]): string {
  const n = spots.length
  const lines: string[] = [
    '==================================================',
    `CTA (Call-to-Action) — ต้องใส่ในบทความ ${n} จุด (สุ่มเลือก CTA ที่ตั้งไว้)`,
    '==================================================',
  ]
  spots.forEach((item, i) => {
    const spotNum = i + 1
    const isLast = spotNum === n
    const posLabel = isLast
      ? 'ก่อนหัวข้อ FAQ หรือก่อนบทสรุปปิดท้าย'
      : spotNum === 1
        ? 'ช่วงต้นบทความ (หลังกล่อง Short Answer ถ้ามี)'
        : `กลางบทความ (ช่วงที่ ${spotNum - 1})`
    if (item.mode === 'banner') {
      const usableBanners = (item.banners ?? []).filter(b => b.imageUrl && b.href)
      if (!usableBanners.length) return
      lines.push(`จุดที่ ${spotNum} (${posLabel}): โหมดแบนเนอร์รูป — ห้ามวาดกล่อง .content-cta เอง ห้ามแต่งเบอร์โทร/LINE/อีเมล/ลิงก์ติดต่อเอง วาง marker <!-- CTA_BANNER:${spotNum} --> บนบรรทัดของตัวเอง (ไม่มี tag ครอบ)`)
    } else {
      const channelLines = CTA_CHANNEL_LINES(item.channels)
      lines.push(`จุดที่ ${spotNum} (${posLabel}): ใช้โครง .content-cta — Headline: "${item.headline}" / Subtext: "${item.subtext}" / ช่องทาง:\n${channelLines || '  (ไม่มี)'}\nเขียนข้อความใหม่ให้ตรง pain point ของบทความ ห้ามใช้ headline/subtext แบบคำต่อคำซ้ำทุกจุด — ใช้เป็นวัตถุดิบ${item.mode === 'custom' ? ` (class เพิ่ม content-cta--c-${item.id} ในกล่อง .content-cta ของจุดนี้ เช่น class="content-cta content-cta--c-${item.id}" — สีและกรอบระบบใส่ให้เอง ห้ามใส่ style)` : ''}`)
    }
  })
  lines.push('กติกา CTA แบบกล่อง: ใช้โครง .content-cta จาก COMPONENT STANDARD เท่านั้น / URL → <a class="content-cta__button" href="..."> / phone → tel: / email → mailto: / ปุ่มแรก content-cta__button ปุ่มถัดไปเพิ่ม content-cta__button--secondary / ห้าม hard sell ห้ามใส่สีหรือ style เอง')
  return lines.join('\n') + '\n'
}

/** สร้าง prompt block ของ CTA + รายการจุดที่ถูกสุ่มไว้ (ใช้ต่อตอนแทรกแบนเนอร์หลังบทความเขียนเสร็จ) */
function buildCtaBlock(cta: CtaSettings | null | undefined): { block: string; spots: CtaItem[] } {
  const normalized = normalizeCtaItems(cta)
  const hasUsable = normalized.enabled && normalized.items.some(
    it => it.channels.some(c => c.value) || (it.banners ?? []).some(b => b.imageUrl && b.href),
  )
  // ไม่มี CTA ที่ตั้งไว้จริง → สั่งห้ามโมเดลแต่งช่องทางติดต่อเอง (กันก๊อปเบอร์ตัวอย่างจาก COMPONENT STANDARD)
  if (!hasUsable) {
    return {
      spots: [],
      block: `
==================================================
CTA — โปรเจกต์นี้ยังไม่ได้ตั้งค่าช่องทางติดต่อ
==================================================
ห้ามใส่กล่อง .content-cta และห้ามใส่เบอร์โทร / LINE / อีเมล / ลิงก์ติดต่อใด ๆ ทั้งสิ้น
(เบอร์ในตัวอย่าง COMPONENT STANDARD เป็นเบอร์สมมติ ห้ามนำมาใช้เด็ดขาด)
`,
    }
  }

  const spots = pickCtaItemsForArticle(normalized.items, normalized.perArticle)
  // legacy = record รูปเดิมที่ไม่มี items[] เท่านั้น — บันทึกจาก UI ใหม่แล้ว (มี items[]) ต้องเคารพ perArticle ที่เลือก แม้ id ยังเป็น 'legacy'
  const isLegacySingleItem = !(Array.isArray(cta?.items) && cta!.items!.length > 0)
  // โปรเจกต์เก่า (CTA ชุดเดียว) — ใช้คำสั่งเดิมทุกตัวอักษร: แบนเนอร์ที่มีรูปใช้ได้ = 2 จุด, นอกนั้น = ปุ่ม 3 จุด (รวมโหมด banner ที่ยังไม่มีรูป เหมือนเดิม)
  if (isLegacySingleItem) {
    const legacy = normalized.items[0]
    const legacyHasBanner = legacy.mode === 'banner' && (legacy.banners ?? []).some(b => b.imageUrl && b.href)
    return legacyHasBanner
      ? { block: buildLegacyBannerBlock(legacy), spots: [legacy, legacy] }
      : { block: buildLegacyButtonsBlock(legacy), spots: [legacy, legacy, legacy] }
  }
  return { block: buildGenericCtaBlock(spots), spots }
}

function buildAuthorHtml(
  name: string, title: string, imageBase64: string,
  credentials: string[] = [], style: AuthorCardStyle = DEFAULT_AUTHOR_CARD_STYLE,
): string {
  return buildAuthorCardHtml({ name, title, image: imageBase64, credentials, style })
}

function buildArticlePrompt(opts: {
  keyword: string; title: string; language: string
  styleGuide: string; accentColor: string; theme: string
  colorTheme?: string; colorText?: string; colorBorder?: string; colorAccent?: string; colorBackground?: string
  elementStyles?: ArticleElementStyles | null
  typography?: { fontFamily?: string | null; fontSize?: string | null; lineHeight?: string | null; letterSpacing?: string | null; headingFont?: string | null; headingWeight?: string | null; paragraphMargin?: string | null } | null
  internalLinks: string; forbiddenWords: string
  websiteUrl: string; siteName: string; brandTone: string
  contentType: string; sampleArticle?: string
  /** Article Lab > บริบทโปรเจกต์ — ข้อเท็จจริงของธุรกิจที่บทความต้องอ้างอิงให้ถูก */
  projectContext?: string
  /** prompt block ของ CTA — สร้างไว้ล่วงหน้าจาก buildCtaBlock() (ต้องใช้ spots ต่อตอนแทรกแบนเนอร์ด้วย) */
  ctaBlock: string
  /** Mars Article Intent Skill — ว่าง '' = ไม่มีข้อมูล intent/ประเภทบทความ ไม่แนบอะไรเพิ่ม */
  intentSkillBlock?: string
  /** Mars Human Voice Skill — แนบทุกครั้งที่เขียน (อ่านรู้เรื่อง ได้ใจความ รวม title/meta) */
  humanVoiceBlock?: string
  /** Content Engine > ข้อจำกัด (buildRestrictionsBlock) — ว่าง '' = ไม่มีข้อจำกัด */
  restrictionsBlock?: string
  /** บรรทัดตรวจข้อจำกัดต่อท้าย Validator Pack (restrictionsValidatorNote) */
  restrictionsNote?: string
  // Prompt ทั้งหมดมาจาก Content Engine เท่านั้น (เรียงลำดับ 4 layers)
  // ห้ามสร้าง prompt เอง — ดู src/lib/content-engine-resolve.ts
  ce: {
    businessSkill?: string
    masterPrompt: string
    articleBrief?: string
    validatorPack?: string
  }
}) {
  const effectiveThemeColor = opts.colorTheme || opts.accentColor || '#2563eb'
  const effectiveTextColor = opts.colorText || '#1c1c1c'
  const effectiveBorderColor = opts.colorBorder || '#e2e8f0'
  const effectiveAccentColor = opts.colorAccent || opts.accentColor || '#16a34a'
  const effectiveBackgroundColor = opts.colorBackground || '#ffffff'
  // ภาษาบทความ 'en' (จาก resolveArticleLanguage: โหมดล็อกอังกฤษ หรือโหมดไทย+อังกฤษที่ title
  // เป็นอังกฤษล้วน) — สลับ META instructions ที่ hardcode ภาษาไทยไว้เป็นภาษาอังกฤษ; HTML output requirement ไม่แตะ
  const isEnglish = opts.language === 'en'

  // Typography ไม่ส่งเข้า prompt แล้ว — ระบบใส่ให้เองผ่าน buildArticleCss
  // แต่ "ธีม/ฟอนต์/สี" ที่ทีมเลือกในหน้า Article Lab ต้องมีผลกับวิธีเขียน
  // (คำสั่งเจ้าของ 2026-09-11) — ดู buildBrandIdentityBlock ใน src/lib/articleTheme.ts
  const brandBlock = buildBrandIdentityBlock({
    theme: opts.theme,
    elements: opts.elementStyles,
    themeColor: effectiveThemeColor,
    accentColor: effectiveAccentColor,
    backgroundColor: effectiveBackgroundColor,
  })

  const siteBlock = `
==================================================
SITE CONFIG
==================================================
Site Name: ${opts.siteName || 'ไม่ระบุ'}
Website URL: ${opts.websiteUrl || 'ไม่ระบุ'}
Brand Tone: ${opts.brandTone || 'professional, helpful, practical'}
Language: ${opts.language || 'th'}${isEnglish ? '\nWRITE THE ENTIRE ARTICLE BODY IN ENGLISH — title, headings, paragraphs, FAQ, everything (no Thai text anywhere in the output).' : ''}
Content Type: ${opts.contentType || 'seo_article'}
หัวข้อ (H1): ${opts.title}
Keyword หลัก: ${opts.keyword}
Theme: ${opts.theme || 'professional'}

COLOR SYSTEM (ข้อมูลประกอบเท่านั้น — ระบบใส่สีทั้งหมดให้เองผ่าน CSS กลางหลังเขียนเสร็จ
ห้ามใส่ style attribute หรือแท็ก <style> ใด ๆ ในบทความ):
- Theme Color: ${effectiveThemeColor} · Text: ${effectiveTextColor} · Accent: ${effectiveAccentColor}
${MARS_COMPONENT_SPEC}
${brandBlock}
==================================================
SITE STYLE GUIDE
==================================================
${opts.styleGuide || '(ไม่มี — ใช้ tone และ color จาก SITE CONFIG ด้านบน)'}
${opts.projectContext?.trim() ? `
==================================================
PROJECT CONTEXT (ข้อเท็จจริงของธุรกิจนี้ — ห้ามเขียนขัดกับข้อมูลนี้)
==================================================
${opts.projectContext.trim()}
` : ''}
==================================================
INTERNAL LINKS
==================================================
${opts.internalLinks || '(ไม่มี)'}

==================================================
FORBIDDEN WORDS
==================================================
${opts.forbiddenWords || '(ไม่มี)'}

==================================================
SEO META BLOCK (REQUIRED — ระบบอ่านค่าเหล่านี้ไปใช้จริงตอน publish)
==================================================
ในส่วน CONVERT_CAKE_SEO_META comment block ให้ใส่ครบทั้ง 5 field นี้ (ห้ามขาด):
en_slug: [English URL slug, lowercase, hyphens only, ห้ามมีภาษาไทย เช่น "dental-implant-price-guide"]
${isEnglish ? `meta_title: [SEO title in English, ≤60 characters, includes the main keyword]
meta_description: [meta description in English, 120-155 characters, summarizes the article]
focus_keyword: ${opts.keyword}
cover_image_alt: [alt text in English for the cover image, ≤100 characters]

Do NOT include any field other than these 5 in the META block — the image prompt
comes from the Content Engine (Image Prompt), not from the article.` : `meta_title: [SEO title ภาษาไทย ≤60 ตัวอักษร มี keyword หลัก]
meta_description: [meta description ภาษาไทย 120-155 ตัวอักษร สรุปเนื้อหาบทความ]
focus_keyword: ${opts.keyword}
cover_image_alt: [alt text ภาษาไทยของภาพหน้าปก ≤100 ตัวอักษร]

ห้ามใส่ field อื่นนอกเหนือจากนี้ในบล็อก META — prompt ของภาพมาจาก Content Engine
(Image Prompt) ไม่ได้มาจากบทความ`}
`

  const sampleBlock = opts.sampleArticle
    ? `\n==================================================\nEXAMPLE ARTICLE (ใช้เป็น pattern สำหรับโปรเจคนี้ — ทำตาม structure, tone, style ทุกอย่าง)\n==================================================\n${sampleForPrompt(opts.sampleArticle).slice(0, 6000)}\n\n--- END OF EXAMPLE ---\n`
    : ''

  const intentSkillBlock = opts.intentSkillBlock?.trim() ? `\n${opts.intentSkillBlock.trim()}\n` : ''
  const humanVoiceBlock = opts.humanVoiceBlock?.trim() ? `\n${opts.humanVoiceBlock.trim()}\n` : ''

  // ── ประกอบตามลำดับ Content Engine: Business Skill → Master Prompt →
  //    Article Brief → (ข้อมูลโปรเจกต์/CTA/ตัวอย่าง) → Validator Pack ──
  const businessSkillBlock = opts.ce.businessSkill
    ? `==================================================
LAYER 1: BUSINESS SKILL (ความรู้เฉพาะของลูกค้ารายนี้ — ยึดเป็นข้อเท็จจริง ห้ามแต่งเพิ่ม)
==================================================
${opts.ce.businessSkill}
`
    : ''

  const articleBriefBlock = opts.ce.articleBrief
    ? `==================================================
LAYER 3: ARTICLE BRIEF TEMPLATE (โครง brief ของบทความ)
==================================================
${opts.ce.articleBrief}
`
    : ''

  const validatorBlock = opts.ce.validatorPack
    ? `==================================================
LAYER 4: VALIDATOR PACK (ตรวจก่อนส่งงาน — ข้อ BLOCKING ไม่ผ่านห้าม output)
==================================================
${opts.ce.validatorPack}
${opts.restrictionsNote ? `${opts.restrictionsNote}\n` : ''}`
    : ''

  // ข้อจำกัดของลูกค้าอยู่ก่อน Validator Pack — ตัวตรวจท้ายสุดต้องเห็นข้อจำกัดแล้ว
  const restrictionsBlock = opts.restrictionsBlock?.trim()
    ? `==================================================
${opts.restrictionsBlock.trim()}
==================================================
`
    : ''

  const voiceLine = voiceProfilePrecedenceLine(opts.ce.masterPrompt)

  return `${businessSkillBlock}
==================================================
LAYER 2: MASTER PROMPT
==================================================
${opts.ce.masterPrompt}

${articleBriefBlock}
${siteBlock}
${opts.ctaBlock}
${sampleBlock}
${intentSkillBlock}
${humanVoiceBlock}
${restrictionsBlock}
${validatorBlock}${voiceLine ? '\n' + voiceLine : ''}
---
OUTPUT: ส่ง HTML ชุดเดียวเท่านั้น ไม่มีคำอธิบาย ไม่มี Markdown ไม่มี diagnostic text
เริ่มด้วย <!-- CONVERT_CAKE_SEO_META หรือ <script type="application/ld+json">
ห้ามมีแท็ก <style> และห้ามมี style attribute ในทุก element
ผลลัพธ์ต้องเป็นเอกสาร HTML เดียว (single HTML document) เสมอ ห้ามเป็นข้อความล้วนหรือ Markdown เด็ดขาด
ต้องรองรับ JSON-LD schema ครบ Article + BreadcrumbList + FAQPage (เมื่อบทความมี FAQ) และ breadcrumb markup
(schema ชุดจริงระบบ generate ให้เองหลังบทความเสร็จ — ห้ามเขียน schema เองในผลลัพธ์)
`
}


// Call Gemini image generation directly (no internal HTTP — bypasses auth middleware)
// กันขั้นตอนสร้างรูปแขวนไม่จบ — ถ้าเกิน timeout ให้ทิ้งรูปแล้วไปต่อ
// (เดิมไม่มี timeout: Vertex ค้าง → stream ค้าง → โดน maxDuration ฆ่า → บทความค้างสถานะ WRITING)
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms)),
  ])
}

// ปกต้องเรียก vision เพิ่ม (Art Director + อ่านข้อความแบรนด์จากภาพอ้างอิง) — 75s เดิมสั้นไป ปกจึงหลุดบ่อย
// แต่ต้องไม่ล้น maxDuration: แต่ละรอบใช้เวลาเท่าที่เหลือก่อนเส้นตาย (ดู imageDeadlineAt)
const IMAGE_TIMEOUT_MS = 120_000
/** เวลาที่ต้องเหลือไว้หลังสร้างรูป (ฝังรูป + บันทึก DB + ส่ง stream) */
const IMAGE_TAIL_MS = 25_000
/** รอบที่เหลือเวลาน้อยกว่านี้ไม่ยิง (ยิงไปก็ไม่ทัน เสียเงินเปล่า) */
const IMAGE_MIN_ATTEMPT_MS = 30_000

async function generateGeminiImage(params: {
  keyword: string; title: string; type: 'cover' | 'mid'
  /** รูปประกอบแบบมีตัวหนังสือส่ง type 'cover' เหมือนปก — slot บอกว่าเป็นรูปประกอบ (โหมดยึดภาพอ้างอิงใช้กับปกเท่านั้น) */
  slot?: 'cover' | 'inline'
  client?: string
  siteName?: string; brandTone?: string; accentColor?: string
  themeColor?: string; backgroundColor?: string; textColor?: string
  imagePromptTemplate: string
  imageStyleGuide?: string
  coverSubtitle?: string
  coverBullets?: string[]
  /** Reference & Brand assets จาก Content Engine Image Prompt — ให้ภาพในบทความใช้ CI เดียวกับปกที่สั่งจากหน้า UI */
  imageAssets?: Parameters<typeof callGeminiImage>[0]['imageAssets']
  /** โมเดลรูปที่เลือกใน Content Engine > AI Model */
  model?: string
  /** ภาษาของข้อความบนปก — ตามภาษาบทความที่ resolve แล้ว */
  language?: 'th' | 'en'
  /** เส้นตายของ request (epoch ms) — ไม่ส่ง = ใช้ IMAGE_TIMEOUT_MS เต็มทุกรอบ */
  deadlineAt?: number
}): Promise<{ imageBase64: string; mimeType: string; costUsd: number; totalTokens: number }> {
  // cost of every attempt that came back with usage (an empty-image attempt is still billed)
  let spentCostUsd = 0
  let spentTokens = 0
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = params.deadlineAt ? params.deadlineAt - IMAGE_TAIL_MS - Date.now() : IMAGE_TIMEOUT_MS
    if (left < IMAGE_MIN_ATTEMPT_MS) {
      console.error(`[write] generateGeminiImage ${params.type} skipped attempt ${attempt + 1}: only ${Math.round(left / 1000)}s left before maxDuration`)
      break
    }
    try {
      const result = await withTimeout(callGeminiImage({
        client: params.client,
        keyword: params.keyword, title: params.title, type: params.type,
        slot: params.slot ?? 'cover',
        siteName: params.siteName ?? '', brandTone: params.brandTone ?? '',
        accentColor: params.accentColor ?? '',
        themeColor: params.themeColor ?? '', backgroundColor: params.backgroundColor ?? '', textColor: params.textColor ?? '',
        promptTemplate: params.imagePromptTemplate,
        imageStyleGuide: params.imageStyleGuide ?? '',
        coverSubtitle: params.coverSubtitle ?? '',
        coverBullets: params.coverBullets ?? [],
        imageAssets: params.imageAssets,
        model: params.model,
        language: params.language ?? 'th',
      }), Math.min(IMAGE_TIMEOUT_MS, left), `gemini-image-${params.type}`)
      spentCostUsd += result.costUsd ?? 0
      spentTokens += result.totalTokens ?? 0
      if (!result.imageBase64) {
        console.error(`[write] generateGeminiImage ${params.type} returned no image`)
        if (attempt === 0) { await new Promise(r => setTimeout(r, 3000)); continue }
      }
      return { imageBase64: result.imageBase64, mimeType: result.mimeType, costUsd: spentCostUsd, totalTokens: spentTokens }
    } catch (e) {
      console.error(`[write] generateGeminiImage ${params.type} attempt ${attempt + 1} error:`, e)
      if (attempt === 0) await new Promise(r => setTimeout(r, 3000))
    }
  }
  return { imageBase64: '', mimeType: 'image/webp', costUsd: spentCostUsd, totalTokens: spentTokens }
}

// AI ทั้งระบบวิ่งผ่าน OpenRouter — ตัวเขียนบทความใช้ OPENROUTER_MODEL_WRITER (gpt-5.6-sol)

// ── จำนวนรูปประกอบกลางบทความ — ตั้งใน Image Prompt layer ด้วยบรรทัด "จำนวนรูปประกอบ: N" ──
//  default 1 (พฤติกรรมเดิม), เลือกได้ 1-7 · บรรทัด directive ถูกตัดออกก่อนส่งเป็น brief ให้ตัววาดภาพ
const MID_IMAGE_DIRECTIVE = /^\s*จำนวนรูปประกอบ\s*[:：]\s*(\d+)\s*$/m

function parseMidImageCount(imagePromptTemplate: string): { count: number; cleanTemplate: string } {
  const m = imagePromptTemplate.match(MID_IMAGE_DIRECTIVE)
  if (!m) return { count: 1, cleanTemplate: imagePromptTemplate }
  const count = Math.min(7, Math.max(1, parseInt(m[1], 10) || 1))
  return { count, cleanTemplate: imagePromptTemplate.replace(MID_IMAGE_DIRECTIVE, '').trim() }
}

// นับจุดแทรกรูปที่มีจริงในบทความ (ท้ายย่อหน้าแรกใต้ H2, เลี่ยงหัวท้ายสุด)
// ใช้ cap จำนวนรูปก่อน generate — จะได้ไม่เสียค่ารูปที่ไม่มีที่ลง
function countMidImageSpots(html: string): number {
  const h2s = Array.from(html.matchAll(/<h2[\s>]/gi))
  let spots = 0
  for (const h of h2s) {
    const pEnd = html.indexOf('</p>', h.index!)
    if (pEnd !== -1 && pEnd - h.index! < 2000) spots++
  }
  return Math.max(1, spots - 1) // กันจุดท้ายสุด (FAQ/สรุป)
}

// กระจายรูปประกอบหลายรูปตามหัวข้อ H2 แบบเฉลี่ยระยะ (1 รูป = ตำแหน่งกลางแบบเดิม)
function injectMidImages(html: string, images: Array<{ imageBase64: string; mimeType: string }>, altText = ''): string {
  const usable = images.filter(im => im.imageBase64)
  if (!usable.length) return html
  if (usable.length === 1) return injectMidImage(html, usable[0].imageBase64, usable[0].mimeType, altText)

  const alt = (altText.trim() || 'รูปประกอบบทความ').replace(/"/g, '&quot;')
  const tag = (im: { imageBase64: string; mimeType: string }) =>
    `\n<figure class="content-figure">\n  <img src="data:${im.mimeType};base64,${im.imageBase64}" alt="${alt}" />\n</figure>\n`

  // จุดแทรก = ท้ายย่อหน้าแรกใต้ H2 ที่เลือกแบบเฉลี่ยระยะ (ข้าม H2 แรกกับ H2 ท้ายสุด เช่น FAQ/สรุป)
  const h2s = Array.from(html.matchAll(/<h2[\s>]/gi))
  const candidates: number[] = []
  for (const h of h2s) {
    const pEnd = html.indexOf('</p>', h.index! )
    if (pEnd !== -1 && pEnd - h.index! < 2000) candidates.push(pEnd + 4)
  }
  if (candidates.length < 2) {
    // โครงหัวข้อน้อยเกิน — ถอยไปวางแบบรูปเดียวตามลำดับ
    let out = html
    for (const im of usable) out = injectMidImage(out, im.imageBase64, im.mimeType, altText)
    return out
  }
  const usableSpots = candidates.slice(0, Math.max(2, candidates.length - 1)) // เลี่ยงท้ายบทความ
  const picks: number[] = []
  for (let i = 0; i < usable.length; i++) {
    const idx = Math.min(usableSpots.length - 1, Math.round(((i + 1) * usableSpots.length) / (usable.length + 1)))
    if (!picks.includes(usableSpots[idx])) picks.push(usableSpots[idx])
  }
  // แทรกจากท้ายไปหน้า กัน offset เลื่อน
  let out = html
  const ordered = picks.sort((a, b) => b - a)
  const imgs = [...usable].reverse()
  ordered.forEach((pos, i) => {
    const im = imgs[i % imgs.length]
    out = out.slice(0, pos) + tag(im) + out.slice(pos)
  })
  return out
}


// Inject mid-article image into the middle of the HTML body (never at the end)
function injectMidImage(html: string, imageBase64: string, mimeType: string, altText = ''): string {
  if (!imageBase64) return html

  // alt ต้องบรรยายภาพจริง ไม่ใช่คำกลาง ๆ — Validator ข้อ Image Alt Text ตรวจจุดนี้
  const alt = (altText.trim() || 'รูปประกอบบทความ').replace(/"/g, '&quot;')

  const imgTag = `\n<figure class="content-figure">
  <img src="data:${mimeType};base64,${imageBase64}" alt="${alt}" />
</figure>\n`

  // 1. If Claude left a <!-- MID_IMAGE --> marker, replace it
  if (html.includes('<!-- MID_IMAGE -->')) {
    return html.replace('<!-- MID_IMAGE -->', imgTag)
  }

  // 2. Find the midpoint by counting <h2> tags — inject after the 2nd <h2>
  const h2matches = Array.from(html.matchAll(/<h2[\s>]/gi))
  if (h2matches.length >= 2) {
    const insertAt = h2matches[1].index! + h2matches[1][0].length
    // Find the end of the paragraph/section after this H2
    const afterH2 = html.indexOf('</p>', insertAt)
    if (afterH2 !== -1 && afterH2 - insertAt < 1500) {
      return html.slice(0, afterH2 + 4) + imgTag + html.slice(afterH2 + 4)
    }
  }

  // 3. Fallback: inject at 40–50% of content length (never at the end)
  const safeEnd = Math.floor(html.length * 0.55)
  const safeStart = Math.floor(html.length * 0.35)
  // Find a </p> tag near the midpoint
  const midIdx = Math.floor((safeStart + safeEnd) / 2)
  const pEnd = html.lastIndexOf('</p>', midIdx)
  if (pEnd > safeStart) {
    return html.slice(0, pEnd + 4) + imgTag + html.slice(pEnd + 4)
  }

  // 4. Last resort: insert before the last 3 block elements
  const lastH2 = html.lastIndexOf('<h2')
  if (lastH2 > 0) {
    // find </p> or </ul> before last H2
    const beforeLast = html.lastIndexOf('</p>', lastH2)
    if (beforeLast > 0) {
      return html.slice(0, beforeLast + 4) + imgTag + html.slice(beforeLast + 4)
    }
  }

  return html
}

// sanitise href ของแบนเนอร์ CTA ก่อนแปะลง HTML จริง — กัน javascript: หรือ scheme แปลก ๆ หลุดมาจากฟอร์ม
function sanitizeCtaHref(href: string): string {
  const v = (href || '').trim()
  if (/^(https?:|tel:|mailto:|line:|sms:)/i.test(v)) return v
  return '#'
}

function ctaBannerTag(banner: CtaBanner): string {
  const href = sanitizeCtaHref(banner.href)
  const alt = (banner.alt?.trim() || 'ติดต่อเรา').replace(/"/g, '&quot;')
  return `<a class="content-cta content-cta--banner" href="${href}" target="_blank" rel="noopener"><img src="${banner.imageUrl}" alt="${alt}"></a>`
}

// แทรกแบนเนอร์ CTA (โหมด banner) แทน marker ที่โมเดลวางไว้ — รองรับทั้ง 2 รูปแบบ:
// - <!-- CTA_BANNER:n --> (ของใหม่ — หลาย CTA, n = ลำดับจุดตาม spots ที่สุ่มไว้ ใช้ item ของจุดนั้น)
// - <!-- CTA_BANNER --> ไม่มีเลข (ของเดิม — โปรเจกต์เก่า 1 item โหมด banner, ใช้ item เดียวกันทุกจุด)
// ถ้าโมเดลไม่วาง marker ของเดิมมาเลย ระบบหาจุดแทรกเองแบบเดียวกับ injectMidImage (พฤติกรรมเดิม)
function injectCtaBanner(html: string, spots: CtaItem[]): string {
  let out = html

  // ── marker แบบใหม่: <!-- CTA_BANNER:n --> — แทนที่ตาม item ของจุดนั้นโดยตรง ──
  out = out.replace(/<!--\s*CTA_BANNER:(\d+)\s*-->/gi, (_m, numStr: string) => {
    const idx = parseInt(numStr, 10) - 1
    const item = spots[idx]
    const usable = (item?.banners ?? []).filter(b => b.imageUrl && b.href)
    if (!usable.length) return ''
    const banner = usable.length === 1 ? usable[0] : usable[Math.floor(Math.random() * usable.length)]
    return ctaBannerTag(banner)
  })

  // ── marker แบบเดิม: <!-- CTA_BANNER --> ไม่มีเลข ──
  const legacyItem = spots.find(s => s.mode === 'banner') ?? null
  const legacyUsable = (legacyItem?.banners ?? []).filter(b => b.imageUrl && b.href)
  if (!legacyUsable.length) {
    // ไม่มีแบนเนอร์ใช้ได้จริง — ลบ marker ที่หลงเหลือทิ้ง กันโผล่เป็นคอมเมนต์ในหน้าเว็บ
    return out.replace(/<!--\s*CTA_BANNER\s*-->/gi, '')
  }
  // 1 รูป = ใช้รูปนั้นทุกจุด / หลายรูป = สุ่ม 1 รูปต่อบทความ ใช้ตัวเดียวกันทุกจุด
  const banner = legacyUsable.length === 1 ? legacyUsable[0] : legacyUsable[Math.floor(Math.random() * legacyUsable.length)]
  const tag = ctaBannerTag(banner)

  const MARKER = /<!--\s*CTA_BANNER\s*-->/gi
  if (MARKER.test(out)) {
    MARKER.lastIndex = 0
    return out.replace(MARKER, tag)
  }

  // โมเดลไม่ได้วาง marker มา — แทรกเองก่อน FAQ และกลางบทความ (เหมือน injectMidImage)
  const faqMatch = out.match(/<h2[^>]*\bid=["']faq["'][^>]*>/i)
  const faqIdx = faqMatch ? out.indexOf(faqMatch[0]) : out.lastIndexOf('<h2')
  if (faqIdx > 0) {
    out = out.slice(0, faqIdx) + `\n${tag}\n` + out.slice(faqIdx)
  }
  const h2matches = Array.from(out.matchAll(/<h2[\s>]/gi))
  if (h2matches.length >= 2) {
    const insertAt = h2matches[1].index! + h2matches[1][0].length
    const afterH2 = out.indexOf('</p>', insertAt)
    if (afterH2 !== -1 && afterH2 - insertAt < 1500) {
      out = out.slice(0, afterH2 + 4) + `\n${tag}\n` + out.slice(afterH2 + 4)
    }
  }
  return out
}

function extractEnSlugFromHtml(html: string): string {
  const blockMatch = html.match(/<!--\s*CONVERT_CAKE_SEO_META([\s\S]*?)-->/i)
  const block = blockMatch?.[1] ?? ''
  const m = block.match(/en_slug\s*[:=]\s*([^\n]+)/i)
  let slug = m?.[1]?.trim().replace(/^["']|["']$/g, '') ?? ''
  return slug.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80)
}

function extractMetaDescFromHtml(html: string): string {
  const blockMatch = html.match(/<!--\s*CONVERT_CAKE_SEO_META([\s\S]*?)-->/i)
  const block = blockMatch?.[1] ?? ''
  const m = block.match(/meta_description\s*[:=]\s*([^\n]+)/i)
  if (m?.[1]) return m[1].trim().replace(/^["']|["']$/g, '').slice(0, 160)
  const tag = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i)
           ?? html.match(/<meta\s+content=["']([^"']+)["']\s+name=["']description["']/i)
  return tag?.[1]?.trim().slice(0, 160) ?? ''
}

async function saveArticleHtml(opts: {
  orgId: string; userId: string; projectId: string; keyword: string; title: string; html: string; keywordId?: string
  /** ปกที่สร้างในรอบนี้ (data URI) — ไม่ส่ง = ไม่แตะ Article.coverImageUrl */
  coverImageUrl?: string
}) {
  if (!opts.projectId || !opts.html) return
  try {
    const enSlug      = extractEnSlugFromHtml(opts.html)
    const metaDesc    = extractMetaDescFromHtml(opts.html)
    // ชื่อซ้ำหลายแถว: เลือกแถวล่าสุดเสมอ ให้ตรงกับ by-title/push (ไม่งั้นเขียนลงแถวหนึ่ง อ่านอีกแถว)
    const existing = await prisma.article.findFirst({
      where: { projectId: opts.projectId, title: opts.title, project: { organizationId: opts.orgId } },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, slug: true, wordpressUrl: true },
    })
    // Always have a non-empty slug (DB requires NOT NULL)
    const safeSlug = enSlug || `article-${Date.now()}`
    if (existing) {
      await prisma.article.update({
        where: { id: existing.id },
        data: {
          htmlContent: opts.html,
          status: 'REVIEW',
          ...(opts.coverImageUrl && { coverImageUrl: opts.coverImageUrl }),
          // บทความที่ push แล้ว (มี URL) คง slug เดิม — ไม่ให้ URL บนเว็บไม่ตรงกับในระบบ
          ...(enSlug && !(existing.wordpressUrl && existing.slug) && { slug: enSlug }),
          ...(metaDesc && { metaDescription: metaDesc }),
          ...(opts.keywordId && { keywordId: opts.keywordId }),
        },
      })
    } else {
      await prisma.article.create({
        data: {
          projectId:   opts.projectId,
          title:       opts.title,
          slug:        safeSlug,
          htmlContent: opts.html,
          status:      'REVIEW',
          createdById: opts.userId,
          ...(opts.coverImageUrl && { coverImageUrl: opts.coverImageUrl }),
          ...(metaDesc && { metaDescription: metaDesc }),
          ...(opts.keywordId && { keywordId: opts.keywordId }),
        },
      })
    }
  } catch (e) { console.log('[saveArticleHtml] error:', e) }
}

export async function POST(req: NextRequest) {
  const session = await getSession()
  const orgId  = session?.user?.organizationId ?? ''
  const userId = session?.user?.id ?? ''

  const body = await req.json()
  const {
    keyword, title,
    contentType = 'seo_article',
    styleGuide = '',
    internalLinks: rawInternalLinks = '',
    linksPerArticle: linksPerArticleBody = null,
    forbiddenWords: rawForbiddenWords = '',
    websiteUrl = '',
    siteName = '',
    brandTone = '',
    language: languageFromBody = 'th',
    language_mode: languageModeFromBody = null,
    accentColor = '#2563eb',
    theme = 'professional',
    colorTheme = '',
    colorText = '',
    colorBorder = '',
    colorAccent = '',
    colorBackground = '',
    elementStyles: elementStylesBody = null,
    typography = null,
    sampleArticle = '',
    stream: doStream = false,
    projectId = '',
    articleId = '',
    keywordId = '',
    adjustNote = '',
    cta: ctaFromBody = null,
    // Mars Article Intent Skill — ผู้เรียกส่งตรง ๆ ได้ ถ้าไม่ส่งจะดึงจาก Keyword (keywordId) ด้านล่าง
    intent: intentFromBody = '',
    articleType: articleTypeFromBody = '',
    funnelStage: funnelStageFromBody = '',
  } = body
  // โหมดภาษา: ผู้เรียกส่งมาได้ตรง ๆ ถ้าไม่ส่งจะเติมจาก pushPrefs ของโปรเจกต์ด้านล่าง
  let language: string = languageFromBody
  let language_mode: string | null = languageModeFromBody

  // ดึง CTA + ผู้เขียน + ค่า Article Lab ของโปรเจกต์จาก DB
  let cta = ctaFromBody
  let resolvedAuthorName = ''
  let resolvedAuthorTitle = ''
  let resolvedAuthorImage = ''
  let resolvedAuthorGender: string = 'none'
  let resolvedAuthorCredentials: string[] = []
  // สไตล์การ์ดผู้เขียน — ไม่ได้ตั้งใน Article Lab = ค่า default ของระบบ
  let resolvedAuthorCardStyle: AuthorCardStyle = DEFAULT_AUTHOR_CARD_STYLE
  let _dbProj: Record<string, unknown> | null = null
  if (projectId && orgId) {
    try {
      const proj = await (prisma.project as any).findFirst({
        where: { id: projectId, organizationId: orgId },
        // ค่าจาก Article Lab ทั้งหมดที่ prompt ใช้ — ดึงมาเป็น fallback ให้ผู้เรียกที่ส่งมาแค่ projectId
        // (writingPrompt ไม่ได้ select เพราะเลิกใช้แล้ว — prompt มาจาก Content Engine เท่านั้น)
        select: {
          ctaSetting: true, authorEnabled: true, authorName: true, authorTitle: true, authorImage: true, authors: true,
          styleGuide: true, internalLinks: true, linksPerArticle: true,
          forbiddenWords: true, sampleArticle: true, projectContext: true,
          brandTone: true, website: true, name: true, clientName: true, imageStyleGuide: true,
        themeColors: true, accentColor: true, articleTheme: true, businessType: true,
          pushPrefs: true, language: true,
        },
      })
      // ภาษาโปรเจกต์อ่านจาก DB เป็นหลัก — ผู้เรียกที่ไม่ส่ง language มา (default 'th') ต้องไม่ทำให้โปรเจกต์ en เขียนไทย
      if (proj?.language) language = proj.language
      // โหมดภาษาที่ตั้งไว้ในโปรเจกต์ (LanguageModeSelect) — ใช้เมื่อผู้เรียกไม่ส่ง language_mode มาเอง
      if (!language_mode && proj?.pushPrefs) {
        language_mode = readLanguagePrefs(proj.pushPrefs, language).keywordMode
      }
      if (!cta && proj?.ctaSetting) {
        const parsed = JSON.parse(proj.ctaSetting)
        if (parsed?.enabled) cta = parsed
      }
      if (proj?.authorEnabled) {
        // Try assignedAuthorId from article first, fallback to first author, fallback to legacy fields
        let pickedAuthor: { name: string; title: string; image: string; gender: string; credentials?: string[] } | null = null
        if (articleId) {
          try {
            const art = await (prisma.article as any).findUnique({ where: { id: articleId }, select: { assignedAuthorId: true } })
            if (art?.assignedAuthorId && proj?.authors) {
              const authorsList = JSON.parse(proj.authors || '[]')
              pickedAuthor = authorsList.find((a: { id: string }) => a.id === art.assignedAuthorId) ?? null
            }
          } catch { /* non-fatal */ }
        }
        if (!pickedAuthor && proj?.authors) {
          const authorsList = JSON.parse(proj.authors || '[]')
          if (authorsList.length > 0) {
            // ไม่มี assignedAuthorId ตัดสิน — เลือกตาม authorPick ('first' เดิม / 'random' สุ่มแบบคงที่ต่อบทความ)
            let projAuthorPick: ArticleAuthorPick = 'first'
            try { projAuthorPick = readArticleAuthorPick(JSON.parse(proj?.themeColors || '{}')?.authorPick) } catch { /* ค่าเสีย — ใช้ default */ }
            const authorSeed = articleId || keyword
            pickedAuthor = authorsList[pickAuthorIndex(authorsList.length, projAuthorPick, authorSeed)]
          }
        }
        if (pickedAuthor) {
          resolvedAuthorName = pickedAuthor.name ?? ''
          resolvedAuthorTitle = pickedAuthor.title ?? ''
          resolvedAuthorImage = pickedAuthor.image ?? ''
          resolvedAuthorGender = pickedAuthor.gender ?? 'none'
          resolvedAuthorCredentials = Array.isArray(pickedAuthor.credentials) ? pickedAuthor.credentials : []
        } else {
          resolvedAuthorName = proj?.authorName ?? ''
          resolvedAuthorTitle = proj?.authorTitle ?? ''
          resolvedAuthorImage = proj?.authorImage ?? ''
        }
      }
      _dbProj = proj ?? null
    } catch { /* non-fatal */ }
  }
  // SOP §3: ป้ายกำกับทุก call ของ request นี้เป็น mars_<client>_<action>
  const orClient = clientSlugFromProject({
    id: projectId || null,
    name: (_dbProj as { name?: string | null } | null)?.name ?? null,
    clientName: (_dbProj as { clientName?: string | null } | null)?.clientName ?? null,
  })
  // หน้า Settings > Prompts ถูกลบทิ้งแล้ว (2026-08-10) พร้อม override จาก
  // project.writingPrompt / org.studioPrompt — prompt มาจาก Content Engine เท่านั้น
  // ส่วนค่าเฉพาะโปรเจกต์ (style, forbidden words, บริบท ฯลฯ) มาจาก Article Lab

  // ค่าจาก Article Lab: body ชนะ DB เสมอ (ผู้เรียกอาจ override รายครั้ง)
  // แต่ถ้า body ไม่ส่งมา ต้องดึงจาก DB ไม่ใช่ปล่อยว่าง — ไม่งั้นค่าที่ทีมตั้งไว้ถูกทิ้งเงียบ ๆ
  let resolvedStyleGuide = styleGuide
  let resolvedLinksPerArticleRaw: string = linksPerArticleBody != null ? String(linksPerArticleBody) : '3'
  let resolvedRawInternalLinks = rawInternalLinks
  let resolvedForbiddenWordsRaw = rawForbiddenWords
  let resolvedSampleArticle = sampleArticle
  let resolvedProjectContext = ''
  let resolvedBrandTone = brandTone
  let resolvedWebsiteUrl = websiteUrl
  let resolvedSiteName = siteName
  let resolvedImageStyleGuide = ''
  // ชุดสีของ client (Article Lab > Article Colors) — ตั้งครั้งเดียวใช้กับทุกบทความของเว็บนั้น
  let resolvedColorTheme = colorTheme
  let resolvedColorText = colorText
  let resolvedColorBorder = colorBorder
  let resolvedColorAccent = colorAccent
  let resolvedColorBackground = colorBackground
  let resolvedAccentColor = accentColor
  let resolvedTheme = theme
  let resolvedElementStyles: ArticleElementStyles | null = elementStylesBody
  // โหมดสไตล์ของ client: 'embed' = แนบ <style> ในบทความ (default) / 'clean' = HTML ล้วน
  let resolvedStyleMode: ArticleStyleMode = 'embed'
  // ตั้งค่ารูปภาพ (ปก/รูปประกอบ มี-ไม่มีตัวหนังสือ/จำนวน) — default = พฤติกรรมเดิม, override จาก
  // Project.themeColors.imageSettings (โปรเจกต์) หรือ AppSetting STUDIO_ARTICLE_SETTINGS_KEY (Studio)
  let imageSettings: ArticleImageSettings = readArticleImageSettings(undefined)
  if (_dbProj) {
    const dbP = _dbProj as {
      styleGuide?: string | null; internalLinks?: string | null; linksPerArticle?: number | string | null
      forbiddenWords?: string | null; sampleArticle?: string | null; projectContext?: string | null
      brandTone?: string | null; website?: string | null; name?: string | null; clientName?: string | null
      imageStyleGuide?: string | null; themeColors?: string | null; accentColor?: string | null; articleTheme?: string | null
    }
    let projColors: Record<string, string> = {}
    try { projColors = JSON.parse(dbP?.themeColors || '{}') } catch { /* ค่าเสีย — ใช้ default */ }
    imageSettings = readArticleImageSettings((projColors as Record<string, unknown>).imageSettings)
    if (!resolvedColorTheme && projColors.theme) resolvedColorTheme = projColors.theme
    if (!resolvedColorText && projColors.text) resolvedColorText = projColors.text
    if (!resolvedColorBorder && projColors.border) resolvedColorBorder = projColors.border
    if (!resolvedColorAccent && projColors.accent) resolvedColorAccent = projColors.accent
    if (!resolvedColorBackground && projColors.background) resolvedColorBackground = projColors.background
    if (!resolvedElementStyles && projColors.elements && typeof projColors.elements === 'object') {
      resolvedElementStyles = projColors.elements as unknown as ArticleElementStyles
    }
    // สีที่ปรับในหน้า Article Lab ต้องมีผลกับภาพปกด้วย — ถ้าลูกค้าปรับเฉพาะสี element
    // (H1 / เนื้อความ / ลิงก์) ไม่ได้แตะสีระดับธีม ให้ใช้สีของ element เป็นชุดสีของภาพแทน
    const labPalette = resolveImagePalette(dbP?.themeColors, dbP?.accentColor)
    if (!resolvedColorTheme) resolvedColorTheme = labPalette.themeColor
    if (!resolvedColorText) resolvedColorText = labPalette.textColor
    if (!resolvedColorAccent) resolvedColorAccent = labPalette.accentColor
    if (!resolvedColorBackground) resolvedColorBackground = labPalette.backgroundColor
    resolvedStyleMode = projectThemeToUpload(dbP?.themeColors, dbP?.accentColor).styleMode
    if ((projColors as Record<string, unknown>).authorCard) {
      resolvedAuthorCardStyle = normalizeAuthorCardStyle((projColors as Record<string, unknown>).authorCard)
    }
    // accentColor/theme ใน body มี default — ใช้ค่าโปรเจกต์เมื่อผู้เรียกไม่ได้ตั้งใจส่งมา
    if (accentColor === '#2563eb' && dbP?.accentColor) resolvedAccentColor = dbP.accentColor
    if (theme === 'professional' && dbP?.articleTheme) resolvedTheme = dbP.articleTheme
    if (!resolvedStyleGuide && dbP?.styleGuide) resolvedStyleGuide = dbP.styleGuide
    if (!rawInternalLinks || rawInternalLinks === '[]') resolvedRawInternalLinks = dbP?.internalLinks ?? '[]'
    if (linksPerArticleBody == null && dbP?.linksPerArticle != null) resolvedLinksPerArticleRaw = String(dbP.linksPerArticle)
    if (!resolvedForbiddenWordsRaw || resolvedForbiddenWordsRaw === '[]') resolvedForbiddenWordsRaw = dbP?.forbiddenWords ?? ''
    if (!resolvedSampleArticle && dbP?.sampleArticle) resolvedSampleArticle = dbP.sampleArticle
    if (dbP?.projectContext) resolvedProjectContext = dbP.projectContext
    if (!resolvedBrandTone && dbP?.brandTone) resolvedBrandTone = dbP.brandTone
    if (!resolvedWebsiteUrl && dbP?.website) resolvedWebsiteUrl = dbP.website
    if (!resolvedSiteName) resolvedSiteName = dbP?.clientName || dbP?.name || ''
    if (dbP?.imageStyleGuide) resolvedImageStyleGuide = dbP.imageStyleGuide
  }
  // Studio (ไม่ผูก client): ใช้ธีมของ Content Studio ที่ตั้งไว้ใน AppSetting
  if (!projectId && orgId) {
    try {
      const row = await prisma.appSetting.findUnique({ where: { key: 'studio_article_theme' } })
      if (row) {
        const st = JSON.parse(row.value) as Record<string, unknown>
        if (!resolvedColorTheme && typeof st.theme === 'string') resolvedColorTheme = st.theme
        if (!resolvedColorText && typeof st.text === 'string') resolvedColorText = st.text
        if (!resolvedColorBorder && typeof st.border === 'string') resolvedColorBorder = st.border
        if (!resolvedColorAccent && typeof st.accent === 'string') resolvedColorAccent = st.accent
        if (!resolvedColorBackground && typeof st.background === 'string') resolvedColorBackground = st.background
        if (!resolvedElementStyles && st.elements && typeof st.elements === 'object') {
          resolvedElementStyles = st.elements as ArticleElementStyles
        }
        if (st.styleMode === 'clean') resolvedStyleMode = 'clean'
      }
    } catch { /* ไม่มีธีม studio — ใช้ default */ }

    // ตั้งค่ารูปภาพ / CTA / Author Box ของ Content Studio (คนละ key กับธีมสี ด้านบน — ดู article-settings.ts)
    try {
      const settingsRow = await prisma.appSetting.findUnique({ where: { key: STUDIO_ARTICLE_SETTINGS_KEY } })
      if (settingsRow) {
        let parsedSettings: unknown = null
        try { parsedSettings = JSON.parse(settingsRow.value) } catch { /* ค่าเสีย — ใช้ default */ }
        const studioSettings = readStudioArticleSettings(parsedSettings)
        imageSettings = studioSettings.images
        // CTA: body ส่งมาแล้วชนะเสมอ — ไม่ส่งมาค่อยใช้ของ studio ที่ตั้งไว้
        if (!cta && studioSettings.cta.enabled) cta = studioSettings.cta
        // Author Box: enable ไว้ที่หน้าตั้งค่า studio → เลือกคนเขียนให้อัตโนมัติ (เหมือน Upload Article)
        if (studioSettings.author.enabled) {
          const picked = pickAuthorForArticle(studioSettings.author, articleId || keyword)
          if (picked) {
            resolvedAuthorName = picked.name
            resolvedAuthorTitle = picked.title
            resolvedAuthorImage = picked.image ?? ''
            resolvedAuthorCredentials = picked.credentials
            resolvedAuthorCardStyle = normalizeAuthorCardStyle(studioSettings.author.style)
          }
        }
      }
    } catch { /* ไม่มีค่าตั้งไว้ — ใช้ default */ }
  }

  // Parse "3" or "3-10" range into min/max, pick a count deterministically
  function parseLinksRange(raw: string): { min: number; max: number } {
    const m = raw.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/)
    if (!m) return { min: 3, max: 3 }
    const a = parseInt(m[1]); const b = m[2] ? parseInt(m[2]) : a
    return { min: Math.min(a, b), max: Math.max(a, b) }
  }
  const { min: lpaMin, max: lpaMax } = parseLinksRange(resolvedLinksPerArticleRaw)
  const resolvedLinksPerArticle = lpaMax === lpaMin ? lpaMin : lpaMin + (Math.abs(keyword.charCodeAt(0) ?? 0) % (lpaMax - lpaMin + 1))
  const lpaDisplay = lpaMax === lpaMin ? String(lpaMin) : `${lpaMin}-${lpaMax}`

  // Parse internalLinks JSON array → readable lines (sample linksPerArticle from list)
  let internalLinks = ''
  try {
    const parsed = typeof resolvedRawInternalLinks === 'string' ? JSON.parse(resolvedRawInternalLinks || '[]') : resolvedRawInternalLinks
    if (Array.isArray(parsed) && parsed.length > 0) {
      // เลือกเฉพาะลิงก์ที่หัวข้อตรงกับ keyword/title (เดิมสุ่มจากทั้งรายการ ทำให้ลิงก์ไม่ตรงเรื่อง — แจ้ง 2026-10-22)
      // ตัดคู่ที่ anchor = keyword หลัก/ชื่อบทความเอง ไม่ให้ลิงก์ keyword หลักไปหน้าอื่น
      const own = new Set([keyword, title].map((k) => String(k || '').trim().toLowerCase()).filter(Boolean))
      const clean = (parsed as { keyword?: string; url?: string }[])
        .filter((l) => l?.url?.trim() && l?.keyword?.trim() && !own.has(l.keyword.trim().toLowerCase()))
        .map((l) => ({ keyword: String(l.keyword).trim(), url: String(l.url).trim() }))
      const sampled = rankLinksByTopic(clean, { keyword, title }).slice(0, resolvedLinksPerArticle)
      if (sampled.length > 0) {
        internalLinks = `ใส่ internal link ไม่เกิน ${lpaDisplay} links จากรายการต่อไปนี้ (คัดมาเฉพาะหน้าที่ตรงหัวข้อแล้ว):\n`
          + sampled.map((l) => `- anchor: "${l.keyword}" → url: ${l.url}`).join('\n')
          + '\n\nกฎ Internal Link:'
          + '\n- ข้อความใน <a> ต้องเป็น anchor ตามที่ให้ไว้คำต่อคำ ห้ามเปลี่ยน ห้ามย่อ ห้ามเติมคำ และห้ามสลับ url ข้ามคู่'
          + '\n- วางลิงก์เฉพาะในประโยคที่พูดถึงเรื่องของ anchor นั้นจริง ๆ ถ้าไม่มีจุดที่เข้ากันได้อย่างเป็นธรรมชาติ ให้ข้ามลิงก์นั้นไป ดีกว่ายัดผิดบริบท'
          + `\n- ห้ามทำ "${keyword}" (keyword หลักของบทความนี้) เป็นลิงก์ไปหน้าอื่น · ห้ามสร้าง URL เองนอกรายการ`
      } else {
        internalLinks = `(ไม่มีหน้าที่ตรงหัวข้อ — ห้ามใส่ internal link และห้ามสร้าง URL เอง)`
      }
    }
  } catch { internalLinks = resolvedRawInternalLinks }

  // Parse forbiddenWords JSON array → readable list
  let forbiddenWords = ''
  try {
    const parsed = typeof resolvedForbiddenWordsRaw === 'string' ? JSON.parse(resolvedForbiddenWordsRaw || '[]') : resolvedForbiddenWordsRaw
    if (Array.isArray(parsed)) forbiddenWords = parsed.join(', ')
    else forbiddenWords = resolvedForbiddenWordsRaw
  } catch { forbiddenWords = resolvedForbiddenWordsRaw }

  if (!keyword || !title) {
    return NextResponse.json({ error: 'keyword and title are required' }, { status: 400 })
  }
  if (!process.env.OPENROUTER_API_KEY) {
    return NextResponse.json({ error: 'OPENROUTER_API_KEY not configured' }, { status: 500 })
  }

  // ── Prompt ทั้งหมดจาก Content Engine เท่านั้น (scope: project หรือ studio — ห้าม cross-scope) ──
  if (!orgId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const ceScope: CEScope = projectId ? { projectId } : 'studio'
  const requestStartedAt = Date.now()
  // เส้นตายของการสร้างรูป = maxDuration ลบกันชน 10s
  const imageDeadlineAt = requestStartedAt + (maxDuration - 10) * 1000
  /** เวลาที่เหลือก่อนชน maxDuration */
  const msLeft = () => requestStartedAt + maxDuration * 1000 - Date.now()
  // Content Engine > ข้อจำกัด ของ scope เดียวกัน (ไม่มี/Draft = null) — โหลดพร้อม CE
  const [ce, restrictions, clientComments] = await Promise.all([
    resolveContentEngine(orgId, ceScope),
    loadRestrictions(orgId, ceScope).catch((e): RestrictionsContext | null => {
      console.warn('[article/write] loadRestrictions failed', e instanceof Error ? e.message : e)
      return null
    }),
    loadClientComments(orgId, ceScope).catch((e): ClientCommentsContext | null => {
      console.warn('[article/write] loadClientComments failed', e instanceof Error ? e.message : e)
      return null
    }),
  ])
  if (ce.missing.length > 0) {
    return NextResponse.json({
      error: 'CONTENT_ENGINE_NOT_CONFIGURED',
      missing: ce.missing,
      message: `ยังไม่ได้ตั้งค่า Content Engine (${ce.scope === 'studio' ? 'ของ Studio' : 'ของโปรเจกต์นี้'}) — ขาด: ${ce.missing.join(', ')} · ตั้งค่าที่${ce.scope === 'studio' ? ' Studio > Content Engine' : ' ฟันเฟือง > Content Engine ของโปรเจกต์'}`,
    }, { status: 400 })
  }

  // resolver รับประกันแล้วว่า masterPrompt/imagePrompt ไม่ null (ผ่าน missing check ด้านบน)
  const imagePromptTemplate = ce.imagePrompt?.text ?? ''
  if (!imagePromptTemplate.trim()) {
    return NextResponse.json({
      error: 'CONTENT_ENGINE_NOT_CONFIGURED',
      missing: ['Image Prompt'],
      message: `ยังไม่ได้ตั้งค่า Content Engine (${ce.scope === 'studio' ? 'ของ Studio' : 'ของโปรเจกต์นี้'}) — ขาด: Image Prompt · ตั้งค่าที่${ce.scope === 'studio' ? ' Studio > Content Engine' : ' ฟันเฟือง > Content Engine ของโปรเจกต์'}`,
    }, { status: 400 })
  }

  // คำต้องห้ามในช่อง title / keyword — title จริง (ใช้เป็นคีย์ DB + ส่งกลับ UI) ไม่แก้, แต่ prompt/schema/ภาพใช้ safeTitle ที่แทนคำแล้ว
  // keyword หลักห้ามแก้ — มีคำต้องห้ามแค่เตือน (warning ไปช่อง restrictionWarnings เดียวกับ body)
  const bannedTerms = restrictions ? bannedTermsOf(restrictions.data) : []
  const safeTitle: string = typeof title === 'string' ? cleanPlainText(title, bannedTerms).text : title
  const fieldWarnings = [
    ...keywordWarnings(String(keyword), bannedTerms),
    ...hitWarnings('title', findBannedInText(String(title), bannedTerms)),
  ]

  // language ที่ส่งเข้ามาคือ project.language (th/en/both) — language_mode ที่ตั้งไว้ทับได้
  // โหมด both: อิงจาก title ก่อน (อังกฤษล้วน = เขียนอังกฤษ) ไม่มี title ค่อยดู keyword (ดู src/lib/keyword-language.ts)
  const effectiveLanguage = resolveArticleLanguage({ projectLanguage: language, mode: language_mode, keyword, title })

  // ── Mars Article Intent Skill: intent/ประเภทบทความ/funnel stage ──
  // ผู้เรียกส่งตรง ๆ ชนะก่อนเสมอ ไม่ส่งมา → ดึงจาก Keyword Bank (keywordId+projectId) ถ้ามี
  // ไม่มีข้อมูลเลย → articleIntentSkillBlock คืน '' เอง (ไม่แนบอะไรเพิ่มในพรอมป์)
  let effectiveIntent: string = intentFromBody || ''
  let effectiveFunnelStage: string = funnelStageFromBody || ''
  let effectiveArticleType: string = articleTypeFromBody || ''
  if (!effectiveIntent || !effectiveFunnelStage || !effectiveArticleType) {
    if (keywordId && projectId) {
      try {
        const kw = await (prisma.keyword as any).findFirst({
          where: { id: keywordId, projectId },
          select: { intent: true, funnelStage: true, meta: true },
        })
        if (kw) {
          if (!effectiveIntent) effectiveIntent = kw.intent ?? ''
          if (!effectiveFunnelStage) effectiveFunnelStage = kw.funnelStage ?? ''
          if (!effectiveArticleType) {
            try {
              const metaObj = JSON.parse(kw.meta || '{}')
              const metaType = metaObj?.articleType ?? metaObj?.contentType ?? metaObj?.type
              if (typeof metaType === 'string' && metaType.trim()) effectiveArticleType = metaType.trim()
            } catch { /* meta เสีย — ข้าม */ }
          }
        }
      } catch { /* non-fatal */ }
    }
  }
  // ไม่มีประเภทจาก keyword — ใช้ contentType ของ request เฉพาะที่ผู้เรียกระบุมาจริง ('seo_article' คือค่า default ไม่ใช่ประเภท)
  // ไม่มีข้อมูลเลย = skill โหมดพื้นฐาน ให้ตัวเขียนวิเคราะห์ intent จาก keyword เอง
  if (!effectiveArticleType && contentType && contentType !== 'seo_article') effectiveArticleType = contentType
  // intent ติดมา = ใช้ตามนั้น · ไม่มี = วิเคราะห์จาก keyword/title (ดู src/lib/intent-classify.ts) — ชื่อเว็บ/แบรนด์ใช้แยก navigational
  const intentSkillBlock = articleIntentSkillBlock({
    intent: effectiveIntent, articleType: effectiveArticleType, funnelStage: effectiveFunnelStage,
    keyword, title, brandNames: resolvedSiteName ? [resolvedSiteName] : undefined,
  })
  // Mars Human Voice Skill — skill หลักแนบทุกครั้งที่เขียน (เจ้าของสั่ง 2026-09-28)
  // โครงบทความตามเว็บของลูกค้าที่สแกนไว้ — โปรเจกต์ไม่มีค่าชุดนี้ได้กฎเดิมทุกตัวอักษร
  const themeDetail = _dbProj
    ? projectThemeToUpload((_dbProj as { themeColors?: string | null }).themeColors, (_dbProj as { accentColor?: string | null }).accentColor).detail
    : undefined
  // สินค้าไหนเกี่ยวกับบทความนี้ + ค้นแหล่งอ้างอิงจากโดเมนที่เว็บเคยอ้างอิง และเปิดอ่านแหล่งในคลัง (อ้างได้เฉพาะที่อ่านแล้ว) — ไม่เข้าเงื่อนไข = ไม่เรียก AI
  const restrictionsTopic = { keyword, title, outline: typeof adjustNote === 'string' ? adjustNote : '' }
  // cost of the product-judge call — folded into extraCostUsd below so it lands in the write row
  let judgeCostUsd = 0
  const [relatedProductIds, found] = await Promise.all([
    judgeRelatedProducts(restrictions, restrictionsTopic, {
      trace: 'article_write_restrictions_match',
      client: orClient,
      onUsage: (u) => { judgeCostUsd += u.costUsd },
    }),
    prepareReferences({
      detail: themeDetail,
      title,
      keyword,
      ownSite: resolvedWebsiteUrl,
      trace: 'article_write_reference_search',
      client: orClient,
      searchTimeoutMs: 20_000,
      verifyTimeoutMs: 6_000,
      readTimeoutMs: 6_000,
      pickTimeoutMs: 10_000,
    }),
  ])
  const writeRestrictions = mergeEvidence(restrictions, found.references)
  const constraintBlocks = joinPromptBlocks(
    buildRestrictionsBlock(writeRestrictions, { ...restrictionsTopic, relatedProductIds }),
    buildClientCommentsBlock(clientComments, restrictionsTopic),
  )
  const humanVoiceBlock = humanVoiceSkillBlock(effectiveLanguage === 'en' ? 'en' : 'th')
    // Mars Article Structure — กล่องสรุปประเด็นสำคัญ + FAQ (หัว H2 / คำถามเป็น <span> ใน <summary>) ค่าเริ่มต้นทุกบทความ (เจ้าของสั่ง 2026-10-21)
    + '\n\n' + articleStructureSkillBlock(effectiveLanguage === 'en' ? 'en' : 'th', withReadReferences(structureOptionsFromDetail(themeDetail, `${title} ${keyword}`), found))

  // ── CTA (หลายชุด — เลือกจำนวนต่อบทความได้) — สุ่ม spots ครั้งเดียวต่อ request แล้วใช้ต่อ
  //    ทั้งตอนสร้าง prompt และตอนแทรกแบนเนอร์หลังบทความเขียนเสร็จ ──
  const ctaResult = buildCtaBlock(cta)

  let articlePrompt = buildArticlePrompt({
    keyword, title: safeTitle, language: effectiveLanguage, styleGuide: resolvedStyleGuide, accentColor: resolvedAccentColor, theme: resolvedTheme,
    colorTheme: resolvedColorTheme, colorText: resolvedColorText, colorBorder: resolvedColorBorder,
    colorAccent: resolvedColorAccent, colorBackground: resolvedColorBackground,
    elementStyles: resolvedElementStyles, typography,
    internalLinks, forbiddenWords,
    websiteUrl: resolvedWebsiteUrl, siteName: resolvedSiteName, brandTone: resolvedBrandTone,
    contentType, sampleArticle: resolvedSampleArticle, projectContext: resolvedProjectContext,
    ctaBlock: ctaResult.block,
    intentSkillBlock,
    humanVoiceBlock,
    restrictionsBlock: constraintBlocks,
    restrictionsNote: joinPromptBlocks(restrictionsValidatorNote(writeRestrictions), clientCommentsValidatorNote(clientComments)),
    ce: {
      businessSkill: ce.businessSkill?.text,
      masterPrompt: ce.masterPrompt!.text,
      articleBrief: ce.articleBrief?.text,
      validatorPack: ce.validatorPack?.text,
    },
  })

  // Inject author persona into prompt so writing tone/pronouns match
  // (รวมกรณีมีแค่เพศอย่างเดียวด้วย — เดิมถ้าชื่อ/ตำแหน่งว่าง กฎครับ/ค่ะ จะหายทั้งบล็อก)
  if (resolvedAuthorName || resolvedAuthorTitle || resolvedAuthorGender === 'male' || resolvedAuthorGender === 'female') {
    const genderInstruction = resolvedAuthorGender === 'male'
      ? 'ใช้สรรพนาม "ผม" และลงท้ายด้วย "ครับ" ให้เหมาะกับเพศชาย สม่ำเสมอทั้งบทความ (รวม intro, สรุป, FAQ)'
      : resolvedAuthorGender === 'female'
      ? 'ใช้สรรพนาม "ฉัน/ดิฉัน" และลงท้ายด้วย "ค่ะ/คะ" ให้เหมาะกับเพศหญิง สม่ำเสมอทั้งบทความ (รวม intro, สรุป, FAQ)'
      : 'ใช้ภาษากลาง ไม่เน้นสรรพนามเพศ'
    const roleLabel = resolvedAuthorTitle || 'ผู้เชี่ยวชาญ'
    articlePrompt += `\n\n==================================================\nAUTHOR PERSONA (เขียนในนามผู้เขียนนี้ — ปรับโทนภาษาให้สอดคล้อง)\n==================================================\nชื่อผู้เขียน: ${resolvedAuthorName || '-'}\nตำแหน่ง/ความเชี่ยวชาญ: ${roleLabel}\nเพศ: ${resolvedAuthorGender === 'male' ? 'ชาย' : resolvedAuthorGender === 'female' ? 'หญิง' : 'ไม่ระบุ'}\n\nกฎการใช้ภาษา: ${genderInstruction}\n\nกฎการสวมบทบาท — เขียนเหมือน ${roleLabel} ตัวจริงเป็นคนเขียนเอง:\n- ความลึกของเนื้อหาต้องสมกับความรู้ของ ${roleLabel}: ใช้ศัพท์เฉพาะทางของสายอาชีพนี้อย่างถูกต้อง แล้วอธิบายต่อให้คนทั่วไปเข้าใจ\n- เล่าจากมุมประสบการณ์ตรงของอาชีพนี้ เช่น เคสที่เจอบ่อย ข้อผิดพลาดที่ลูกค้า/ผู้ใช้มักทำ เคล็ดลับจากหน้างานจริง — ไม่ใช่สรุปข้อมูลลอย ๆ แบบคนนอกสายงาน\n- ห้ามฟันธงเกินขอบเขตวิชาชีพของ ${roleLabel} — ประเด็นที่ต้องวินิจฉัยเฉพาะราย ให้แนะนำผู้อ่านไปปรึกษาผู้เชี่ยวชาญโดยตรงแทน\n- สายวิชาชีพที่กระทบสุขภาพ/การเงิน/กฎหมาย (เช่น แพทย์ เภสัชกร ทนายความ ที่ปรึกษาการเงิน): ข้อเท็จจริงต้องแม่นตามหลักวิชาชีพนั้น ห้ามเคลมผลลัพธ์เกินจริง\n`
  }

  if (adjustNote?.trim()) {
    articlePrompt += `\n\n==================================================\nADJUST INSTRUCTION (บทความถูกส่ง Adjust — เขียนใหม่ตาม instruction นี้)\n==================================================\n${adjustNote.trim()}\n\nให้เขียนบทความใหม่ทั้งหมด โดยแก้ไขตาม Adjust instruction ด้านบนอย่างเคร่งครัด\n`
  }

  const scopeKey = projectId || STUDIO_SCOPE_KEY
  const model = await resolveCeModel(orgId, scopeKey, body.regenerate === true ? 'regenerate' : 'write')
  const imageModel = await resolveCeModel(orgId, scopeKey, 'image')

  // CSS กลางของบทความ — compile จากค่า Article Lab แบบ deterministic (AI ไม่ทาสีเอง)
  // CTA หลายชุด: class หลัก .content-cta ใช้ค่าของ item แรก (เดิม) + override แบบ scope ต่อ item
  // ให้แต่ละ item ที่โหมด custom ได้สีของตัวเอง (item เดียว/legacy ไม่ต้องมี override เพิ่ม)
  const ctaItemsForCss = normalizeCtaItems(cta).items
  const articleCss = _dbProj
    // โปรเจกต์: ใช้ builder เดียวกับ Upload Article (buildUploadCss) — พรีวิวสไตล์ใน Upload = บทความจริง
    ? buildProjectArticleCss({
        themeColors: (_dbProj as { themeColors?: string | null }).themeColors,
        accentColor: (_dbProj as { accentColor?: string | null }).accentColor,
        ctaSetting: (_dbProj as { ctaSetting?: string | null }).ctaSetting,
      })
    : buildArticleCss({
        themeColor: resolvedColorTheme || resolvedAccentColor || '#2563eb',
        textColor: resolvedColorText || '#000000',
        borderColor: resolvedColorBorder || '#e2e8f0',
        accentColor: resolvedColorAccent || resolvedAccentColor || '#2563eb',
        backgroundColor: resolvedColorBackground || '',
        elementStyles: resolvedElementStyles,
        typography,
        cta: {
          mode: ctaItemsForCss[0]?.mode, custom: ctaItemsForCss[0]?.custom,
          items: ctaItemsForCss.length > 1 ? ctaItemsForCss.map(it => ({ id: it.id, mode: it.mode, custom: it.custom })) : undefined,
        },
      })
  /** sanitize → ครอบ wrapper มาตรฐาน (+CSS ตามโหมด) → แปะ Schema JSON-LD ที่ generate
   *  จากข้อมูลจริง — โครงสุดท้าย: <script ld+json> → <style> → <div class="content-article">
   *  (schema ของ AI/รอบก่อนถูกถอดทิ้งเสมอ กัน URL มั่วและกัน FAQPage ไม่ตรงเนื้อหา) */
  const finalizeArticleHtml = (raw: string): string => {
    // FAQ คำถามเป็น <span> ใน <summary> + สรุปประเด็นสำคัญเป็นกล่อง (บทความไทยหัวกล่อง = "สรุปประเด็นสำคัญ") เสมอ แม้ Master Prompt/AI จะเขียนมาแบบอื่น
    // ตารางเป็น <thead>/<th scope="col"> ตามมาตรฐาน W3C แม้ AI จะเขียนหัวตารางเป็น <td> ตัวหนา
    const cleanHtml = normalizeTablesInHtml(stripSchemaScripts(sanitizeArticleHtml(stripEditorialNotes(raw))))
    // เปิดส่วนอ้างอิงไว้เท่านั้น — เหลือเฉพาะแหล่งที่ระบบเปิดอ่านแล้วในงานนี้ ห้าม AI แต่งแหล่งเอง
    const withReferences = themeDetail?.structure?.references
      ? boxReferencesSection(cleanHtml, { library: citableLibrary(themeDetail.references ?? [], found), title: themeDetail.structure.referencesTitle, language: effectiveLanguage === 'en' ? 'en' : 'th', onlyListed: true })
      : cleanHtml
    // เฉพาะเว็บที่สแกนแล้วพบว่าเว้นวรรคสม่ำเสมอ — โปรเจกต์เดิมได้ HTML เท่าเดิม
    const spaced = themeDetail?.structure?.latinThaiSpacing ? spaceLatinThai(withReferences) : withReferences
    const body = wrapArticleHtml(normalizeFaqAndTakeaways(spaced, effectiveLanguage === 'en' ? 'en' : 'th'), resolvedStyleMode === 'embed' ? articleCss : null)
    const metaBlock = body.match(/<!--\s*CONVERT_CAKE_SEO_META([\s\S]*?)-->/i)?.[1] ?? ''
    const metaOf = (k: string) => metaBlock.match(new RegExp(`${k}\\s*:\\s*(.+)`, 'i'))?.[1]?.trim() ?? ''
    type CtaChan = { type?: string; label?: string; value?: string }
    // ช่องทางติดต่อสำหรับ Schema — รวมจากทุกจุด CTA ที่ถูกสุ่มใช้จริงในบทความนี้
    // CTA ชุดเดียวกันถูกสุ่มซ้ำได้หลายจุด — ตัดช่องทางซ้ำ (type+value) ออก ให้ schema เหมือนเดิมสำหรับโปรเจกต์ CTA ชุดเดียว
    const ctaChannelSeen = new Set<string>()
    const ctaChannels = (ctaResult.spots.flatMap(s => s.channels) as CtaChan[])
      .filter((c): c is CtaChan & { value: string } => !!c.value)
      .filter(c => { const k = `${c.type}|${c.value}`; if (ctaChannelSeen.has(k)) return false; ctaChannelSeen.add(k); return true })
    const schema = buildArticleSchema({
      html: body,
      title: safeTitle,
      metaDescription: metaOf('meta_description') || undefined,
      slug: metaOf('en_slug') || undefined,
      siteUrl: resolvedWebsiteUrl || undefined,
      siteName: resolvedSiteName || undefined,
      authorName: resolvedAuthorName || undefined,
      authorTitle: resolvedAuthorTitle || undefined,
      contact: {
        phones: ctaChannels.filter(c => /phone|tel|โทร/i.test(`${c.type} ${c.label}`) || /^0\d{8,9}$/.test(c.value.replace(/[\s-]/g, ''))).map(c => c.value),
        email: ctaChannels.find(c => /mail/i.test(`${c.type} ${c.label}`) || c.value.includes('@'))?.value,
      },
      serviceName: ((_dbProj as { businessType?: string | null } | null)?.businessType ?? '').trim() || undefined,
    })
    return `${schema}\n${body}`
  }

  // คำต้องห้ามของลูกค้าในบทความที่เขียนเสร็จ — แทนคำ/เขียนท่อนใหม่ (เวลาเหลือน้อย = แทนคำอย่างเดียว)
  // ไม่ทำให้งานล้ม: ที่เหลือคืนเป็นรายการให้ UI แจ้งทีม
  // ค่าใช้จ่ายนอกตัวเขียน (ค้นแหล่งอ้างอิง + ตรวจ Comment) รวมเข้า job เดียวกับการเขียน
  let extraCostUsd = found.costUsd + judgeCostUsd
  const hasPostWriteChecks = () => hasRestrictions(writeRestrictions) || hasClientComments(clientComments) || !!found.warning
  const enforceBanned = async (html: string): Promise<{ html: string; warnings: string[] }> => {
    if (!hasPostWriteChecks()) return { html, warnings: [] }
    let next = html
    const warnings: string[] = found.warning ? [found.warning] : []
    if (hasRestrictions(writeRestrictions)) {
      const r = await withOrClient(orClient, () =>
        enforceRestrictions({
          ctx: writeRestrictions,
          html,
          trace: 'article_write_restrictions',
          rewrite: msLeft() > 150_000,
          timeoutMs: 45_000,
          onUsage: (u) => { extraCostUsd += u.costUsd },
        }),
      )
      // บล็อก META (meta_title / meta_description / en_slug) เป็น comment — enforce ของ body ไม่แตะ แต่ถูกอ่านไป push เป็น SEO title/description/URL จริง
      const meta = cleanSeoMetaBlock(r.html, bannedTerms)
      next = meta.html
      warnings.push(...r.remaining.map((h) => `${h.term} (${h.count})`), ...r.citationWarnings, ...meta.warnings, ...fieldWarnings)
    }
    // ตรวจกับ Comment ลูกค้า แล้วแก้เฉพาะท่อนที่ขัด — เหลือเวลาน้อยให้เตือนแทน
    if (hasClientComments(clientComments)) {
      if (msLeft() > 120_000) {
        const checked = await checkAgainstComments({
          comments: clientComments,
          rulesText: constraintBlocks,
          html: next,
          bannedTerms,
          trace: 'article_write_comment_check',
          client: orClient,
          timeoutMs: 45_000,
        })
        next = checked.html
        extraCostUsd += checked.costUsd
        warnings.push(...checked.warnings)
      } else {
        warnings.push('ไม่ได้ตรวจกับ Comment เพราะเวลาไม่พอ กรุณาตรวจเอง')
      }
    }
    return { html: next, warnings }
  }

  // Validator Pack > Brief Match: ตรวจบทความเทียบกับ Master Prompt / Article Brief / โครงสร้าง / ข้อจำกัด / Comment
  // ไม่ตรง = ส่งกลับให้ตัวเขียนเขียนใหม่ทั้งบทความ แล้วตรวจซ้ำ จนผ่านหรือครบรอบ/หมดเวลา
  // ไม่ทำให้งานล้ม: ตรวจไม่สำเร็จหรือเขียนใหม่ล้ม = ใช้ฉบับล่าสุดที่ใช้ได้ พร้อมคำเตือน
  const briefMatch = ce.briefMatch ?? BRIEF_MATCH_DEFAULT
  const matchBrief = async (opts: {
    /** บทความหลัง sanitize */
    html: string
    /** คำตอบดิบของตัวเขียน (ส่งกลับเป็นข้อความ assistant ตอนสั่งเขียนใหม่) */
    raw: string
    /** เวลาที่การเขียนรอบแรกใช้ */
    writeMs: number
    onStatus?: (message: string) => void
  }): Promise<{ html: string; warnings: string[]; inputTokens: number; outputTokens: number }> => {
    let { html, raw, writeMs } = opts
    let warnings: string[] = []
    let inputTokens = 0
    let outputTokens = 0
    if (!briefMatch.enabled) return { html, warnings, inputTokens, outputTokens }
    const layers = {
      masterPrompt: ce.masterPrompt!.text,
      articleBrief: ce.articleBrief?.text ?? '',
      restrictions: constraintBlocks || '',
      task: articlePrompt,
    }
    for (let rewrites = 0; ; ) {
      if (msLeft() < BRIEF_RESERVE_MS + 30_000) {
        if (!warnings.length) warnings = ['ไม่ได้ตรวจตาม Brief เพราะเวลาไม่พอ กรุณาตรวจเอง']
        break
      }
      opts.onStatus?.(rewrites ? `🔎 ตรวจบทความฉบับเขียนใหม่ตาม Brief (รอบ ${rewrites + 1})...` : '🔎 ตรวจบทความตาม Brief (Validator Pack)...')
      const verdict = await checkAgainstBrief({
        criteria: briefMatch.criteria,
        layers,
        html,
        trace: 'article_write_brief_check',
        client: orClient,
        timeoutMs: 90_000,
      })
      extraCostUsd += verdict.costUsd
      if (verdict.status === 'error') {
        warnings = [rewrites ? 'เขียนใหม่ตาม Brief แล้ว แต่ตรวจซ้ำไม่สำเร็จ กรุณาตรวจเอง' : 'ตรวจตาม Brief ไม่สำเร็จ กรุณาตรวจเอง']
        break
      }
      if (verdict.status === 'pass') {
        warnings = []
        break
      }
      const failed = briefViolationWarnings(verdict.violations)
      if (rewrites >= BRIEF_MAX_REWRITES) {
        warnings = [`เขียนใหม่ตาม Brief ครบ ${BRIEF_MAX_REWRITES} รอบแล้วยังไม่ผ่าน กรุณาตรวจเอง`, ...failed]
        break
      }
      if (msLeft() - BRIEF_RESERVE_MS < writeMs * 1.2) {
        warnings = ['เวลาไม่พอเขียนใหม่ตาม Brief กรุณาตรวจเองหรือกด Re-generate', ...failed]
        break
      }
      rewrites++
      opts.onStatus?.(`🔁 บทความยังไม่ตรง Brief ${verdict.violations.length} จุด กำลังเขียนใหม่ (รอบ ${rewrites}/${BRIEF_MAX_REWRITES})...`)
      try {
        const redoStartedAt = Date.now()
        const redo = await orChatStream({
          trace: 'article_write_brief_rewrite',
          client: orClient,
          model, maxTokens: 20000,
          timeoutMs: Math.max(60_000, msLeft() - BRIEF_RESERVE_MS),
          messages: [
            { role: 'user', content: articlePrompt },
            { role: 'assistant', content: raw },
            { role: 'user', content: buildBriefRevisePrompt(verdict.violations) },
          ],
          onDelta: () => {},
        })
        inputTokens += redo.usage.inputTokens
        outputTokens += redo.usage.outputTokens
        extraCostUsd += redo.usage.costUsd
        const redoHtml = sanitizeArticleHtml(redo.text)
        // ฉบับใหม่ต้องไม่ถูกตัดกลางทางและไม่สั้นผิดปกติ ไม่งั้นใช้ฉบับเดิม (ห้ามเอาบทความครึ่งเดียวมาทับ)
        const usable = !isTruncatedFinish(redo.finishReason)
          && redoHtml.replace(/<[^>]+>/g, '').trim().length >= 500
          && redoHtml.length >= html.length * 0.6
        if (!usable) {
          warnings = ['เขียนใหม่ตาม Brief ไม่สำเร็จ ใช้ฉบับก่อนหน้า กรุณาตรวจเอง', ...failed]
          break
        }
        html = redoHtml
        raw = redo.text
        writeMs = Date.now() - redoStartedAt
        // ฉบับใหม่ยังไม่ได้ตรวจ — ถ้าหลุดลูปเพราะเวลาหมด ต้องบอกว่าฉบับนี้ยังไม่ผ่านการตรวจซ้ำ
        warnings = ['เขียนใหม่ตาม Brief แล้ว แต่เวลาไม่พอตรวจซ้ำ กรุณาตรวจเอง']
      } catch (e) {
        console.warn('[article/write] เขียนใหม่ตาม Brief ไม่สำเร็จ', e instanceof Error ? e.message : e)
        const spent = (e as Error & { usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number } }).usage
        if (spent) {
          inputTokens += spent.inputTokens ?? 0
          outputTokens += spent.outputTokens ?? 0
          extraCostUsd += spent.costUsd ?? 0
        }
        warnings = ['เขียนใหม่ตาม Brief ไม่สำเร็จ ใช้ฉบับก่อนหน้า กรุณาตรวจเอง', ...failed]
        break
      }
    }
    return { html, warnings, inputTokens, outputTokens }
  }

  if (!doStream) {
    let msg: Awaited<ReturnType<typeof orChat>>
    try {
      msg = await orChat({
        trace: 'article_write',
        client: orClient,
        model, maxTokens: 20000, timeoutMs: 600_000,
        messages: [{ role: 'user', content: articlePrompt }],
      })
    } catch (e) {
      // writer failed: still book what was already spent (reference search, product judge, billed empty answer)
      if (orgId && userId) {
        const spent = (e as Error & { usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number } }).usage
        await logAIJob({ orgId, userId, projectId: projectId || undefined, articleId: articleId || undefined,
          jobType: 'ARTICLE_WRITE', modelName: model,
          inputTokens: spent?.inputTokens ?? 0, outputTokens: spent?.outputTokens ?? 0, status: 'FAILED',
          errorMessage: (e instanceof Error ? e.message : String(e)).slice(0, 500),
          realCostUsd: (spent?.costUsd ?? 0) + extraCostUsd })
      }
      throw e
    }
    let html = sanitizeArticleHtml(msg.text)
    const brief = await matchBrief({ html, raw: msg.text, writeMs: Date.now() - requestStartedAt })
    html = brief.html
    const banned = await enforceBanned(html)
    html = banned.html
    banned.warnings = [...brief.warnings, ...banned.warnings]

    if (orgId && userId) {
      await logAIJob({ orgId, userId, projectId: projectId || undefined, articleId: articleId || undefined,
        jobType: 'ARTICLE_WRITE', modelName: model,
        inputTokens: msg.usage.inputTokens + brief.inputTokens, outputTokens: msg.usage.outputTokens + brief.outputTokens, status: 'COMPLETED',
        realCostUsd: msg.usage.costUsd + extraCostUsd })
    }

    const { count: midCountRaw, cleanTemplate: midTemplate } = parseMidImageCount(imagePromptTemplate)
    // inlineCount null = ตาม directive เดิม (จำนวนรูปประกอบ: N) / ตั้งไว้ = ใช้ค่านั้น (0 = ไม่มีรูปประกอบเลย)
    const midCount = Math.min(imageSettings.inlineCount === null ? midCountRaw : imageSettings.inlineCount, countMidImageSpots(html))
    const coverExtras = extractCoverExtras(html)
    const [coverResult, ...midResults] = await Promise.all([
      imageSettings.cover
        ? generateGeminiImage({ client: orClient, keyword, title: safeTitle, type: imageSettings.coverWithText ? 'cover' : 'mid', siteName: resolvedSiteName, brandTone: resolvedBrandTone, accentColor: resolvedColorAccent || resolvedAccentColor, themeColor: resolvedColorTheme, backgroundColor: resolvedColorBackground, textColor: resolvedColorText, imagePromptTemplate: midTemplate, imageStyleGuide: resolvedImageStyleGuide, coverSubtitle: imageSettings.coverWithText ? coverExtras.subtitle : '', coverBullets: imageSettings.coverWithText ? coverExtras.bullets : [], imageAssets: ce.imageAssets, model: imageModel, language: effectiveLanguage === 'en' ? 'en' : 'th', deadlineAt: imageDeadlineAt })
        : Promise.resolve({ imageBase64: '', mimeType: 'image/webp', costUsd: 0, totalTokens: 0 }),
      ...Array.from({ length: midCount }, () =>
        generateGeminiImage({ client: orClient, keyword, title: safeTitle, type: imageSettings.inlineWithText ? 'cover' : 'mid', slot: 'inline', siteName: resolvedSiteName, brandTone: resolvedBrandTone, accentColor: resolvedColorAccent || resolvedAccentColor, themeColor: resolvedColorTheme, backgroundColor: resolvedColorBackground, textColor: resolvedColorText, imagePromptTemplate: midTemplate, imageStyleGuide: resolvedImageStyleGuide, coverSubtitle: imageSettings.inlineWithText ? coverExtras.subtitle : '', coverBullets: imageSettings.inlineWithText ? coverExtras.bullets : [], imageAssets: ce.imageAssets, model: imageModel, language: effectiveLanguage === 'en' ? 'en' : 'th', deadlineAt: imageDeadlineAt })),
    ])
    const midResult = midResults[0]

    // Log image generation costs
    if (orgId && userId) {
      if (coverResult.totalTokens || coverResult.costUsd) {
        await prisma.aIJob.create({ data: {
          organizationId: orgId, createdById: userId,
          projectId: projectId ?? null, articleId: articleId ?? null,
          jobType: 'IMAGE_COVER', status: 'SUCCESS',
          modelProvider: 'OPENROUTER', modelName: imageModel,
          tokenUsed: coverResult.totalTokens, estimatedCost: coverResult.costUsd,
        }}).catch(() => {})
      }
      // Log ทุกรูปประกอบที่สร้างสำเร็จจริง (เดิม log แค่ midResults[0] ตัวเดียว ทำให้ต้นทุนรูปที่เหลือหายไปจากยอดรวม)
      for (const mid of midResults) {
        if (!mid.totalTokens && !mid.costUsd) continue
        await prisma.aIJob.create({ data: {
          organizationId: orgId, createdById: userId,
          projectId: projectId ?? null, articleId: articleId ?? null,
          jobType: 'IMAGE_MID', status: 'SUCCESS',
          modelProvider: 'OPENROUTER', modelName: imageModel,
          tokenUsed: mid.totalTokens, estimatedCost: mid.costUsd,
        }}).catch(() => {})
      }
    }

    // Inject mid images — กระจายตามหัวข้อ (1 รูป = ตำแหน่งกลางแบบเดิม)
    html = injectMidImages(html, midResults, safeTitle || keyword)

    // แทรกแบนเนอร์ CTA (โหมด banner) แทน marker ที่โมเดลวางไว้ — ต้องมาก่อน author box
    html = injectCtaBanner(html, ctaResult.spots)

    // Append author box at the very end
    const authorHtml = buildAuthorHtml(resolvedAuthorName, resolvedAuthorTitle, resolvedAuthorImage, resolvedAuthorCredentials, resolvedAuthorCardStyle)
    if (authorHtml) html = html + authorHtml

    // ครอบ wrapper มาตรฐาน + CSS ตามโหมดของ client (ทำหลังใส่รูป/author ให้สไตล์คลุมถึง)
    html = finalizeArticleHtml(html)

    await saveArticleHtml({ orgId, userId, projectId, keyword, title, html, keywordId: keywordId || undefined, coverImageUrl: coverResult.imageBase64 ? `data:${coverResult.mimeType};base64,${coverResult.imageBase64}` : undefined })

    return NextResponse.json({
      html, keyword, title,
      coverImage: coverResult.imageBase64, coverMimeType: coverResult.mimeType,
      midImage: midResult?.imageBase64 ?? '', midMimeType: midResult?.mimeType ?? '',
      ...(banned.warnings.length ? { restrictionWarnings: banned.warnings } : {}),
    })
  }

  // ── SSE Streaming Pipeline ────────────────────────────────────────────────────
  const encoder = new TextEncoder()
  const transform = new TransformStream()
  const writer = transform.writable.getWriter()
  const send = (data: object) => writer.write(encoder.encode(`data: ${JSON.stringify(data)}\n\n`))

  // Mark article as WRITING in DB immediately so client can poll status after tab switch
  // สถานะเดิมของแถวที่ push แล้ว — เขียนไม่สำเร็จให้คืนค่านี้ ไม่ใช่ ERROR
  let priorPushed: { id: string; status: string } | null = null
  let markPromise: Promise<unknown> = Promise.resolve()
  if (orgId && projectId) {
    markPromise = prisma.article.findFirst({
      where: { projectId, title, project: { organizationId: orgId } },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, status: true, wordpressUrl: true },
    }).then(existing => {
      if (existing && existing.wordpressUrl && existing.status !== 'WRITING') priorPushed = { id: existing.id, status: existing.status }
      if (existing) {
        return prisma.article.update({ where: { id: existing.id }, data: { status: 'WRITING' } }).catch(() => {})
      } else {
        prisma.article.create({
          data: {
            projectId, title,
            slug: cleanSlug(keyword.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60), bannedTerms).text,
            htmlContent: '', status: 'WRITING', createdById: userId,
            ...(keywordId ? { keywordId } : {}),
          },
        }).catch(() => {})
      }
    }).catch(() => {})
  }

  // heartbeat ทุก 15 วิ กัน proxy/เบราว์เซอร์ตัด stream ที่เงียบนาน (client ข้าม type 'ping')
  let streamClosed = false
  const heartbeat = setInterval(() => {
    if (streamClosed) return
    try { Promise.resolve(send({ type: 'ping' })).catch(() => { streamClosed = true; clearInterval(heartbeat) }) }
    catch { streamClosed = true; clearInterval(heartbeat) }
  }, 15000)

  ;(async () => {
    let fullHtml = ''
    let restrictionWarnings: string[] = [] // ส่งใน event 'done' ให้ UI ค้างเตือนถาวร
    // spent so far — used for the FAILED cost row if a later step throws
    let spentInput = 0
    let spentOutput = 0
    let spentWriterCostUsd = 0
    let writeRowLogged = false // the COMPLETED row already carries every cost — no FAILED row on top
    try {
      // Step 1: Write article (streaming)
      const ceInfo = [
        ce.businessSkill && `Business Skill: ${ce.businessSkill.name} v${ce.businessSkill.version}`,
        `Master Prompt: ${ce.masterPrompt!.name} v${ce.masterPrompt!.version}`,
        ce.articleBrief && `Brief: ${ce.articleBrief.name} v${ce.articleBrief.version}`,
        ce.validatorPack && `Validator: ${ce.validatorPack.name} v${ce.validatorPack.version}`,
        ce.imagePrompt && `Image Prompt: ${ce.imagePrompt.name} v${ce.imagePrompt.version}`,
      ].filter(Boolean).join(' · ')
      send({ type: 'status', step: 'writing', message: `📚 Content Engine (${ce.scope === 'studio' ? 'ของ Studio' : 'ของโปรเจกต์นี้'}): ${ceInfo}` })
      send({ type: 'status', step: 'writing', message: `✍️ ${model} กำลังเขียนบทความ...` })
      const streamed = await orChatStream({
        trace: 'article_write_stream',
        client: orClient,
        model, maxTokens: 20000,
        messages: [{ role: 'user', content: articlePrompt }],
        onDelta: (text) => { fullHtml += text; send({ type: 'chunk', content: text }) },
      })
      spentInput = streamed.usage.inputTokens
      spentOutput = streamed.usage.outputTokens
      spentWriterCostUsd = streamed.usage.costUsd
      fullHtml = sanitizeArticleHtml(streamed.text)
      // Guard: writer ต้องคืนเนื้อหาจริง — เนื้อว่าง/สั้นผิดปกติ = ล้มเหลว
      // ห้ามเดินหน้าทำรูป/บันทึกบทความเปล่า (เคยเกิด: OpenRouter ล้มเงียบ แล้วระบบประกาศสำเร็จ)
      if (fullHtml.replace(/<[^>]+>/g, '').trim().length < 500) {
        throw new Error(`Writer คืนเนื้อหาสั้นผิดปกติ (${fullHtml.length} ตัวอักษรหลัง sanitize) — ตรวจ OpenRouter key/เครดิต แล้วลองใหม่`)
      }
      const brief = await matchBrief({
        html: fullHtml,
        raw: streamed.text,
        writeMs: Date.now() - requestStartedAt,
        onStatus: (message) => { send({ type: 'status', step: 'writing', message }) },
      })
      spentInput += brief.inputTokens
      spentOutput += brief.outputTokens
      fullHtml = brief.html
      restrictionWarnings = brief.warnings
      if (brief.warnings.length) {
        send({ type: 'status', step: 'writing', message: `⚠️ ตรวจตาม Brief: ${brief.warnings[0]}` })
      }
      if (hasPostWriteChecks()) {
        send({ type: 'status', step: 'writing', message: '🛡️ ตรวจคำต้องห้ามและ Comment ตาม Content Engine...' })
        const banned = await enforceBanned(fullHtml)
        fullHtml = banned.html
        if (banned.warnings.length) {
          restrictionWarnings = [...brief.warnings, ...banned.warnings]
          send({ type: 'status', step: 'writing', message: `⚠️ ยังมีจุดที่ต้องตรวจ: ${banned.warnings.join(', ')} — แก้เองก่อนเผยแพร่` })
        }
      }

      // Log article write job
      if (orgId && userId) {
        await logAIJob({ orgId, userId, projectId: projectId || undefined, articleId: articleId || undefined,
          jobType: 'ARTICLE_WRITE', modelName: model,
          inputTokens: streamed.usage.inputTokens + brief.inputTokens, outputTokens: streamed.usage.outputTokens + brief.outputTokens, status: 'COMPLETED',
          realCostUsd: streamed.usage.costUsd + extraCostUsd })
        writeRowLogged = true
        // Activity log for tracking
        try {
          await prisma.activityLog.create({
            data: {
              organizationId: orgId, userId,
              action: 'ARTICLE_WRITE',
              entityType: 'Article',
              entityId: projectId || 'unknown',
              newValue: JSON.stringify({ keyword, title, model, tokens: streamed.usage.totalTokens }),
            },
          })
        } catch { /* non-fatal */ }
      }

      // Step 2: Generate cover + mid images via Gemini in parallel
      const { count: midCountRaw, cleanTemplate: midTemplate } = parseMidImageCount(imagePromptTemplate)
      // inlineCount null = ตาม directive เดิม (จำนวนรูปประกอบ: N) / ตั้งไว้ = ใช้ค่านั้น (0 = ไม่มีรูปประกอบเลย)
      const midCount = Math.min(imageSettings.inlineCount === null ? midCountRaw : imageSettings.inlineCount, countMidImageSpots(fullHtml))
      const coverExtras = extractCoverExtras(fullHtml)
      send({ type: 'status', step: 'cover', message: `🖼️ กำลังสร้างรูปปกและรูปประกอบ ${midCount} รูป${midCount < midCountRaw && imageSettings.inlineCount === null ? ` (ขอ ${midCountRaw} แต่โครงบทความมีที่ลงรูป ${midCount} จุด)` : ''}...` })
      const [coverResult, ...midResults] = await Promise.all([
        imageSettings.cover
          ? generateGeminiImage({ client: orClient, keyword, title: safeTitle, type: imageSettings.coverWithText ? 'cover' : 'mid', siteName: resolvedSiteName, brandTone: resolvedBrandTone, accentColor: resolvedColorAccent || resolvedAccentColor, themeColor: resolvedColorTheme, backgroundColor: resolvedColorBackground, textColor: resolvedColorText, imagePromptTemplate: midTemplate, imageStyleGuide: resolvedImageStyleGuide, coverSubtitle: imageSettings.coverWithText ? coverExtras.subtitle : '', coverBullets: imageSettings.coverWithText ? coverExtras.bullets : [], imageAssets: ce.imageAssets, model: imageModel, language: effectiveLanguage === 'en' ? 'en' : 'th', deadlineAt: imageDeadlineAt })
          : Promise.resolve({ imageBase64: '', mimeType: 'image/webp', costUsd: 0, totalTokens: 0 }),
        ...Array.from({ length: midCount }, () =>
          generateGeminiImage({ client: orClient, keyword, title: safeTitle, type: imageSettings.inlineWithText ? 'cover' : 'mid', slot: 'inline', siteName: resolvedSiteName, brandTone: resolvedBrandTone, accentColor: resolvedColorAccent || resolvedAccentColor, themeColor: resolvedColorTheme, backgroundColor: resolvedColorBackground, textColor: resolvedColorText, imagePromptTemplate: midTemplate, imageStyleGuide: resolvedImageStyleGuide, coverSubtitle: imageSettings.inlineWithText ? coverExtras.subtitle : '', coverBullets: imageSettings.inlineWithText ? coverExtras.bullets : [], imageAssets: ce.imageAssets, model: imageModel, language: effectiveLanguage === 'en' ? 'en' : 'th', deadlineAt: imageDeadlineAt })),
      ])
      const midResult = midResults[0]
      const midOk = midResults.filter(r => r.imageBase64).length
      if (imageSettings.cover && !coverResult.imageBase64) send({ type: 'status', step: 'cover', message: '⚠️ สร้างรูปปกไม่สำเร็จ (โมเดลสร้างภาพ GPT Image ไม่ตอบหรือเครดิต OpenRouter หมด) — บทความยังใช้ได้' })
      if (midOk < midCount) send({ type: 'status', step: 'cover', message: `⚠️ รูปประกอบสำเร็จ ${midOk}/${midCount} รูป — ดำเนินการต่อ` })

      // Log image generation costs (streaming path)
      if (orgId && userId) {
        if (coverResult.totalTokens || coverResult.costUsd) {
          prisma.aIJob.create({ data: {
            organizationId: orgId, createdById: userId,
            projectId: projectId ?? null, articleId: articleId ?? null,
            jobType: 'IMAGE_COVER', status: 'SUCCESS',
            modelProvider: 'OPENROUTER', modelName: imageModel,
            tokenUsed: coverResult.totalTokens, estimatedCost: coverResult.costUsd,
          }}).catch(() => {})
        }
        // Log ทุกรูปประกอบที่สร้างสำเร็จจริง (เดิม log แค่ midResults[0] ตัวเดียว ทำให้ต้นทุนรูปที่เหลือหายไปจากยอดรวม)
        for (const mid of midResults) {
          if (!mid.totalTokens && !mid.costUsd) continue
          prisma.aIJob.create({ data: {
            organizationId: orgId, createdById: userId,
            projectId: projectId ?? null, articleId: articleId ?? null,
            jobType: 'IMAGE_MID', status: 'SUCCESS',
            modelProvider: 'OPENROUTER', modelName: imageModel,
            tokenUsed: mid.totalTokens, estimatedCost: mid.costUsd,
          }}).catch(() => {})
        }
      }

      // Inject mid images — กระจายตามหัวข้อ (1 รูป = ตำแหน่งกลางแบบเดิม)
      fullHtml = injectMidImages(fullHtml, midResults, safeTitle || keyword)

      // แทรกแบนเนอร์ CTA (โหมด banner) แทน marker ที่โมเดลวางไว้ — ต้องมาก่อน author box
      fullHtml = injectCtaBanner(fullHtml, ctaResult.spots)

      // Append author box at the very end
      const authorHtmlBlock = buildAuthorHtml(resolvedAuthorName, resolvedAuthorTitle, resolvedAuthorImage, resolvedAuthorCredentials, resolvedAuthorCardStyle)
      if (authorHtmlBlock) fullHtml = fullHtml + authorHtmlBlock

      // ครอบ wrapper มาตรฐาน + CSS ตามโหมดของ client
      fullHtml = finalizeArticleHtml(fullHtml)

      await saveArticleHtml({ orgId, userId, projectId, keyword, title, html: fullHtml, keywordId: keywordId || undefined, coverImageUrl: coverResult.imageBase64 ? `data:${coverResult.mimeType};base64,${coverResult.imageBase64}` : undefined })

      send({ type: 'status', step: 'done', message: '✅ เสร็จสมบูรณ์' })
      send({
        type: 'done', html: fullHtml, keyword, title,
        coverImage: coverResult.imageBase64, coverMimeType: coverResult.mimeType,
        midImage: midResult?.imageBase64 ?? '', midMimeType: midResult?.mimeType ?? '',
        ...(restrictionWarnings.length ? { restrictionWarnings } : {}),
      })

    } catch (e: unknown) {
      send({ type: 'error', error: String(e) })
      // FAILED cost row: whatever was already billed (writer, brief checks, references, judge, enforce)
      if (orgId && userId && !writeRowLogged) {
        const thrown = (e as Error & { usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number } } | null)?.usage
        await logAIJob({ orgId, userId, projectId: projectId || undefined, articleId: articleId || undefined,
          jobType: 'ARTICLE_WRITE', modelName: model,
          inputTokens: spentInput + (thrown?.inputTokens ?? 0), outputTokens: spentOutput + (thrown?.outputTokens ?? 0), status: 'FAILED',
          errorMessage: (e instanceof Error ? e.message : String(e)).slice(0, 500),
          realCostUsd: spentWriterCostUsd + (thrown?.costUsd ?? 0) + extraCostUsd }).catch(() => {})
      }
      // สำคัญ: อย่าปล่อยบทความค้างสถานะ WRITING ใน DB — client จะได้รู้ว่าพังและสั่งเขียนใหม่ได้
      if (orgId && projectId) {
        await markPromise.catch(() => {})
        const prior = priorPushed as { id: string; status: string } | null
        if (prior) {
          // แถวที่ push แล้ว: คืนสถานะเดิม (เนื้อหาเดิมยังอยู่ ไม่ถูกแตะ)
          await prisma.article.updateMany({ where: { id: prior.id, status: 'WRITING' }, data: { status: prior.status } }).catch(() => {})
        }
        prisma.article.updateMany({
          where: { projectId, title, status: 'WRITING', project: { organizationId: orgId } },
          data: { status: 'ERROR' },
        }).catch(() => {})
      }
    } finally {
      streamClosed = true
      clearInterval(heartbeat)
      try { await writer.close() } catch { /* client อาจปิด connection ไปแล้ว */ }
    }
  })()

  return new NextResponse(transform.readable, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Disable proxy/CDN buffering so SSE chunks reach the browser immediately
      // (otherwise the UI shows "กำลังเขียน" the whole time then dumps at the end).
      'X-Accel-Buffering': 'no',
    },
  })
}
