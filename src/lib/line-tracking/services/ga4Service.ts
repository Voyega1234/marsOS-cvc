import type { Ga4Config } from "@/lib/line-tracking/connectors";
import type { SendContext, SendResult } from "./senderTypes";
import { conversionTime, sendSignal } from "./senderRuntime";
import { gaSessionFor } from "@/lib/line-tracking/browserIds";

// Statuses that represent a monetary purchase and need a transaction_id.
const PURCHASE_EVENTS = new Set(["purchase", "deal_won"]);

/** From this age an event is dated by us and not by its arrival at GA4. */
const LATE_EVENT_MS = 60_000;

/** GA4 cuts an event parameter value at 100 characters on a standard property. */
const GA4_VALUE_MAX = 100;

function clip(value: string | null | undefined): string | undefined {
  const v = (value ?? "").trim();
  return v ? v.slice(0, GA4_VALUE_MAX) : undefined;
}

/**
 * Click ids in the order the channel rules read them. `platform` is the ad platform the id
 * belongs to; `source` is the name GA4's default channel rules know that platform by;
 * `group` and `medium` are what a click from that platform counts as when the visit carried
 * no UTM medium. GA4 reads a medium of "cpc" or "paid..." as paid traffic.
 */
const CLICK_ID_PLATFORMS = [
  { type: "gclid", platform: "google_ads", source: "google", group: "Paid Search", medium: "cpc" },
  { type: "gbraid", platform: "google_ads", source: "google", group: "Paid Search", medium: "cpc" },
  { type: "wbraid", platform: "google_ads", source: "google", group: "Paid Search", medium: "cpc" },
  { type: "msclkid", platform: "microsoft_ads", source: "bing", group: "Paid Search", medium: "cpc" },
  { type: "fbclid", platform: "meta", source: "facebook", group: "Paid Social", medium: "paid_social" },
  { type: "ttclid", platform: "tiktok", source: "tiktok", group: "Paid Social", medium: "paid_social" },
  { type: "twclid", platform: "x", source: "twitter", group: "Paid Social", medium: "paid_social" },
  { type: "scclid", platform: "snapchat", source: "snapchat", group: "Paid Social", medium: "paid_social" },
  { type: "line_click_id", platform: "line", source: "line", group: "Paid Social", medium: "paid_social" },
] as const;

/** Where a lead came from, as this system recorded it at the click. */
export interface LeadAttribution {
  /** Paid Search / Paid Social / Organic Search / Direct ... (channelService groups). */
  channelGroup?: string;
  source?: string;
  medium?: string;
  campaign?: string;
  adset?: string;
  content?: string;
  keyword?: string;
  /** google_ads / meta / tiktok / microsoft_ads / x / snapchat / line, when a click id exists. */
  adPlatform?: string;
  /** Which click id the lead carries (gclid, fbclid ...). The id itself is never sent to GA4. */
  clickIdType?: string;
  /** Landing page without its query string. */
  landingPage?: string;
  /** Host of the page the visitor came from. */
  referrer?: string;
}

