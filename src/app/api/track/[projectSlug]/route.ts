import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { getProjectBySlug } from "@/lib/line-tracking/services/projectService";
import { markLineClicked, recordAdClick } from "@/lib/line-tracking/services/trackingService";
import { saveBrowserIds } from "@/lib/line-tracking/services/clickSignalService";
import { createRateLimiter, isBotRequest, requestPurpose } from "@/lib/line-tracking/botRequest";
import { isTrackingPaused } from "@/lib/line-tracking/projectPause";
import { asBodyObject, cleanGaClientId, coerceTrackBody, hasBrowserIds, readBrowserIds } from "@/lib/line-tracking/browserIds";

// This endpoint is called from the project's tracked website by the
// embed snippet, so it must allow cross-origin requests.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};

// The snippet sends a few hundred bytes to a few KB; anything far beyond that is not it.
const MAX_BODY_BYTES = 16 * 1024;
const MAX_SLUG_LENGTH = 100;
// Best effort: each serverless instance has its own memory, so this only slows down a
// single source hammering one instance.
const limiter = createRateLimiter(120, 60_000, 5_000);

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: CORS });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/**
 * Ingest an ad click from an external site. Body (JSON) carries UTM + click IDs
 * + ga_client_id captured by embed.js. Returns { clickId } which the snippet
 * then attaches to the "Add LINE" link.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ projectSlug: string }> }
) {
  try {
    return await ingest(req, (await params).projectSlug);
  } catch (err) {
    // Without this an unexpected failure would answer without the CORS headers.
    console.error("[track] failed", err);
    return reply({ error: "tracking failed" }, 500);
  }
}

async function ingest(req: NextRequest, projectSlug: string) {
  if (projectSlug.length > MAX_SLUG_LENGTH) return reply({ error: "project not found" }, 404);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (ip && !limiter.allow(`${ip} ${projectSlug}`)) return reply({ error: "too many requests" }, 429);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return reply({ error: "body too large" }, 413);
  }

  const project = await getProjectBySlug(projectSlug);
  if (!project) return reply({ error: "project not found" }, 404);

  // Paused: the usual answer without a click id, for beacons too, and nothing is recorded.
  if (isTrackingPaused(project)) return reply({ ok: true, clickId: null, project: project.slug });

  // Crawlers and prefetches get an answer of the usual shape and nothing is recorded. The
  // snippet treats a missing click id as "wire the buttons without one".
  const isBot = isBotRequest({
    userAgent: req.headers.get("user-agent"),
    method: req.method,
    purpose: requestPurpose(req.headers),
  });

  // "lineclick" can arrive via query params (sendBeacon, CORS-safe) — check first.
  const qs = new URL(req.url).searchParams;
  if (qs.get("event") === "lineclick" && qs.get("click_id")) {
    // Sent by sendBeacon: the browser does not wait for, or read, the answer. Answer now
    // and let the stamp finish after the response (waitUntil keeps the function alive).
    // The beacon also carries the browser ids as they are at this moment (GA session,
    // _fbp, _ttp): the page-load read usually comes before the tags have set them.
    const clickId = qs.get("click_id");
    if (isBot) return reply({ ok: true });
    waitUntil(
      Promise.all([
        markLineClicked(project.id, clickId),
        saveBrowserIds(project.id, clickId, readBrowserIds((name) => qs.get(name))),
      ])
    );
    return reply({ ok: true });
  }

  const text = await req.text();
  // content-length can be absent or wrong, so the text itself is measured too.
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return reply({ error: "body too large" }, 413);
  let raw: unknown = {};
  try {
    raw = JSON.parse(text);
  } catch {
    raw = {};
  }
  // Text fields are length-capped and type-checked; the browser ids are shape-checked one by one.
  const rawBody = asBodyObject(raw);
  const body = coerceTrackBody(rawBody);

  // …or via JSON body.
  if (body.event === "lineclick" && body.click_id) {
    if (isBot) return reply({ ok: true });
    const clickId = body.click_id;
    waitUntil(
      Promise.all([
        markLineClicked(project.id, clickId),
        saveBrowserIds(project.id, clickId, readBrowserIds((name) => rawBody[name])),
      ])
    );
    return reply({ ok: true });
  }

  if (isBot) return reply({ ok: true, clickId: null, project: project.slug });

  const browserIds = readBrowserIds((name) => rawBody[name]);

  const click = await recordAdClick(project.id, {
    source: body.utm_source,
    medium: body.utm_medium,
    campaign: body.utm_campaign,
    adset: body.utm_adset,
    content: body.utm_content,
    keyword: body.utm_term || body.keyword,
    gclid: body.gclid,
    fbclid: body.fbclid,
    ttclid: body.ttclid,
    msclkid: body.msclkid,
    twclid: body.twclid,
    scclid: body.scclid,
    gaClientId: cleanGaClientId(body.ga_client_id),
    landingUrl: body.landing_url,
    referrer: body.referrer,
    userAgent: req.headers.get("user-agent") ?? undefined,
    ip,
    channelIds: browserIds,
  });
  // After the answer: the visitor's page is waiting for the click id, not for this.
  if (hasBrowserIds(browserIds)) {
    waitUntil(saveBrowserIds(project.id, click.clickId, browserIds, { trusted: true }));
  }

  return reply({ ok: true, clickId: click.clickId, project: project.slug });
}
