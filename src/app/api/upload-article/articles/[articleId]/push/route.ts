import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { freshRewriteShadow, NOT_REWRITE_SHADOW, PUSH_LOCK_MS } from '@/lib/upload-article/rewrite-lock'
import { decrypt } from '@/lib/crypto'
import { stripStyleTags, stripLeadingH1 } from '@/lib/articleComponents'
import { publishToSite, type PublishResult, type SiteConnectionConfig, type SitePlatform } from '@/lib/sitePublishers'
import { pushArticleToWordPress } from '@/lib/upload-article/wp-push'
import { pushArticleToWordPressLang, readPushLangPath, type PushLangResult } from '@/lib/upload-article/wp-push-lang'
import { checkCredentialUrl } from '@/lib/upload-article/safe-fetch'
import { refreshUploadSchema, uploadArticleLanguage, uploadSchemaOptions } from '@/lib/upload-article/build-html'
import { parseUploadCards, assembleUploadHtml, uploadHtmlVersion } from '@/lib/upload-article/cards'
import { computeClientCounts, toUploadClientDTO } from '@/lib/upload-article/serialize'
import { effectiveBodyCover, type UploadPushPrefs, type UploadTheme } from '@/lib/upload-article/types'
import { updatePrefs, type PrefsObject } from '@/lib/upload-article/prefs-store'
import { isPbnPrefs, readPbnSites, readPbnPushes, cleanRepoPath, parseWriterSourceName, DEFAULT_GH_DIR, type PbnSite } from '@/lib/upload-article/pbn'
import { bangkokDate, isMagazineSite } from '@/lib/upload-article/pbn-magazine'
import { buildMagazinePush, checkMagazinePush, type MagazinePushCheck } from '@/lib/upload-article/pbn-magazine-push'
import { pbnBacklinkFor } from '@/lib/upload-article/pbn-backlink'
import { publishToGithub, safeFileSlug } from '@/lib/upload-article/github-push'
import { pbnArticleEffective } from '@/lib/upload-article/pbn-context'
import { stripGoogleDocsCommentsHtml } from '@/lib/upload-article/clean-html'
import { faqQuestionsToSpan } from '@/lib/article-structure'
import { applyFaqDisplay, fixBulletListCss } from '@/lib/upload-article/theme-css'
import { removeCoverFromHtml } from '@/lib/upload-article/article-images'
import { wixFontPrelude } from '@/lib/upload-article/wix-article'
import { effectiveTocPosition } from '@/lib/upload-article/toc-position'
import { pushArticleToWebflow, type WebflowUploadConfig } from '@/lib/upload-article/webflow-push'
import { pushWixLang, pushWebflowLang, customLangPublish, type PlatformLangRecord } from '@/lib/upload-article/platform-push-lang'
import { isIndexableUrl, requestIndexForArticle, requestIndexForPbn } from '@/lib/upload-article/request-index'
import type { UploadIndexRequest } from '@/lib/upload-article/types'

export const maxDuration = 300

/** สถานะ PUSHING ค้างนานกว่านี้ถือว่าฟังก์ชันตายกลางทาง (maxDuration 300 วินาที + เผื่อ) */
const SYSTEM_TOC_RE = /<nav\b[^>]*class="[^"]*\bcontent-toc\b/i

function coverToBase64(dataUri: string | null): { base64?: string; mime?: string } {
  if (!dataUri) return {}
  const m = /^data:([^;]+);base64,(.+)$/.exec(dataUri)
  if (!m) return {}
  return { mime: m[1], base64: m[2] }
}

/**
 * ตัด wrapper เอกสารเต็มรูป (<!DOCTYPE>, <html>, <head>, <body>) ออกอย่างเดียว — ไม่แตะเนื้อหา
 * (ไม่ใช้ sanitizeArticleHtml ของส่วนกลางตรงนี้ เพราะขั้นตอนตัดย่อหน้าแรกที่ขึ้นต้นด้วย
 * "แน่นอน"/"ได้เลย"/"Sure" ของมันจะลบข้อความผู้เขียนจริงทิ้งได้)
 */
function stripDocumentWrapper(html: string): string {
  return html.replace(/<!DOCTYPE[^>]*>/gi, '').replace(/<\/?(?:html|head|body)\b[^>]*>/gi, '')
}

/** true/false ตรง ๆ เท่านั้นถึงยึดตามค่าที่ส่งมา ค่าอื่น (undefined/ผิดชนิด) ใช้ค่า default */
function boolPref(value: unknown, fallback: boolean): boolean {
  if (value === true) return true
  if (value === false) return false
  return fallback
}