function urlParts(raw: string | undefined): URL | undefined {
  if (!raw) return undefined;
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

/**
 * The lead's own attribution, from the click the lead was matched to.
 *
 * `lead.channel` is "source / medium" and `lead.channelGroup` the group, as channelService
 * wrote them. Two cases are corrected here, both for a lead that carries an ad click id:
 *   - No UTM medium ("google.com / (none)"): GA4's channel rules would not read that as paid,
 *     so the source becomes the platform's name and the medium "cpc" or "paid_social".
 *   - A click id channelService does not read (gbraid, wbraid, the LINE Ads click id): the
 *     stored group is then Direct, Referral or Organic although the visit was an ad click, so
 *     the group and medium of the click id's platform are used.
 */
export function leadAttribution(lead: SendContext["lead"], click?: SendContext["click"]): LeadAttribution {
  const ids: Record<(typeof CLICK_ID_PLATFORMS)[number]["type"], string | null | undefined> = {
    gclid: lead.gclid,
    gbraid: click?.gbraid,
    wbraid: click?.wbraid,
    msclkid: lead.msclkid,
    fbclid: lead.fbclid,
    ttclid: lead.ttclid,
    twclid: lead.twclid,
    scclid: lead.scclid,
    line_click_id: click?.lineClickId,
  };
  const clickId = CLICK_ID_PLATFORMS.find((p) => !!ids[p.type]);

  const storedGroup = clip(lead.channelGroup);
  const storedPaid = (storedGroup ?? "").startsWith("Paid");
  const [channelSource, channelMedium] = (lead.channel ?? "").split(" / ").map((part) => part.trim());
  const hasMedium = !!channelMedium && channelMedium !== "(none)";

  const channelGroup = clickId && !storedPaid ? clickId.group : storedGroup;
  const source = clip(lead.source) ?? clickId?.source ?? clip(channelSource);
  let medium = clip(channelMedium);
  if (clickId && !(storedPaid && hasMedium)) medium = clickId.medium;
  else if (storedPaid && !hasMedium) medium = storedGroup === "Paid Social" ? "paid_social" : "cpc";

  const landing = urlParts(click?.landingUrl);
  return {
    channelGroup,
    source,
    medium,
    campaign: clip(lead.campaign),
    adset: clip(lead.adset),
    content: clip(lead.content),
    keyword: clip(lead.keyword),
    adPlatform: clickId?.platform,
    clickIdType: clickId?.type,
    landingPage: landing ? clip(`${landing.origin}${landing.pathname}`) : undefined,
    referrer: clip(urlParts(click?.referrer)?.hostname.replace(/^www\./, "")),
  };
}

/**
 * Build the GA4 Measurement Protocol payload.
 * Rule: never send raw personal data (no phone/email/name). We use IDs only.
 *
 * GA4 gives an event its source / medium / campaign in two ways:
 *   1. Joining the visitor's web session: the client_id must be the one GA itself gave the
 *      browser and session_id must be that session's id, sent within 24 hours of the session
 *      start. The event then takes the session's own source.
 *   2. A `campaign_details` event, which GA4 applies to the events that follow it.
 * When the session can be joined, GA4's own measurement is left alone. When it cannot (the
 * session is older than 24 hours, or the browser had no GA cookie) the event would land in
 * "Unassigned", so a `campaign_details` event carrying this system's attribution goes first.
 * A Direct lead gets none: there is no source to state.
 *
 * The `lead_*` parameters go out on every event. They are this system's attribution, readable
 * in GA4 reports once registered as event-scoped custom dimensions, and do not depend on the
 * session join. `source`, `campaign` and `keyword` are the UTM values, kept as before;
 * `medium` now goes with `source` so the pair is never half sent.
 *
 * `measurementId` picks the session of that stream; an id from another stream is never sent.
 */
export function buildGa4Payload(ctx: SendContext, measurementId?: string, now: Date = new Date()) {
  const { lead, eventName, value, currency, projectId, click } = ctx;

  // The click row is refreshed when the visitor presses the LINE button, by which time the
  // GA cookie exists; the copy on the lead was taken at page load and is often empty.
  const clientId = click?.gaClientId || lead.gaClientId || `lead.${lead.id}`;
  const sessionId = gaSessionFor(click?.gaSessions, measurementId, now);
  const attribution = leadAttribution(lead, click);
  const params: Record<string, unknown> = {
    currency,
    value,
    project_id: projectId,
    lead_id: lead.id,
    source: lead.source ?? undefined,
    medium: lead.source ? attribution.medium : undefined,
    campaign: lead.campaign ?? undefined,
    keyword: lead.keyword ?? undefined,
    lead_channel_group: attribution.channelGroup,
    lead_channel:
      attribution.source && attribution.medium
        ? clip(`${attribution.source} / ${attribution.medium}`)
        : undefined,
    lead_source: attribution.source,
    lead_medium: attribution.medium,
    lead_campaign: attribution.campaign,
    lead_adset: attribution.adset,
    lead_content: attribution.content,
    lead_keyword: attribution.keyword,
    lead_ad_platform: attribution.adPlatform,
    lead_click_id_type: attribution.clickIdType,
    lead_landing_page: attribution.landingPage,
    lead_referrer: attribution.referrer,
  };
  if (sessionId) {
    params.session_id = sessionId;
    // GA4 asks for both before it shows the event in Realtime and counts it in the session.
    params.engagement_time_msec = 1;
  }
  if (PURCHASE_EVENTS.has(eventName) || eventName === "purchase") {
    params.transaction_id = lead.purchaseId || `txn.${lead.id}`;
  }

  const events: { name: string; params: Record<string, unknown> }[] = [{ name: eventName, params }];
  if (!sessionId && attribution.channelGroup !== "Direct" && attribution.source && attribution.medium) {
    events.unshift({
      name: "campaign_details",
      params: {
        source: attribution.source,
        medium: attribution.medium,
        campaign: attribution.campaign,
        term: attribution.keyword,
        content: attribution.content,
      },
    });
  }

  const payload: Record<string, unknown> = {
    client_id: clientId,
    events,
  };
  // user_id from lineUserId when available (pseudonymous, not PII).
  if (lead.lineUserId) payload.user_id = lead.lineUserId;
  // Only an event that waited states its own time; a fresh one is dated by GA4 on arrival.
  const occurred = conversionTime(ctx, now);
  if (now.getTime() - occurred.getTime() > LATE_EVENT_MS) {
    payload.timestamp_micros = occurred.getTime() * 1000;
  }

  return payload;
}

/**
 * Send to GA4 via Measurement Protocol. REAL sender when measurementId +
 * apiSecret are configured; otherwise returns a mock/skipped result.
 */
export async function sendGa4(
  config: Ga4Config,
  ctx: SendContext
): Promise<SendResult> {
  const payload = buildGa4Payload(ctx, config.measurementId);
  const real = !!(config.measurementId && config.apiSecret);

  if (!real) {
    return {
      ok: true,
      mock: true,
      request: payload,
      response: { note: "GA4 credentials not set — logged in mock mode", status: 0 },
    };
  }

  const url =
    `https://www.google-analytics.com/mp/collect` +
    `?measurement_id=${encodeURIComponent(config.measurementId!)}` +
    `&api_secret=${encodeURIComponent(config.apiSecret!)}`;

  try {
    const res = await fetch(url, {
      method: "POST",
      signal: sendSignal(),
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    // GA4 MP returns 204 No Content on success (no body).
    const text = await res.text().catch(() => "");
    const ok = res.status === 204 || res.status === 200;
    return {
      ok,
      mock: false,
      request: payload,
      response: { status: res.status, body: text || "(empty)" },
      error: ok ? undefined : `GA4 responded ${res.status}: ${text}`,
    };
  } catch (err) {
    return {
      ok: false,
      mock: false,
      request: payload,
      response: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * GA4 Debug validation endpoint — used by the Test Connection action.
 */
export async function testGa4(config: Ga4Config): Promise<{ ok: boolean; message: string }> {
  if (!config.measurementId || !config.apiSecret) {
    return { ok: false, message: "ต้องกรอก Measurement ID และ API Secret" };
  }
  const url =
    `https://www.google-analytics.com/debug/mp/collect` +
    `?measurement_id=${encodeURIComponent(config.measurementId)}` +
    `&api_secret=${encodeURIComponent(config.apiSecret)}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: sendSignal(),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_id: "test.connection",
        events: [{ name: "test_event", params: { debug: true } }],
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      validationMessages?: { description?: string }[];
    };
    const msgs = json.validationMessages ?? [];
    if (msgs.length === 0) return { ok: true, message: "GA4 ตอบรับ payload ถูกต้อง" };
    return { ok: false, message: msgs.map((m) => m.description).join("; ") };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
