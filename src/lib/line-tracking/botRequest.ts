// Tells a machine that opens a public tracking link apart from a customer, so that link
// previews, crawlers and prefetches are not counted as ad clicks or LINE button presses.
// Also holds the small request limit of the public tracking endpoint. Pure: no database.

// Real customers must never match. The LINE in-app browser ("... Line/13.1.0") and the
// Facebook in-app browser ("... [FBAN/FBIOS;FBAV/...]") are ordinary Mozilla user agents,
// so only names that belong to fetchers are listed here.
const BOT_USER_AGENT = new RegExp(
  [
    "facebookexternalhit",
    "facebot",
    // Slackbot, Twitterbot, TelegramBot, Discordbot, LinkedInBot, Googlebot, bingbot and
    // every other "...bot". "Cubot" is an Android phone brand, not a bot.
    "(?<!cu)bot(?![a-z])",
    "slackbot-linkexpanding",
    "whatsapp/",
    "skypeuripreview",
    "crawler",
    "spider",
    "headlesschrome",
    "^curl/",
    "^wget/",
    "^python-requests/",
    "^python-urllib/",
    "^go-http-client/",
    "^node-fetch",
    "^axios/",
  ].join("|"),
  "i"
);

/** The headers a browser or proxy uses to say "nobody has clicked this yet". */
export function requestPurpose(headers: { get(name: string): string | null }): string {
  return ["purpose", "sec-purpose", "x-purpose"].map((name) => headers.get(name) ?? "").join(" ");
}

export function isBotRequest(input: {
  userAgent?: string | null;
  method?: string | null;
  purpose?: string | null;
}): boolean {
  if (input.method?.toUpperCase() === "HEAD") return true;
  if (/prefetch|preview/i.test(input.purpose ?? "")) return true;
  return BOT_USER_AGENT.test(input.userAgent ?? "");
}

/**
 * Fixed-window counter per key, held in memory. Best effort only: every serverless instance
 * has its own memory, so the real limit is higher when several instances are running.
 * The map is bounded so that a flood of addresses cannot grow it without end.
 */
export function createRateLimiter(limit: number, windowMs: number, maxKeys: number) {
  const hits = new Map<string, { start: number; count: number }>();
  return {
    /** True when this call is still within the limit. */
    allow(key: string, now: number = Date.now()): boolean {
      const entry = hits.get(key);
      if (entry && now - entry.start < windowMs) {
        entry.count += 1;
        return entry.count <= limit;
      }
      // Delete first so a renewed key moves to the end of the insertion order.
      hits.delete(key);
      if (hits.size >= maxKeys) {
        const oldest = hits.keys().next();
        if (!oldest.done) hits.delete(oldest.value);
      }
      hits.set(key, { start: now, count: 1 });
      return true;
    },
    size: () => hits.size,
  };
}