/** POST /api/upload-article/articles/[articleId]/push — ดันบทความขึ้นเว็บลูกค้า */
export async function POST(req: NextRequest, { params }: { params: { articleId: string } }) {
  const session = await getSession()
  if (!session?.user?.organizationId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (session.user.role === 'CLIENT') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const orgId = session.user.organizationId
  const article = await prisma.uploadArticle.findFirst({ where: { id: params.articleId, organizationId: orgId } })
  if (!article) return NextResponse.json({ error: 'ไม่พบบทความ' }, { status: 404 })

  const client = await prisma.uploadClient.findFirst({ where: { id: article.clientId, organizationId: orgId } })
  if (!client) return NextResponse.json({ error: 'ไม่พบลูกค้า' }, { status: 404 })
  // PBN Backlinks: สไตล์/ภาษาตามที่เขียนไว้ให้เว็บปลายทาง (Upload Article = ค่าเดิม)
  const eff = pbnArticleEffective(client, article.id)

  const body = await req.json().catch(() => ({} as Record<string, unknown>))

  // กันแก้ทับ — ถ้าหน้าโหลด htmlContent เวอร์ชันเก่ากว่าปัจจุบัน (คนอื่น/แท็บอื่นแก้ไปแล้ว) ห้าม push ทับ
  if (typeof body.htmlVersion === 'string' && body.htmlVersion !== uploadHtmlVersion(article.htmlContent || '')) {
    return NextResponse.json({ error: 'บทความถูกแก้ไขหลังโหลดหน้านี้ — กดโหลดใหม่แล้วเลือก card อีกครั้ง' }, { status: 409 })
  }

  let theme: UploadTheme
  try {
    theme = JSON.parse(eff.client.themeColors)
  } catch {
    theme = { theme: '#2563eb', text: '#1f2937', border: '#e5e7eb', accent: '#2563eb', background: '', styleMode: 'embed' }
  }
  let prevPrefs: UploadPushPrefs
  try {
    prevPrefs = JSON.parse(client.pushPrefs)
  } catch {
    prevPrefs = {}
  }

  const publishMode: 'draft' | 'publish' =
    body.publishMode === 'publish' ? 'publish' : body.publishMode === 'draft' ? 'draft' : (prevPrefs.publishMode ?? 'draft')
  const wpPostType: 'post' | 'page' =
    body.wpPostType === 'page' ? 'page' : body.wpPostType === 'post' ? 'post' : (prevPrefs.wpPostType ?? 'post')
  const useElementor = boolPref(body.useElementor, Boolean(prevPrefs.useElementor))
  const stripH1 = boolPref(body.stripH1, prevPrefs.stripH1 ?? true)
  const bodyCover = boolPref(body.bodyCover, effectiveBodyCover(prevPrefs))
  const autoRequestIndex = boolPref(body.autoRequestIndex, prevPrefs.autoRequestIndex ?? true)

  // ปลายทางภาษา (/th, /en) — เว็บลูกค้า (ไม่ใช่ PBN) บน WordPress / Wix / Webflow / custom · ไม่ส่ง/ค่าอื่น = ปกติ
  const langPath = readPushLangPath(body.langPath)
  const customerSite = !isPbnPrefs(prevPrefs as Record<string, unknown>)
  const sitePlatform = client.websitePlatform || 'wordpress'
  const wpPlain = customerSite && sitePlatform === 'wordpress'
  const langCapable = customerSite && ['wordpress', 'wix', 'webflow', 'custom'].includes(sitePlatform)
  if (langPath && !customerSite) {
    return NextResponse.json({ error: 'ปลายทางภาษา (/th, /en) ยังไม่รองรับ PBN' }, { status: 400 })
  }
  if (langPath && sitePlatform === 'shopify') {
    return NextResponse.json({ error: `Shopify ยังวางบทความภาษาเดียวใต้ /${langPath} ไม่ได้ — Shopify เก็บภาษาที่สองเป็น «คำแปล» ของบทความภาษาหลักเท่านั้น (Translate & Adapt) ให้ push แบบปกติ` }, { status: 400 })
  }
  if (langPath && !langCapable) {
    return NextResponse.json({ error: 'ปลายทางภาษา (/th, /en) ยังไม่รองรับแพลตฟอร์มของเว็บนี้ — เลือกปลายทาง «ปกติ»' }, { status: 400 })
  }
  // The language record alone also locks the destination: it can exist without a stored post id (the article
  // row failed to save after a push), and a normal push from there would later hand a root-site id to the sub-site.
  // Only a record made on the current platform counts: WordPress records are base/query, Wix/Webflow/custom
  // records are 'platform'. A record left from before a platform switch must not lock normal pushes.
  const rawLangRec = prevPrefs.pushedLang?.[article.id]
  const prevLangRec = rawLangRec && (sitePlatform === 'wordpress' ? rawLangRec.mode !== 'platform' : rawLangRec.mode === 'platform')
    ? rawLangRec
    : undefined
  if (customerSite && (article.wordpressPostId || prevLangRec)) {
    const prevLang = prevLangRec?.lang ?? ''
    if (prevLang !== langPath) {
      return NextResponse.json({
        error: `บทความนี้ push ไว้ที่ «${prevLang ? `/${prevLang}` : 'ปกติ'}» แล้ว (โพสต์ ID ${article.wordpressPostId || prevLangRec?.postId || '?'}) — เปลี่ยนปลายทางของบทความที่อยู่บนเว็บแล้วไม่ได้`,
      }, { status: 409 })
    }
  }

  // วัน-เวลาเผยแพร่ที่ตั้งไว้ในหน้า Review (pushPrefs.publishAt) — ส่งเฉพาะ WordPress
  const rawPublishAt = prevPrefs.publishAt?.[article.id]
  const publishAt = typeof rawPublishAt === 'string' && !Number.isNaN(Date.parse(rawPublishAt)) ? rawPublishAt : undefined

  // ด่านสุดท้าย: HTML ที่ Generate ไว้ก่อนมีตัวกรองอาจยังมีคอมเมนต์ Google Docs ([a]/[b]) — ห้ามหลุดขึ้นเว็บ
  const fullHtml = stripGoogleDocsCommentsHtml(article.htmlContent || '')
  if (!fullHtml) return NextResponse.json({ error: 'ยังไม่มี HTML ให้ push — กด Generate ก่อน' }, { status: 400 })

  // client ส่งแค่รายการ card ที่เลือก (กันตัว request body เกินเพดาน 4.5MB ของ Vercel เวลามีรูป base64)
  // server ประกอบ HTML เองจาก htmlContent ที่บันทึกไว้แล้วเสมอ — ไม่รับ HTML ดิบจาก client อีกต่อไป
  let rawHtml = fullHtml
  if (Array.isArray(body.cardIds)) {
    const cardIds = (body.cardIds as unknown[]).filter((x): x is string => typeof x === 'string')
    const parsed = parseUploadCards(fullHtml)
    const selected = new Set(cardIds)
    if (!parsed.cards.some(c => selected.has(c.id))) {
      return NextResponse.json({ error: 'ยังไม่ได้เลือก card ที่จะ push — เลือกอย่างน้อย 1 ส่วน' }, { status: 400 })
    }
    rawHtml = assembleUploadHtml(parsed, selected)
  }

  // schema ต้องตรงกับ meta/slug ล่าสุดเสมอ (แก้ meta หลัง generate ได้)
  // บทความที่ generate ช่วง 2026-10-21 มี <h3> ใน <summary> FAQ — บางเว็บตัด summary ทิ้ง แปลงกลับเป็น <span> ก่อนขึ้นเว็บ
  // (ทำหลังประกอบ card — id ของ card ต้องตรงกับที่หน้าเว็บแยกจาก htmlContent เดิม)
  // FAQ เป็นแบบที่ธีมตั้งไว้ (กดเปิด-ปิด / เปิดตลอด ตามที่สแกนเจอ) — บทความเก่าที่ Generate ก่อนตั้งค่าก็ได้แบบเดียวกัน
  let processedHtml = stripDocumentWrapper(refreshUploadSchema(applyFaqDisplay(faqQuestionsToSpan(rawHtml), theme.detail?.faq), uploadSchemaOptions(article, eff.client, langPath ? { pathPrefix: langPath } : undefined)))
  processedHtml = fixBulletListCss(processedHtml)
  if (theme.styleMode === 'clean') processedHtml = stripStyleTags(processedHtml)
  if (stripH1) processedHtml = stripLeadingH1(processedHtml)
  // บทความที่ generate ก่อนเลิกแสดง breadcrumb ในเนื้อหา — ตัดทิ้งตอน push (schema ยังมี BreadcrumbList)
  processedHtml = processedHtml.replace(/<nav class="content-breadcrumb"[\s\S]*?<\/nav>\s*/g, '')
  // ไม่ติ๊ก card สารบัญ = ไม่เอาสารบัญ — ไม่วางสารบัญของเว็บแทนด้วย
  const tocDeselected = SYSTEM_TOC_RE.test(fullHtml) && !SYSTEM_TOC_RE.test(rawHtml)

  // เก็บ preference ที่ใช้รอบนี้ไว้ใน client.pushPrefs (ไม่รอ push สำเร็จก่อน — ผู้ใช้ตั้งใจเลือกแล้ว)
  // เขียนผ่าน updatePrefs (ล็อกแถว อ่านค่าล่าสุดก่อนแก้) กัน prefs ที่เพิ่งถูกแก้จากที่อื่นระหว่างที่ request นี้กำลังทำงานหาย (lost update)
  const prefsResult = await updatePrefs(client.id, orgId, (current) => {
    const next: UploadPushPrefs = { ...(current as UploadPushPrefs), useElementor, wpPostType, publishMode, stripH1, bodyCover, autoRequestIndex }
    if (langCapable) {
      const chosen = (current as UploadPushPrefs).pushLangPath
      if (langPath) next.pushLangPath = { ...chosen, [article.id]: langPath }
      else if (chosen && article.id in chosen) {
        const rest = { ...chosen }
        delete rest[article.id]
        if (Object.keys(rest).length > 0) next.pushLangPath = rest
        else delete next.pushLangPath
      }
    }
    return { prefs: next as PrefsObject, result: next }
  })
  let updatedClientRow = prefsResult ? { ...client, pushPrefs: JSON.stringify(prefsResult.result) } : client

  // PBN Backlinks: เว็บปลายทางเลือกต่อการ push (body.siteId) จากรายการเว็บ PBN ที่ connect ไว้
  const isPbn = isPbnPrefs(prevPrefs as Record<string, unknown>)
  let pbnSite: PbnSite | null = null
  if (isPbn) {
    const siteId = typeof body.siteId === 'string' ? body.siteId : ''
    if (!siteId) return NextResponse.json({ error: 'เลือกเว็บ PBN ที่จะ push ก่อน' }, { status: 400 })
    pbnSite = readPbnSites(prevPrefs as Record<string, unknown>).find((s) => s.id === siteId) ?? null
    if (!pbnSite) return NextResponse.json({ error: 'ไม่พบเว็บ PBN นี้ — อาจถูกลบไปแล้ว' }, { status: 404 })
    // บทความที่เขียนตามสไตล์ของเว็บไหน push ได้เฉพาะเว็บนั้น
    if (eff.target && eff.target.siteId !== pbnSite.id) {
      const owner = readPbnSites(prevPrefs as Record<string, unknown>).find((s) => s.id === eff.target!.siteId)
      return NextResponse.json({
        error: owner
          ? `บทความนี้เขียนตามสไตล์ของเว็บ ${owner.name} — push ได้เฉพาะเว็บนั้น`
          : 'บทความนี้เขียนไว้สำหรับเว็บ PBN ที่ถูกลบไปแล้ว — เขียนใหม่ให้เว็บที่ต้องการ',
      }, { status: 400 })
    }
  }
  const prevPbnPush = pbnSite ? readPbnPushes(prevPrefs as Record<string, unknown>)[article.id]?.[pbnSite.id] : undefined

  const platform = pbnSite ? pbnSite.platform : client.websitePlatform || 'wordpress'
  // บทความที่ตั้งวันเผยแพร่ไว้ ขึ้น WordPress เป็น Draft พร้อมวันที่นั้นเสมอ (โหมด Publish ใช้กับบทความที่ไม่ได้ตั้งวัน)
  const isWordPress = platform === 'wordpress'
  const effectiveMode: 'draft' | 'publish' = publishAt && isWordPress ? 'draft' : publishMode

  // ตรวจการเชื่อมต่อให้ครบก่อนจองสถานะ — ทุก return ก่อนจุดจองจะไม่ทิ้งสถานะ PUSHING ค้าง
  let conn: SiteConnectionConfig = {}
  let wpPass = ''
  let wpUrl = client.wpUrl || ''
  let wpUser = client.wpUser || ''
  let ghToken = ''
  let deployHook = ''
  let magazine: MagazinePushCheck | null = null
  let magazineDate: string | undefined
  if (pbnSite && pbnSite.platform === 'github') {
    if (!pbnSite.ghOwner || !pbnSite.ghRepo || !pbnSite.ghTokenEnc) {
      return NextResponse.json({ error: `เว็บ ${pbnSite.name} ยังตั้งค่า GitHub repo / Token ไม่ครบ` }, { status: 400 })
    }
    try {
      ghToken = decrypt(pbnSite.ghTokenEnc)
      deployHook = pbnSite.deployHookEnc ? decrypt(pbnSite.deployHookEnc) : ''
    } catch {
      return NextResponse.json({ error: 'ถอดรหัส GitHub Token ไม่สำเร็จ — ใส่ Token ใหม่ในหน้า Setting' }, { status: 500 })
    }
    // เว็บโครง magazine (khaoduan / roothan): ต้องเลือกหมวด + slug อังกฤษ + มีปก + ไม่ทับบทความเดิมของเว็บ
    if (isMagazineSite(pbnSite)) {
      const checked = await checkMagazinePush({
        site: pbnSite,
        target: { owner: pbnSite.ghOwner, repo: pbnSite.ghRepo, branch: pbnSite.ghBranch, token: ghToken },
        articleSlug: article.slug || '',
        // หมวด: ที่เลือกในหน้า Push > หมวดที่ push ไว้รอบก่อน > หมวดที่เลือกไว้ตอนสั่งเขียน
        cluster: typeof body.cluster === 'string' && body.cluster.trim() ? body.cluster.trim() : prevPbnPush?.cluster || eff.target?.cluster || '',
        publishMode,
        cover: article.coverImageUrl,
        prevPush: prevPbnPush,
      })
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
      magazine = checked.check
    }
  } else if (pbnSite) {
    wpUrl = pbnSite.wpUrl || pbnSite.siteUrl
    wpUser = pbnSite.wpUser || ''
    if (!wpUrl || !wpUser || !pbnSite.wpPassEnc) {
      return NextResponse.json({ error: `เว็บ ${pbnSite.name} ยังตั้งค่า WordPress URL / User / Application Password ไม่ครบ` }, { status: 400 })
    }
    const credErr = await checkCredentialUrl(wpUrl)
    if (credErr) return NextResponse.json({ error: credErr }, { status: 400 })
    try {
      wpPass = decrypt(pbnSite.wpPassEnc)
    } catch {
      return NextResponse.json({ error: 'ถอดรหัส Application Password ไม่สำเร็จ' }, { status: 500 })
    }
  } else if (platform !== 'wordpress') {
    try {
      conn = JSON.parse(client.siteConnection || '{}')
    } catch {
      conn = {}
    }
    const targetUrl = conn.custom?.webhookUrl
    if (targetUrl) {
      const credErr = await checkCredentialUrl(targetUrl)
      if (credErr) return NextResponse.json({ error: credErr }, { status: 400 })
    }
  } else {
    if (!client.wpUrl || !client.wpUser || !client.wpAppPasswordEnc) {
      return NextResponse.json({ error: 'ยังไม่ได้ตั้งค่า WordPress URL / User / Application Password' }, { status: 400 })
    }
    const credErr = await checkCredentialUrl(client.wpUrl)
    if (credErr) return NextResponse.json({ error: credErr }, { status: 400 })
    try {
      wpPass = decrypt(client.wpAppPasswordEnc)
    } catch {
      return NextResponse.json({ error: 'ถอดรหัส Application Password ไม่สำเร็จ' }, { status: 500 })
    }
  }

  // กำลังเขียนใหม่ด้วย AI อยู่ — push เนื้อหาเก่าไปก่อนไม่ได้ (รอเขียนเสร็จแล้ว push ครั้งเดียว)
  if (await freshRewriteShadow(article.id, orgId)) {
    return NextResponse.json({ error: 'บทความนี้กำลังถูก AI เขียนใหม่ — รอให้เสร็จก่อนแล้วค่อย push' }, { status: 409 })
  }

  // จองสถานะ PUSHING แบบ atomic กันกด push ซ้ำ/สองแท็บพร้อมกันจนได้โพสต์ซ้ำบนเว็บลูกค้า
  // ค้างเกิน 6 นาที (ฟังก์ชันถูกตัดกลางทาง) ถือว่าหมดอายุ จองใหม่ได้
  const claim = await prisma.uploadArticle.updateMany({
    where: {
      id: article.id,
      OR: [{ status: { not: 'PUSHING' } }, { updatedAt: { lt: new Date(Date.now() - PUSH_LOCK_MS) } }],
    },
    data: { status: 'PUSHING' },
  })
  if (claim.count === 0) {
    return NextResponse.json({ error: 'บทความนี้กำลัง push อยู่ — รอให้เสร็จก่อนแล้วค่อยลองใหม่' }, { status: 409 })
  }

  let ok = false
  let postUrl: string | undefined
  let postId: string | undefined
  let error: string | undefined
  let warning: string | undefined
  /** บทความเผยแพร่จริงบนเว็บแล้วหรือยัง (WordPress ตั้งเวลา/ปลั๊กอินบังคับ draft = ยัง) — ใช้ตัดสิน Request Index */
  let livePublished = false
  /** ผลฝั่งส่วนภาษา (/th, /en) — ใช้จดลง pushPrefs หลัง push */
  let langResult: { langRecord?: { lang: string; mode: 'base' | 'query' | 'platform'; postId?: number | string }; strandedDraft?: { postId: number; lang: string; mode: 'base' | 'query' } } | null = null
  // Wix/Webflow language push: reuse the stored id, or the id recorded by an earlier language push
  const prevPlatformId = article.wordpressPostId
    || (prevLangRec?.mode === 'platform' ? String(prevLangRec.postId ?? '') : '')
    || undefined

  // ปกในเนื้อหาเป็นรูปเดียวกับ featured image (WordPress) / ช่องรูปของ Webflow — ธีมแสดงรูปนั้นเองอยู่แล้ว
  // ส่งทั้งสองที่ = ปกซ้อน 2 รูป (ทีมแจ้ง 2026-10-26) จึงตัดปกในเนื้อหาออก เว้นแต่ติ๊ก "ใส่ปกในเนื้อหาด้วย"
  // Wix: ปกถูกอัปโหลดแล้วตั้งเป็นรูปปกของโพสต์ (draftPost.media) Wix แสดงเองเหนือเนื้อหา — ปล่อยปกในเนื้อหาไว้ด้วย = ปกซ้อน 2 รูปเหมือนกัน
  const coverAsFeatured = !!article.coverImageUrl && (
    platform === 'wordpress' ||
    (platform === 'webflow' && !pbnSite && !!((conn.webflow ?? {}) as WebflowUploadConfig).imageField) ||
    // เฉพาะปกที่อัปโหลดเข้า Wix ได้จริง (data URI) — ปกที่ส่งไม่ได้ต้องคงไว้ในเนื้อหา ไม่งั้นบทความไม่มีปกเลย
    (platform === 'wix' && !pbnSite && !!coverToBase64(article.coverImageUrl).base64)
  )
  // โหมด text ไม่มีกล่องปก (figure.content-cover) — จับรูปที่ src เดียวกับปกแทน
  if (coverAsFeatured && !bodyCover) processedHtml = removeCoverFromHtml(processedHtml, article.coverImageUrl)

  try {
    const { base64, mime } = coverToBase64(article.coverImageUrl)
    if (pbnSite && pbnSite.platform === 'github') {
      // slug ซ้ำกับบทความอื่นบนเว็บเดียวกัน = path ไฟล์เดียวกัน → ห้ามทับ (re-push บทความเดิมได้)
      const ghDirClean = cleanRepoPath(pbnSite.ghDir ?? DEFAULT_GH_DIR) ?? ''
      const ghExt = pbnSite.ghFormat === 'html' ? 'html' : pbnSite.ghFormat === 'mdx' ? 'mdx' : 'md'
      const targetPath = magazine
        ? magazine.articlePath
        : `${ghDirClean ? `${ghDirClean}/` : ''}${safeFileSlug(article.slug || article.title, article.title)}.${ghExt}`
      const taken = Object.entries(readPbnPushes(prevPrefs as Record<string, unknown>)).some(
        ([aid, bySite]) => aid !== article.id && bySite[pbnSite.id]?.postId === targetPath,
      )
      if (taken) throw new Error('slug นี้ถูกใช้กับบทความอื่นบนเว็บนี้แล้ว เปลี่ยน slug ก่อน')
      // magazine: ไฟล์ตาม contract ของเว็บ (cluster / date YYYY-MM-DD / format: html / backlink dofollow) + รูป webp ใน commit เดียว
      let magazineFiles: Awaited<ReturnType<typeof buildMagazinePush>> | null = null
      if (magazine) {
        const parsedSource = parseWriterSourceName(article.sourceName)
        const rawPlan = (prevPrefs as Record<string, unknown>).keywordPlan
        const planRow = parsedSource && Array.isArray(rawPlan)
          ? (rawPlan as Array<{ id?: string; keyword?: string; targetUrl?: string }>).find((k) => k && k.id === parsedSource.keywordId)
          : undefined
        const backlink = planRow && typeof planRow.keyword === 'string'
          ? pbnBacklinkFor({ keyword: planRow.keyword, targetUrl: planRow.targetUrl })
          : null
        magazineFiles = await buildMagazinePush({
          check: magazine,
          title: article.title,
          seoTitle: article.seoTitle,
          description: article.metaDescription,
          html: processedHtml,
          cover: article.coverImageUrl,
          keyword: planRow?.keyword,
          targetUrl: backlink?.url,
          publishAt,
          prevPush: prevPbnPush,
        })
        magazineDate = magazineFiles.date
      }
      const result = await publishToGithub({
        owner: pbnSite.ghOwner as string,
        repo: pbnSite.ghRepo as string,
        branch: pbnSite.ghBranch,
        token: ghToken,
        dir: pbnSite.ghDir,
        format: magazine ? 'md' : pbnSite.ghFormat,
        // magazine: รูปแปลงเป็น webp แล้วส่งผ่าน extraFiles — ไม่ให้ publishToGithub เขียนปกนามสกุลเดิมซ้ำ
        imageDir: magazine ? undefined : pbnSite.ghImageDir,
        imageUrl: pbnSite.ghImageUrl,
        siteUrl: pbnSite.siteUrl,
        urlPattern: pbnSite.urlPattern,
        deployHook: deployHook || undefined,
        title: article.title,
        html: processedHtml,
        slug: magazine ? magazine.slug : article.slug || article.title,
        fileContent: magazineFiles?.fileContent,
        extraFiles: magazineFiles?.extraFiles,
        metaTitle: article.seoTitle || article.title,
        metaDescription: article.metaDescription || undefined,
        coverBase64: base64,
        coverMimeType: mime,
        coverAlt: article.coverAlt || article.title,
        publishMode,
        language: uploadArticleLanguage(eff.client.language, article.title),
        date: publishAt,
      })
      ok = result.ok
      postUrl = result.postUrl
      postId = result.postId
      error = result.ok ? result.deployHookError : result.error
      if (result.ok && magazineFiles) {
        warning = [
          magazineFiles.date > bangkokDate()
            ? `ไฟล์เข้า repo แล้ว — ตั้งวันเผยแพร่ไว้ ${magazineFiles.date} วันนี้เว็บยังไม่แสดง บทความจะขึ้นเมื่อเว็บนี้ถูก build อีกครั้งตั้งแต่วันนั้น (เช่น ตอน push บทความถัดไปของเว็บนี้)`
            : 'ไฟล์เข้า repo แล้ว — repo กำลัง build แล้วบทความจะขึ้นเว็บเองในประมาณ 3–7 นาที (ถ้าไม่ขึ้น ดูแท็บ Actions ของ repo)',
          ...magazineFiles.warnings,
        ].join(' · ')
      }
    } else if (platform === 'webflow' && !pbnSite) {
      // Webflow ของ Upload Article: อัปโหลดรูปเข้า Assets + แก้ item เดิมเมื่อ push ซ้ำ (เทียบเท่า WordPress)
      const wfCfg = (conn.webflow ?? {}) as WebflowUploadConfig
      const wfCfgFull = { ...wfCfg, siteUrl: wfCfg.siteUrl || client.website || undefined }
      const wfInput = {
        title: article.title,
        html: processedHtml,
        slug: article.slug || undefined,
        metaTitle: article.seoTitle || article.title,
        metaDescription: article.metaDescription || undefined,
        coverBase64: base64,
        coverMimeType: mime,
        coverAlt: article.coverAlt || article.title,
        publishMode,
        existingItemId: article.wordpressPostId,
      }
      if (langPath) {
        const result = await pushWebflowLang(wfCfgFull, { ...wfInput, existingItemId: prevPlatformId || null }, { lang: langPath })
        ok = result.ok
        postUrl = result.postUrl || undefined
        postId = result.postId
        error = result.error
        warning = result.warning
        livePublished = result.ok && result.status === 'publish'
        // A record comes back only once Webflow confirmed the item is in this locale. It is kept even when the
        // publish step failed, so the retry updates that staged item instead of hitting a duplicate slug.
        langResult = result.langRecord ? { langRecord: result.langRecord } : null
      } else {
        const result = await pushArticleToWebflow(wfCfgFull, wfInput)
        ok = result.ok
        postUrl = result.postUrl || undefined
        postId = result.itemId
        error = result.error
        livePublished = result.ok && result.status === 'publish'
      }
    } else if (platform !== 'wordpress') {
      // Wix เท่านั้น: บทความลงเป็น HTML embed บล็อกเดียว ฟอนต์ของเว็บเข้าไม่ถึง — แนบ @font-face ของฟอนต์ที่บทความใช้ไปด้วย
      // (โหมด clean ไม่ส่ง CSS เลย จึงไม่แนบ · แพลตฟอร์มอื่นได้ HTML เดิมทุกตัวอักษร)
      const wixFonts = platform === 'wix' && !pbnSite && theme.styleMode !== 'clean' ? wixFontPrelude(theme.detail?.article) : null
      const sitePayload = {
        title: article.title,
        html: wixFonts?.style ? wixFonts.style + processedHtml : processedHtml,
        slug: article.slug || undefined,
        excerpt: article.metaDescription || undefined,
        coverBase64: base64,
        coverMimeType: mime,
        publishMode,
        existingId: article.wordpressPostId ? String(article.wordpressPostId) : undefined,
        metaTitle: article.seoTitle || article.title,
        metaDescription: article.metaDescription || undefined,
        coverAlt: article.coverAlt || article.title,
      }
      const result: PublishResult & { langRecord?: PlatformLangRecord; status?: 'draft' | 'publish' } = langPath && platform === 'wix'
        ? await pushWixLang(conn.wix ?? {}, sitePayload, { lang: langPath, existingId: prevPlatformId })
        : langPath && platform === 'custom'
          ? await customLangPublish(conn, sitePayload, { lang: langPath })
          : await publishToSite(platform as SitePlatform, conn, sitePayload)
      const langStatus = langPath ? result.status : undefined
      // Wix returns a record on failure only for a draft whose language it confirmed (publish step failed): keep
      // it so the retry publishes that draft instead of adding another one. Custom returns one only on success.
      langResult = langPath && result.langRecord ? { langRecord: result.langRecord } : null
      ok = result.ok
      postUrl = result.postUrl
      postId = result.postId
      error = result.error
      // แพลตฟอร์มอื่น (และ Wix ที่ฟอนต์ครบ) ได้ค่า warning เดิมจาก publishToSite ตรง ๆ
      warning = result.ok && wixFonts?.warning ? [result.warning, wixFonts.warning].filter(Boolean).join(' · ') : result.warning
      livePublished = result.ok && (langStatus ?? publishMode) === 'publish'
    } else {
      // PBN: แก้โพสต์เดิมเฉพาะเว็บเดียวกับที่เคย push บทความนี้ไป — เว็บอื่นสร้างโพสต์ใหม่
      const existingPostId = pbnSite
        ? (prevPbnPush?.postId && /^\d+$/.test(prevPbnPush.postId) ? Number(prevPbnPush.postId) : undefined)
        : article.wordpressPostId ? Number(article.wordpressPostId) : undefined
      const wpInput = {
        wpUrl,
        wpUser,
        wpPass,
        title: article.title,
        html: processedHtml,
        slug: article.slug || undefined,
        metaTitle: article.seoTitle || article.title,
        metaDescription: article.metaDescription || undefined,
        coverBase64: base64,
        coverMimeType: mime,
        coverAlt: article.coverAlt || article.title,
        publishMode: effectiveMode,
        publishAt,
        useElementor,
        wpPostType,
        existingPostId,
        // ผลสแกนเป็นของเว็บลูกค้า — PBN เป็นเว็บอื่น ใช้แค่ที่ตรวจตอน push
        seoPlugins: pbnSite ? undefined : prevPrefs.siteScan?.platform.seoPlugins,
        // สารบัญที่เว็บลูกค้าวางในบทความเอง (Elementor) — วางแทนของเราตอน push แบบ Elementor
        siteToc: pbnSite || tocDeselected ? undefined : prevPrefs.siteScan?.components?.toc?.native,
        // บทความยังไม่มีสารบัญของเรา (โหมด text ที่ Generate ก่อนมีตำแหน่ง) — วางตามตำแหน่งที่ตั้ง/สแกนไว้
        tocPosition: pbnSite ? undefined : effectiveTocPosition(prevPrefs),
      }
      const result: PushLangResult = langPath
        ? await pushArticleToWordPressLang(wpInput, {
            lang: langPath,
            pushed: prevLangRec && prevLangRec.mode !== 'platform' ? (prevLangRec as { lang: string; mode: 'base' | 'query'; postId?: number }) : null,
            strandedDraft: prevPrefs.pushLangDraft?.[article.id] ?? null,
          })
        : await pushArticleToWordPress(wpInput)
      langResult = langPath ? result : null
      ok = result.ok
      postUrl = result.postUrl
      postId = result.postId ? String(result.postId) : undefined
      error = result.error
      warning = result.warning
      // ยึดสถานะที่ WordPress ตอบกลับจริง (future/draft/pending = ยังไม่ขึ้นเว็บ)
      livePublished = result.ok && effectiveMode === 'publish' && (result.status ?? 'publish') === 'publish'
    }
  } catch (e) {
    ok = false
    error = e instanceof Error ? e.message : String(e)
  }

  // ส่วนภาษา: จดว่าบทความอยู่ที่ /lang แล้ว (หลังเว็บยืนยัน) หรือมี Draft ค้างบนเว็บ
  // ต้องจดก่อนเก็บ ID โพสต์ลงบทความ — ID ที่ไม่มีบันทึกว่าอยู่ส่วนภาษาไหน จะถูก push ครั้งถัดไปยิงไปที่เว็บหลัก
  // ซึ่งบน multisite เป็นโพสต์คนละชิ้น (ทับโพสต์ผิด) จึงถือว่าจดไม่ได้ = ไม่ผูกโพสต์กับบทความ
  if (langPath && langResult && (langResult.langRecord || langResult.strandedDraft)) {
    const rec = langResult.langRecord
    const draft = langResult.strandedDraft
    const pushOk = ok
    let written: Awaited<ReturnType<typeof updatePrefs<UploadPushPrefs>>> = null
    let writeError = 'ไม่พบข้อมูลลูกค้า'
    for (let attempt = 0; attempt < 2 && !written; attempt++) {
      try {
        written = await updatePrefs(client.id, orgId, (current) => {
          const cur = current as UploadPushPrefs
          const next: UploadPushPrefs = { ...cur }
          // Wix/Webflow: a 'platform' record on a failed push is a confirmed-language draft left on the site
          if (rec && (pushOk || rec.mode === 'platform')) {
            next.pushedLang = { ...cur.pushedLang, [article.id]: rec }
            if (cur.pushLangDraft && article.id in cur.pushLangDraft) {
              const rest = { ...cur.pushLangDraft }
              delete rest[article.id]
              if (Object.keys(rest).length > 0) next.pushLangDraft = rest
              else delete next.pushLangDraft
            }
          } else if (!pushOk && draft) {
            next.pushLangDraft = { ...cur.pushLangDraft, [article.id]: draft }
          }
          return { prefs: next as PrefsObject, result: next }
        })
      } catch (e) {
        writeError = e instanceof Error ? e.message : String(e)
      }
    }
    if (written) {
      updatedClientRow = { ...updatedClientRow, pushPrefs: JSON.stringify(written.result) }
    } else if (pushOk && rec && !prevPrefs.pushedLang?.[article.id]) {
      ok = false
      livePublished = false
      error = `บทความขึ้นเว็บแล้ว (โพสต์ ID ${postId ?? '?'} ใต้ /${langPath}${postUrl ? ` · ${postUrl}` : ''}) แต่ระบบจดปลายทางภาษาไม่สำเร็จ (${writeError}) — จึงไม่ผูกโพสต์นี้กับบทความ เพื่อไม่ให้ push ครั้งถัดไปไปทับโพสต์ผิดชิ้น จัดการโพสต์นั้นในหน้า${wpPlain ? ' WordPress' : 'เว็บ'} แล้ว push ใหม่`
    } else {
      const msg = `จดปลายทางภาษาไม่สำเร็จ: ${writeError}`
      if (pushOk) warning = warning ? `${warning} · ${msg}` : msg
      else error = error ? `${error} · ${msg}` : msg
    }
  }

  // A normal push went through while a Draft from an earlier language push is still noted: the note is stale now.
  // The same site may have handed that Draft to this push (same slug); when it did not, say where the Draft is.
  const staleLangDraft = !langPath && wpPlain && ok ? prevPrefs.pushLangDraft?.[article.id] : undefined
  if (staleLangDraft) {
    if (String(staleLangDraft.postId) !== String(postId ?? '')) {
      const msg = `Draft ID ${staleLangDraft.postId} จากการ push ไป /${staleLangDraft.lang} ครั้งก่อนอาจยังค้างบนเว็บ — ลบในหน้า WordPress ถ้าไม่ใช้`
      warning = warning ? `${warning} · ${msg}` : msg
    }
    try {
      const cleared = await updatePrefs(client.id, orgId, (current) => {
        const cur = current as UploadPushPrefs
        const next: UploadPushPrefs = { ...cur }
        if (cur.pushLangDraft && article.id in cur.pushLangDraft) {
          const rest = { ...cur.pushLangDraft }
          delete rest[article.id]
          if (Object.keys(rest).length > 0) next.pushLangDraft = rest
          else delete next.pushLangDraft
        }
        return { prefs: next as PrefsObject, result: next }
      })
      if (cleared) updatedClientRow = { ...updatedClientRow, pushPrefs: JSON.stringify(cleared.result) }
    } catch { /* the note stays; the next language push reads the site before using it */ }
  }

  // re-push ที่เคย push สำเร็จมาก่อนแล้วพังรอบนี้ ห้ามทับสถานะเดิมด้วย FAILED — คืน PUSHED แล้วเก็บแค่ pushError ไว้เตือน
  let wasPushed = Boolean(article.wordpressPostId)
  if (pbnSite) {
    // PBN: จดผล push ต่อเว็บไว้ใน pushPrefs.pbnPushes — บทความเดียวขึ้นได้หลายเว็บ
    wasPushed = Boolean(readPbnPushes(prevPrefs as Record<string, unknown>)[article.id])
    if (ok) {
      const site = pbnSite
      // จดผลล้มก็ต้องออกจาก PUSHING — push ขึ้นเว็บสำเร็จไปแล้ว จึงนับเป็น PUSHED แล้วแจ้งเตือนใน pushError
      try {
        await updatePrefs(client.id, orgId, (current) => {
          const pushes = readPbnPushes(current)
          pushes[article.id] = {
            ...(pushes[article.id] || {}),
            [site.id]: {
              url: postUrl,
              postId,
              at: new Date().toISOString(),
              ...(magazine ? { cluster: magazine.cluster, ...(magazineDate ? { date: magazineDate } : {}) } : {}),
            },
          }
          return { prefs: { ...current, pbnPushes: pushes }, result: null }
        })
      } catch (e) {
        const msg = `จดผล push ไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`
        error = error ? `${error}; ${msg}` : msg
      }
      await prisma.uploadArticle.update({
        where: { id: article.id },
        data: {
          status: 'PUSHED',
          wordpressUrl: postUrl || null,
          pushMode: effectiveMode,
          pushedAt: new Date(),
          // push สำเร็จแต่ Deploy Hook พัง — แจ้งไว้ ไม่นับเป็น push ล้มเหลว
          pushError: error ? `${site.name}: ${error}` : null,
        },
      })
    } else {
      await prisma.uploadArticle.update({
        where: { id: article.id },
        data: { status: wasPushed ? 'PUSHED' : 'FAILED', pushError: `${pbnSite.name}: ${error || 'push ไม่สำเร็จ'}` },
      })
    }
  } else if (ok) {
    await prisma.uploadArticle.update({
      where: { id: article.id },
      data: {
        status: 'PUSHED',
        wordpressUrl: postUrl || null,
        // แพลตฟอร์มที่ไม่ตอบ id กลับมา → คง id เดิมไว้ (อย่าล้างทิ้ง ไม่งั้น Re-push สร้างโพสต์ซ้ำ)
        wordpressPostId: postId || article.wordpressPostId || null,
        pushMode: effectiveMode,
        pushedAt: new Date(),
        pushError: null,
      },
    })
  } else if (wasPushed) {
    await prisma.uploadArticle.update({
      where: { id: article.id },
      data: { status: 'PUSHED', pushError: error || 'push ไม่สำเร็จ' },
    })
  } else {
    await prisma.uploadArticle.update({
      where: { id: article.id },
      data: { status: 'FAILED', pushError: error || 'push ไม่สำเร็จ' },
    })
  }

  // จดว่าแพลตฟอร์มนี้ push สำเร็จแล้ว (Setup Checklist: ทดลอง Push) — ไม่รวม WordPress/PBN, ล้มก็ไม่กระทบผล push
  if (ok && !pbnSite && platform !== 'wordpress') {
    await updatePrefs(client.id, orgId, (current) => {
      const prev = (current as Record<string, unknown>).pushVerified
      const base = prev && typeof prev === 'object' ? (prev as Record<string, string>) : {}
      return { prefs: { ...current, pushVerified: { ...base, [platform]: new Date().toISOString() } }, result: null }
    }).catch(() => null)
  }

  // Request Index อัตโนมัติหลังขึ้นเว็บแบบ Publish จริงแล้ว — ล้มก็ไม่กระทบผล push
  // Upload: จดใน pushPrefs.indexRequests / PBN: จดใน pushPrefs.pbnIndexRequests ต่อเว็บ
  // PBN GitHub ต้องรอ build — ถ้าหน้ายัง 404 จะจดเป็นไม่สำเร็จ ให้กดซ้ำได้จากหน้า Push / Request Index
  let indexRequest: UploadIndexRequest | undefined
  let clientRow = updatedClientRow
  // เว็บโครง repo PBN ขึ้นหลัง workflow ของ repo build เสร็จ (ไม่กี่นาทีหลัง push) ตอนนี้หน้ายังไม่มี — ไม่ขอ index อัตโนมัติ (กดเองได้จากหน้า Push หลังเว็บขึ้น)
  const pbnLive = pbnSite ? (pbnSite.platform === 'github' ? effectiveMode === 'publish' && !magazine : livePublished) : false
  if (ok && isIndexableUrl(postUrl) && autoRequestIndex && (pbnSite ? pbnLive : livePublished)) {
    const r = pbnSite
      ? await requestIndexForPbn(client.id, orgId, article.id, pbnSite.id, postUrl).catch(() => null)
      : await requestIndexForArticle(client.id, orgId, article.id, postUrl).catch(() => null)
    if (r) {
      indexRequest = r.record
      if (r.prefs) clientRow = { ...clientRow, pushPrefs: JSON.stringify(r.prefs) }
    }
  }

  const articleRows = await prisma.uploadArticle.findMany({ where: { clientId: client.id, organizationId: orgId, ...NOT_REWRITE_SHADOW }, select: { status: true, wordpressPostId: true, pushedAt: true } })
  const clientDto = toUploadClientDTO(clientRow, computeClientCounts(articleRows))

  return NextResponse.json({ ok, postUrl, postId, error, warning, indexRequest, client: clientDto })
}
