import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter, isBotRequest, requestPurpose } from "./botRequest";

const CUSTOMERS = [
  // LINE in-app browser
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.21.0",
  "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0 Mobile Safari/537.36 Line/13.1.0/IAB",
  // Facebook and Instagram in-app browsers
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/456.0.0.0;FBBV/1;FBDV/iPhone15,2]",
  "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/456.0.0.0;]",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 325.0.0.0",
  // Ordinary browsers, including a phone brand that contains "bot"
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36",
  "Mozilla/5.0 (Linux; Android 12; CUBOT P60) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Mobile Safari/537.36",
];

const BOTS = [
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  "facebookexternalhit/1.1;line-poker/1.0",
  "Facebot",
  "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
  "Twitterbot/1.0",
  "WhatsApp/2.23.20.0",
  "TelegramBot (like TwitterBot)",
  "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
  "LinkedInBot/1.0 (compatible; Mozilla/5.0)",
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  "SomeCrawler/1.0",
  "ExampleSpider",
  "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/122.0 Safari/537.36",
  "curl/8.4.0",
  "Wget/1.21",
  "python-requests/2.31.0",
];

test("customers in LINE, Facebook and ordinary browsers are not bots", () => {
  for (const userAgent of CUSTOMERS) assert.equal(isBotRequest({ userAgent, method: "GET" }), false, userAgent);
});

test("link previews, crawlers and command line fetchers are bots", () => {
  for (const userAgent of BOTS) assert.equal(isBotRequest({ userAgent, method: "GET" }), true, userAgent);
});

test("an empty or missing user agent is not a bot", () => {
  assert.equal(isBotRequest({ userAgent: "" }), false);
  assert.equal(isBotRequest({ userAgent: null, method: null, purpose: null }), false);
});

test("HEAD and prefetch or preview purposes are bots whatever the user agent", () => {
  const userAgent = CUSTOMERS[0];
  assert.equal(isBotRequest({ userAgent, method: "head" }), true);
  for (const name of ["purpose", "sec-purpose", "x-purpose"]) {
    const headers = new Headers({ [name]: name === "x-purpose" ? "preview" : "prefetch;prerender" });
    assert.equal(isBotRequest({ userAgent, method: "GET", purpose: requestPurpose(headers) }), true, name);
  }
  assert.equal(isBotRequest({ userAgent, purpose: requestPurpose(new Headers()) }), false);
});

test("the rate limiter refuses past the limit, per key, until the window ends", () => {
  const limiter = createRateLimiter(2, 1000, 10);
  assert.equal(limiter.allow("a", 0), true);
  assert.equal(limiter.allow("a", 1), true);
  assert.equal(limiter.allow("a", 2), false);
  assert.equal(limiter.allow("b", 2), true);
  assert.equal(limiter.allow("a", 1000), true);
});

test("the rate limiter map stays bounded", () => {
  const limiter = createRateLimiter(1, 1000, 3);
  for (let i = 0; i < 20; i++) limiter.allow(`key-${i}`, 0);
  assert.equal(limiter.size(), 3);
});
