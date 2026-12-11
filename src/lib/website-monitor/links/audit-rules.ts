/** Website Monitor, site audit: the rules. Pure, no I/O. Takes what the crawl found and returns issues and the summary. */
import {
  isLinkArea,
  type AuditRefInput,
  type AuditUrlInput,
  type AuditUrlKind,
  type EvaluatedIssue,
  type EvaluatedPage,
  type EvaluateInput,
  type EvaluateResult,
  type PageFacts,
} from "./audit-model";
import {
  AUDIT_RULE_BY_ID,
  AUDIT_RULES,
  DESCRIPTION_MAX_CHARS,
  SLOW_PAGE_MS,
  TITLE_MAX_CHARS,
  TTFB_BANDS,
  healthScore,
  type AuditLevel,
  type AuditRuleRow,
  type AuditSummary,
  type StatusCounts,
} from "./audit-types";
import { classify, type LinkVerdict } from "./classify";
import { brokenStatusText } from "./labels";

const MAX_DETAIL_CHARS = 500;
const MAX_DETAIL_ITEMS = 3;
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "ico"]);

/** What a URL is, from its content type; the path extension when the content type is missing or says nothing. */
export function kindOf(contentType: string | null, url: string): AuditUrlKind {
  const ct = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (ct) {
    if (ct === "text/html" || ct === "application/xhtml+xml" || ct.startsWith("application/xhtml")) return "page";
    if (ct.startsWith("image/")) return "image";
    if (ct === "text/css") return "css";
    if (ct.includes("javascript") || ct.includes("ecmascript")) return "js";
    if (ct !== "application/octet-stream" && ct !== "binary/octet-stream") return "other";
  }
  let path = "";
  try {
    path = new URL(url).pathname;
  } catch {
    return "other";
  }
  const last = path.split("/").pop() ?? "";
  const dot = last.lastIndexOf(".");
  if (dot < 0) return "page";
  const ext = last.slice(dot + 1).toLowerCase();
  if (IMAGE_EXT.has(ext)) return "image";
  if (ext === "css") return "css";
  if (ext === "js" || ext === "mjs") return "js";
  if (ext === "html" || ext === "htm" || ext === "php") return "page";
  return "other";
}

function stripSlash(u: string): string {
  return u.endsWith("/") ? u.slice(0, -1) : u;
}

function sameUrl(a: string, b: string): boolean {
  return stripSlash(a) === stripSlash(b);
}

/**
 * Clickable links only (areas of LINK_AREAS), self references left out, each source/target pair once.
 * Returns the edges by source (in the order first seen) and the number of distinct sources linking to each target.
 */
export function buildLinkGraph(refs: AuditRefInput[]): { edges: Map<string, Set<string>>; inlinks: Map<string, number> } {
  const edges = new Map<string, Set<string>>();
  const inlinks = new Map<string, number>();
  for (const r of refs) {
    if (!isLinkArea(r.area) || r.sourceHash === r.targetHash) continue;
    let set = edges.get(r.sourceHash);
    if (!set) {
      set = new Set();
      edges.set(r.sourceHash, set);
    }
    if (set.has(r.targetHash)) continue;
    set.add(r.targetHash);
    inlinks.set(r.targetHash, (inlinks.get(r.targetHash) ?? 0) + 1);
  }
  return { edges, inlinks };
}

/** Number of distinct pages with a clickable link to each URL (hash). */
export function computeInlinks(refs: AuditRefInput[]): Map<string, number> {
  return buildLinkGraph(refs).inlinks;
}

function bfsDepths(homeHash: string, edges: Map<string, Set<string>>): Map<string, number> {
  const depth = new Map<string, number>([[homeHash, 0]]);
  let frontier = [homeHash];
  let d = 0;
  while (frontier.length) {
    d++;
    const next: string[] = [];
    for (const h of frontier) {
      const out = edges.get(h);
      if (!out) continue;
      for (const t of Array.from(out)) {
        if (depth.has(t)) continue;
        depth.set(t, d);
        next.push(t);
      }
    }
    frontier = next;
  }
  return depth;
}

/**
 * A file a page loads (image, script, stylesheet) sits one step below the shallowest page that loads it.
 * Only files without a depth of their own get one: a URL reached by a clickable link keeps its click depth.
 */
