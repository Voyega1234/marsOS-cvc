/** Run: WP_ENCRYPTION_KEY=test npx tsx src/lib/backlink-management/asana-oauth.test.ts — ไม่เรียก Asana / ฐานข้อมูลจริง */
process.env.WP_ENCRYPTION_KEY ||= "unit-test-key";

import crypto from "crypto";
import {
  CALLBACK_PATH, STATE_MAX_AGE_SEC, buildAuthorizeUrl, checkState, oauthConfig, openState, parseTokenResponse,
  pkceChallenge, randomToken, redirectUriFor, sameState, sealState, OAuthError, type OAuthState,
} from "./asana-oauth";
import { asActor, buildAuth, isPermissionError } from "./asana-actor";
import { AsanaError } from "./asana";
import { CATEGORY_LABELS, effectiveCategory, googleTitleFromHtml, parseCategory } from "./attachments";

let n = 0;
function assert(cond: unknown, msg: string) {
  n++;
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

async function main() {
  // ── config ──
  const saved = { id: process.env.ASANA_OAUTH_CLIENT_ID, secret: process.env.ASANA_OAUTH_CLIENT_SECRET, scopes: process.env.ASANA_OAUTH_SCOPES, redirect: process.env.ASANA_OAUTH_REDIRECT_URI };
  delete process.env.ASANA_OAUTH_CLIENT_ID;
  delete process.env.ASANA_OAUTH_CLIENT_SECRET;
  delete process.env.ASANA_OAUTH_SCOPES;
  delete process.env.ASANA_OAUTH_REDIRECT_URI;
  assert(oauthConfig() === null, "no env = feature off");
  process.env.ASANA_OAUTH_CLIENT_ID = " cid ";
  assert(oauthConfig() === null, "secret missing = off");
  process.env.ASANA_OAUTH_CLIENT_SECRET = "sec";
  const cfg = oauthConfig();
  assert(cfg?.clientId === "cid" && cfg.clientSecret === "sec", "config trimmed");
  assert(cfg?.scopes.includes("tasks:write") && cfg.scopes.includes("attachments:write"), "default scopes");
  process.env.ASANA_OAUTH_SCOPES = "  tasks:read   tasks:write ";
  assert(oauthConfig()?.scopes === "tasks:read tasks:write", "scope override normalised");

  assert(redirectUriFor("https://app.example.com/") === `https://app.example.com${CALLBACK_PATH}`, "redirect from origin, trailing slash");
  process.env.ASANA_OAUTH_REDIRECT_URI = "https://fixed.example.com/cb";
  assert(redirectUriFor("https://other.example.com") === "https://fixed.example.com/cb", "fixed redirect wins");

  // ── PKCE + URL ──
  const v = randomToken(32);
  assert(/^[A-Za-z0-9_-]{43}$/.test(v), "verifier 43 url-safe chars");
  assert(randomToken(32) !== v, "random tokens differ");
  const expected = crypto.createHash("sha256").update(v).digest("base64url");
  assert(pkceChallenge(v) === expected, "S256 challenge");
  assert(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") === "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", "RFC 7636 vector");

  const url = new URL(buildAuthorizeUrl({ clientId: "cid", redirectUri: "https://a.example.com/cb?x=1&y=2", state: "st&ate", codeChallenge: "ch", scopes: "tasks:read tasks:write" }));
  assert(url.origin === "https://app.asana.com" && url.pathname === "/-/oauth_authorize", "authorize endpoint");
  assert(url.searchParams.get("response_type") === "code", "response_type");
  assert(url.searchParams.get("redirect_uri") === "https://a.example.com/cb?x=1&y=2", "redirect encoded");
  assert(url.searchParams.get("state") === "st&ate", "state encoded");
  assert(url.searchParams.get("code_challenge_method") === "S256", "S256");
  assert(url.searchParams.get("scope") === "tasks:read tasks:write", "scope");
  assert(!url.toString().includes("sec"), "secret never in authorize URL");

  // ── sealed state cookie ──
  const now = Date.now();
  const st: OAuthState = { s: "S1", v, u: "user-1", o: "org-1", r: "https://a.example.com/cb", t: now };
  const sealed = sealState(st);
  assert(!sealed.includes(v) && !sealed.includes("user-1"), "cookie is encrypted");
  assert(sealState(st) !== sealed, "fresh IV each seal");
  const opened = openState(sealed);
  assert(opened && opened.s === "S1" && opened.v === v && opened.u === "user-1" && opened.t === now, "round trip");
  const parts = sealed.split(".");
  const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
  assert(openState([parts[0], parts[1], flip(parts[2])].join(".")) === null, "tampered ciphertext rejected");
  assert(openState([parts[0], flip(parts[1]), parts[2]].join(".")) === null, "tampered tag rejected");
  assert(openState("") === null && openState(undefined) === null && openState("a.b") === null && openState("x.y.z") === null, "garbage rejected");
  const prevKey = process.env.WP_ENCRYPTION_KEY;
  process.env.WP_ENCRYPTION_KEY = "another-key";
  assert(openState(sealed) === null, "other key cannot open");
  process.env.WP_ENCRYPTION_KEY = prevKey;

  const me = { userId: "user-1", orgId: "org-1" };
  assert(checkState(st, "S1", me, now + 1000) === "ok", "valid state");
  assert(checkState(null, "S1", me, now) === "missing", "no cookie");
  assert(checkState(st, "S1", me, now + STATE_MAX_AGE_SEC * 1000 + 1) === "expired", "expired");
  assert(checkState(st, "S1", me, now - 120_000) === "expired", "future-dated rejected");
  assert(checkState(st, "S1", { userId: "user-2", orgId: "org-1" }, now) === "mismatch", "other user");
  assert(checkState(st, "S1", { userId: "user-1", orgId: "org-2" }, now) === "mismatch", "other org");
  assert(checkState(st, "S2", me, now) === "mismatch", "wrong state");
  assert(checkState(st, "", me, now) === "mismatch", "empty query state");
  assert(!sameState("", ""), "empty never equal");
  assert(sameState("abc", "abc") && !sameState("abc", "abd") && !sameState("abc", "abcd"), "sameState");

  // ── token response ──
  const t = parseTokenResponse({ access_token: "AT", refresh_token: "RT", expires_in: 3600, data: { gid: "123", name: "Somchai", email: "s@example.com" } });
  assert(t.accessToken === "AT" && t.refreshToken === "RT" && t.expiresInSec === 3600, "token set");
  assert(t.user?.gid === "123" && t.user.name === "Somchai" && t.user.email === "s@example.com", "user info");
  const t2 = parseTokenResponse({ access_token: "AT", data: { id: 99 } });
  assert(t2.refreshToken === "" && t2.expiresInSec === 3600 && t2.user?.gid === "99", "refresh grant shape + id fallback");
  assert(parseTokenResponse({ access_token: "AT", expires_in: -5 }).expiresInSec === 3600 && parseTokenResponse({ access_token: "AT" }).user === null, "bad expiry/no user");
  let threw: unknown = null;
  try { parseTokenResponse({ error: "invalid_grant" }); } catch (e) { threw = e; }
  assert(threw instanceof OAuthError && threw.code === "bad_response", "no access token = error");

  // ── actor token order ──
  assert(buildAuth(null, null) === null, "no tokens");
  const a1 = buildAuth("ORG", "USR")!;
  assert(a1.read === "ORG" && a1.write.join() === "USR,ORG" && a1.asUser, "user first, org reads");
  const a2 = buildAuth("ORG", null)!;
  assert(a2.read === "ORG" && a2.write.join() === "ORG" && !a2.asUser, "org only");
  const a3 = buildAuth(null, "USR")!;
  assert(a3.read === "USR" && a3.write.join() === "USR", "user only");
  assert(buildAuth("SAME", "SAME")!.write.length === 1, "dedupe");

  assert(isPermissionError(new AsanaError(403, "x")) && isPermissionError(new AsanaError(404, "x")) && isPermissionError(new AsanaError(401, "x")), "401/403/404 fall back");
  assert(!isPermissionError(new AsanaError(0, "x")) && !isPermissionError(new AsanaError(500, "x")) && !isPermissionError(new AsanaError(429, "x")) && !isPermissionError(new Error("x")), "network/5xx/429 do not");

  const calls: string[] = [];
  const r1 = await asActor(a1, async (tok) => { calls.push(tok); if (tok === "USR") throw new AsanaError(403, "no access"); return tok; });
  assert(r1 === "ORG" && calls.join() === "USR,ORG", "403 falls back to org");
  calls.length = 0;
  let err: unknown = null;
  try { await asActor(a1, async (tok) => { calls.push(tok); throw new AsanaError(500, "down"); }); } catch (e) { err = e; }
  assert(err instanceof AsanaError && err.status === 500 && calls.join() === "USR", "5xx: no second write");
  calls.length = 0;
  err = null;
  try { await asActor(a1, async (tok) => { calls.push(tok); throw new AsanaError(404, "nf"); }); } catch (e) { err = e; }
  assert(err instanceof AsanaError && err.status === 404 && calls.join() === "USR,ORG", "both fail: last error thrown");
  calls.length = 0;
  assert((await asActor(a1, async (tok) => { calls.push(tok); return 1; })) === 1 && calls.join() === "USR", "success uses user only");

  // ── attachment categories ──
  assert(parseCategory("article") === "article" && parseCategory("image") === "image", "valid categories");
  assert(parseCategory("Article") === "" && parseCategory(null) === "" && parseCategory(1) === "" && parseCategory("") === "", "invalid categories");
  assert(effectiveCategory("article", "image/png") === "article", "stored wins");
  assert(effectiveCategory("", "image/jpeg") === "image" && effectiveCategory(null, "application/pdf") === "article", "legacy guessed from mime");
  assert(effectiveCategory(undefined, "application/x-link") === "article", "legacy link = article");
  assert(CATEGORY_LABELS.article === "ไฟล์บทความ" && CATEGORY_LABELS.image === "ไฟล์รูป", "labels");

  assert(googleTitleFromHtml("<title>บทความ SEO รอบ 3 - Google Docs</title>") === "บทความ SEO รอบ 3", "docs title");
  assert(googleTitleFromHtml("<html><title>\n  banner&amp;cover.png – Google Drive\n</title>") === "banner&cover.png", "drive title + entities");
  assert(googleTitleFromHtml("<title>Q4 plan - Google Sheets</title>") === "Q4 plan", "sheets title");
  assert(googleTitleFromHtml("<title>Google Drive: Sign-in</title>") === "", "sign-in page");
  assert(googleTitleFromHtml("<title>Meet Google Drive – One place for all your files</title>") === "", "marketing page");
  assert(googleTitleFromHtml("<title>Sign-in - Google Docs</title>") === "", "sign-in with suffix");
  assert(googleTitleFromHtml("<title>Random page</title>") === "", "non-google title ignored");
  assert(googleTitleFromHtml("no title here") === "", "no title");

  for (const [k, val] of Object.entries({ ASANA_OAUTH_CLIENT_ID: saved.id, ASANA_OAUTH_CLIENT_SECRET: saved.secret, ASANA_OAUTH_SCOPES: saved.scopes, ASANA_OAUTH_REDIRECT_URI: saved.redirect })) {
    if (val === undefined) delete process.env[k]; else process.env[k] = val;
  }
  console.log(`asana-oauth tests: ${n} assertions passed`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