function addResourceDepths(depth: Map<string, number>, refs: AuditRefInput[]): void {
  const found = new Map<string, number>();
  for (const r of refs) {
    if (r.area !== "image" && r.area !== "script" && r.area !== "style") continue;
    if (depth.has(r.targetHash)) continue;
    const from = depth.get(r.sourceHash);
    if (from === undefined) continue;
    const prev = found.get(r.targetHash);
    if (prev === undefined || from + 1 < prev) found.set(r.targetHash, from + 1);
  }
  found.forEach((d, hash) => depth.set(hash, d));
}

/** Clicks from the home page over clickable links (home = 0). A hash that is not in the map is unreachable (-1). */
export function computeDepths(homeHash: string, refs: AuditRefInput[]): Map<string, number> {
  return bfsDepths(homeHash, buildLinkGraph(refs).edges);
}

function normText(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function listDetail(items: string[], more: string): string {
  const shown = items.slice(0, MAX_DETAIL_ITEMS).join(", ");
  return items.length > MAX_DETAIL_ITEMS ? `${shown} และอีก ${items.length - MAX_DETAIL_ITEMS} ${more}` : shown;
}

function emptyStatusCounts(): StatusCounts {
  return { ok: 0, redirect: 0, clientError: 0, serverError: 0, noResponse: 0 };
}

function statusBucket(u: AuditUrlInput, verdict: LinkVerdict): keyof StatusCounts {
  if (u.redirectUrl != null && verdict !== "broken") return "redirect";
  const s = u.status;
  if (s === null || s < 200) return "noResponse";
  if (s < 300) return "ok";
  if (s < 400) return "redirect";
  if (s < 500) return "clientError";
  return "serverError";
}

export function evaluateAudit(input: EvaluateInput): EvaluateResult {
  const { urls, refs, previous } = input;
  const hasPrevious = previous.hasPrevious;

  const byHash = new Map<string, AuditUrlInput>();
  const byUrl = new Map<string, AuditUrlInput>();
  const verdicts = new Map<string, LinkVerdict>();
  for (const u of urls) {
    byHash.set(u.urlHash, u);
    byUrl.set(u.url, u);
    verdicts.set(u.urlHash, classify(u.status, u.error));
  }
  const verdictOf = (u: AuditUrlInput): LinkVerdict => verdicts.get(u.urlHash) ?? classify(u.status, u.error);
  const statusText = (u: AuditUrlInput): string => brokenStatusText(u.status, u.error);

  const internal = urls.filter((u) => u.internal);
  const isHtml = (u: AuditUrlInput): u is AuditUrlInput & { facts: PageFacts } => u.internal && u.facts != null;
  const isIndexable = (u: AuditUrlInput): boolean => {
    const f = u.facts;
    if (!f || !u.internal || f.noindex) return false;
    return f.canonical === null || sameUrl(f.canonical, u.url);
  };

  // Links, inlinks, depth.
  const { edges, inlinks } = buildLinkGraph(refs);
  const depths = bfsDepths(input.homeHash, edges);
  addResourceDepths(depths, refs);

  // Images, scripts and stylesheets a page loads (target hashes by source), self references left out.
  const loads = new Map<string, { image: Set<string>; code: Set<string> }>();
  for (const r of refs) {
    if (r.area !== "image" && r.area !== "script" && r.area !== "style") continue;
    if (r.sourceHash === r.targetHash) continue;
    let e = loads.get(r.sourceHash);
    if (!e) {
      e = { image: new Set(), code: new Set() };
      loads.set(r.sourceHash, e);
    }
    (r.area === "image" ? e.image : e.code).add(r.targetHash);
  }

  const issues: EvaluatedIssue[] = [];
  const seenIssue = new Set<string>();
  const openKeys = new Set<string>();
  const openByRule = new Map<string, number>();
  if (hasPrevious) {
    for (const o of previous.openIssues) {
      openKeys.add(`${o.rule}|${o.urlHash}`);
      openByRule.set(o.rule, (openByRule.get(o.rule) ?? 0) + 1);
    }
  }

  const add = (rule: string, u: AuditUrlInput, detail: string | null = null) => {
    const def = AUDIT_RULE_BY_ID[rule];
    if (!def) return;
    const key = `${rule}|${u.urlHash}`;
    if (seenIssue.has(key)) return;
    seenIssue.add(key);
    issues.push({
      rule,
      level: def.level,
      urlHash: u.urlHash,
      url: u.url,
      detail: detail && detail.length > MAX_DETAIL_CHARS ? detail.slice(0, MAX_DETAIL_CHARS) : detail || null,
      newUrl: !hasPrevious || !previous.crawledHashes.has(u.urlHash),
      isNew: !openKeys.has(key),
    });
  };

  // Duplicate title / description among indexable pages.
  const titleGroups = new Map<string, AuditUrlInput[]>();
  const descGroups = new Map<string, AuditUrlInput[]>();
  const pushGroup = (m: Map<string, AuditUrlInput[]>, key: string, u: AuditUrlInput) => {
    const g = m.get(key);
    if (g) g.push(u);
    else m.set(key, [u]);
  };
  for (const u of internal) {
    if (!isHtml(u) || !isIndexable(u)) continue;
    if (u.facts.title) pushGroup(titleGroups, normText(u.facts.title), u);
    if (u.facts.description) pushGroup(descGroups, normText(u.facts.description), u);
  }
  const dupDetail = (group: AuditUrlInput[], self: AuditUrlInput): string => {
    const other = group.find((g) => g !== self) as AuditUrlInput;
    return `ซ้ำกับอีก ${group.length - 1} หน้า เช่น ${other.url}`;
  };

  const hreflangSets = new Map<string, Set<string>>();
  const hreflangSetOf = (u: AuditUrlInput & { facts: PageFacts }): Set<string> => {
    let s = hreflangSets.get(u.urlHash);
    if (!s) {
      s = new Set(u.facts.hreflang.map((h) => stripSlash(h.url)));
      hreflangSets.set(u.urlHash, s);
    }
    return s;
  };

  for (const u of internal) {
    const verdict = verdictOf(u);
    const redirected = u.redirectUrl != null;
    const loop = u.error === "too_many_redirects";

    // URL-level answer rules.
    if (loop) {
      add("redirect_loop", u, statusText(u));
    } else if (redirected && verdict === "broken") {
      add("redirect_broken", u, `ไปที่ ${u.redirectUrl} (${statusText(u)})`);
    } else if (!redirected) {
      if (u.kind === "page" || u.kind === "other") {
        if (u.status === 404) add("page_404", u);
        else if (verdict === "broken" && u.status !== null && u.status >= 400 && u.status < 500) add("page_4xx", u, statusText(u));
        else if (verdict === "broken" && u.status !== null && u.status >= 500 && u.status < 600) add("page_5xx", u, statusText(u));
        else if (verdict === "broken" && u.status === null) add("page_timeout", u, statusText(u));
      } else if (verdict === "broken") {
        add("file_broken", u, statusText(u));
      }
    }
    if (!loop) {
      if (redirected && verdict === "ok") {
        add("redirect_3xx", u, `ไปที่ ${u.redirectUrl}`);
        if (u.hops >= 2) add("redirect_chain", u, `${u.hops} ทอด`);
      }
      if (u.inSitemap) {
        if (redirected && verdict === "ok") add("sitemap_3xx", u, `ไปที่ ${u.redirectUrl}`);
        if (verdict === "broken") add("sitemap_broken", u);
      }
    }

    // Page rules.
    if (!isHtml(u)) continue;
    const f = u.facts;
    const indexable = isIndexable(u);

    // What the page links to and loads.
    const brokenLinks: string[] = [];
    const redirectLinks: string[] = [];
    const out = edges.get(u.urlHash);
    if (out) {
      for (const h of Array.from(out)) {
        const t = byHash.get(h);
        if (!t) continue;
        const v = verdictOf(t);
        if (v === "broken") brokenLinks.push(`${t.url} (${statusText(t)})`);
        else if (v === "ok" && t.internal && t.redirectUrl != null) redirectLinks.push(`${t.url} ไปที่ ${t.redirectUrl}`);
      }
    }
    if (brokenLinks.length) add("links_to_broken", u, listDetail(brokenLinks, "ลิงก์"));
    if (redirectLinks.length) add("links_to_redirect", u, listDetail(redirectLinks, "ลิงก์"));
    const l = loads.get(u.urlHash);
    if (l) {
      const brokenImages: string[] = [];
      const brokenCode: string[] = [];
      for (const h of Array.from(l.image)) {
        const t = byHash.get(h);
        if (t && verdictOf(t) === "broken") brokenImages.push(`${t.url} (${statusText(t)})`);
      }
      for (const h of Array.from(l.code)) {
        const t = byHash.get(h);
        if (t && verdictOf(t) === "broken") brokenCode.push(`${t.url} (${statusText(t)})`);
      }
      if (brokenImages.length) add("broken_image", u, listDetail(brokenImages, "ไฟล์"));
      if (brokenCode.length) add("broken_css_js", u, listDetail(brokenCode, "ไฟล์"));
    }

    // Content.
    if (indexable) {
      if (!f.title) add("title_missing", u);
      else {
        if (f.title.length > TITLE_MAX_CHARS) add("title_too_long", u, `${f.title.length} ตัวอักษร`);
        const g = titleGroups.get(normText(f.title));
        if (g && g.length >= 2) add("title_duplicate", u, dupDetail(g, u));
      }
      if (!f.description) add("description_missing", u);
      else {
        if (f.description.length > DESCRIPTION_MAX_CHARS) add("description_too_long", u, `${f.description.length} ตัวอักษร`);
        const g = descGroups.get(normText(f.description));
        if (g && g.length >= 2) add("description_duplicate", u, dupDetail(g, u));
      }
      if (!f.h1) add("h1_missing", u);
      if (f.h1Count > 1) add("h1_multiple", u, `${f.h1Count} อัน`);
      if (u.urlHash !== input.homeHash && (inlinks.get(u.urlHash) ?? 0) === 0) add("orphan_page", u);
    }

    // Indexability.
    if (f.noindex) {
      add("noindex_page", u);
      if (u.inSitemap) add("noindex_in_sitemap", u);
      add(f.nofollow ? "noindex_nofollow" : "noindex_follow", u);
    }
    if (f.nofollow) add("nofollow_page", u);
    if (f.canonical && !sameUrl(f.canonical, u.url)) {
      const c = byUrl.get(f.canonical);
      if (c) {
        const cv = verdictOf(c);
        if (cv === "broken") add("canonical_broken", u, `${c.url} (${statusText(c)})`);
        else if (cv === "ok" && c.redirectUrl != null) add("canonical_redirect", u, `${c.url} ไปที่ ${c.redirectUrl}`);
      }
    }
    if (f.ogUrl && f.canonical && !sameUrl(f.ogUrl, f.canonical)) add("og_url_mismatch", u, `og:url ${f.ogUrl}`);

    // Images, mixed content, speed.
    if (f.imagesNoAltCount > 0) {
      add("image_no_alt", u, `${f.imagesNoAltCount} รูป${f.imagesNoAlt[0] ? ` เช่น ${f.imagesNoAlt[0]}` : ""}`);
    }
    if (f.mixedContent.length) add("mixed_content", u, f.mixedContent.slice(0, MAX_DETAIL_ITEMS).join(", "));
    if (f.hreflang.length) {
      const own = hreflangSetOf(u);
      if (!own.has(stripSlash(u.url))) add("hreflang_self_missing", u);
      const noReturn: string[] = [];
      const seenB = new Set<string>();
      for (const h of f.hreflang) {
        const b = byUrl.get(h.url);
        if (!b || b === u || !isHtml(b) || seenB.has(b.urlHash)) continue;
        seenB.add(b.urlHash);
        if (!hreflangSetOf(b).has(stripSlash(u.url))) noReturn.push(b.url);
      }
      if (noReturn.length) add("hreflang_no_return", u, listDetail(noReturn, "หน้า"));
    }
    if (u.ttfbMs !== null && u.ttfbMs > SLOW_PAGE_MS) add("slow_page", u, `${u.ttfbMs} ms`);
  }

  // Counters.
  const levelCount: Record<AuditLevel, number> = { error: 0, warning: 0, notice: 0 };
  const perUrl = new Map<string, { e: number; w: number; n: number }>();
  for (const i of issues) {
    levelCount[i.level]++;
    let c = perUrl.get(i.urlHash);
    if (!c) {
      c = { e: 0, w: 0, n: 0 };
      perUrl.set(i.urlHash, c);
    }
    if (i.level === "error") c.e++;
    else if (i.level === "warning") c.w++;
    else c.n++;
  }
  let urlsWithErrors = 0;
  const pages: EvaluatedPage[] = internal.map((u) => {
    const c = perUrl.get(u.urlHash);
    if (c && c.e > 0) urlsWithErrors++;
    return {
      urlHash: u.urlHash,
      depth: depths.get(u.urlHash) ?? -1,
      inlinks: inlinks.get(u.urlHash) ?? 0,
      errorCount: c?.e ?? 0,
      warningCount: c?.w ?? 0,
      noticeCount: c?.n ?? 0,
    };
  });
  const internalUrls = internal.length;

  // What changed since the previous audit.
  const internalHashes = new Set(internal.map((u) => u.urlHash));
  const nowKeys = seenIssue;
  const removedByRule = new Map<string, number>();
  const missingByRule = new Map<string, number>();
  let fixedIssues = 0;
  if (hasPrevious) {
    for (const o of previous.openIssues) {
      if (nowKeys.has(`${o.rule}|${o.urlHash}`)) continue;
      if (internalHashes.has(o.urlHash)) {
        fixedIssues++;
        removedByRule.set(o.rule, (removedByRule.get(o.rule) ?? 0) + 1);
      } else {
        missingByRule.set(o.rule, (missingByRule.get(o.rule) ?? 0) + 1);
      }
    }
  }
  const crawledByRule = new Map<string, number>();
  const addedByRule = new Map<string, number>();
  const freshByRule = new Map<string, number>();
  let newIssues = 0;
  for (const i of issues) {
    crawledByRule.set(i.rule, (crawledByRule.get(i.rule) ?? 0) + 1);
    if (i.isNew) {
      newIssues++;
      const m = i.newUrl ? freshByRule : addedByRule;
      m.set(i.rule, (m.get(i.rule) ?? 0) + 1);
    }
  }
  const rules: AuditRuleRow[] = [];
  for (const def of AUDIT_RULES) {
    const crawled = crawledByRule.get(def.id) ?? 0;
    const removed = removedByRule.get(def.id) ?? 0;
    const missing = missingByRule.get(def.id) ?? 0;
    if (crawled === 0 && removed === 0 && missing === 0) continue;
    rules.push({
      rule: def.id,
      level: def.level,
      crawled,
      change: crawled - (openByRule.get(def.id) ?? 0),
      added: addedByRule.get(def.id) ?? 0,
      fresh: freshByRule.get(def.id) ?? 0,
      removed,
      missing,
    });
  }

  // Distributions.
  const ttfb = { fast: 0, medium: 0, slow: 0, tooSlow: 0 };
  const urlKinds = { page: 0, image: 0, css: 0, js: 0, other: 0 };
  const status = emptyStatusCounts();
  const depthCounts = new Map<number, StatusCounts>();
  const indexable = { indexable: 0, notIndexable: 0 };
  let uncrawled = 0;
  for (const u of internal) {
    urlKinds[u.kind]++;
    const bucket = statusBucket(u, verdictOf(u));
    status[bucket]++;
    const rawDepth = depths.get(u.urlHash) ?? -1;
    const d = rawDepth >= 9 ? 9 : rawDepth;
    let dc = depthCounts.get(d);
    if (!dc) {
      dc = emptyStatusCounts();
      depthCounts.set(d, dc);
    }
    dc[bucket]++;
    if (u.kind === "page" && !u.bodyRead) uncrawled++;
    if (u.facts) {
      if (isIndexable(u)) indexable.indexable++;
      else indexable.notIndexable++;
      if (u.status === 200 && u.ttfbMs !== null) {
        if (u.ttfbMs < TTFB_BANDS.medium) ttfb.fast++;
        else if (u.ttfbMs < TTFB_BANDS.slow) ttfb.medium++;
        else if (u.ttfbMs <= TTFB_BANDS.tooSlow) ttfb.slow++;
        else ttfb.tooSlow++;
      }
    }
  }
  const depth = Array.from(depthCounts.entries()).sort((a, b) => a[0] - b[0]).map(([d, c]) => ({ depth: d, ...c }));

  const summary: AuditSummary = {
    rules,
    ttfb,
    urlKinds,
    status,
    depth,
    links: { found: internalUrls, crawled: internalUrls - uncrawled, uncrawled },
    indexable,
    truncated: input.truncated,
  };

  return {
    issues,
    pages,
    summary,
    healthScore: healthScore(internalUrls, urlsWithErrors),
    internalUrls,
    urlsWithErrors,
    errors: levelCount.error,
    warnings: levelCount.warning,
    notices: levelCount.notice,
    newIssues,
    fixedIssues,
  };
}
