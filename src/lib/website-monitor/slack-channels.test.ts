import test from "node:test";
import assert from "node:assert/strict";
import { cleanChannelName, destinationKey, fallbackText, parseChannelInput, resolveDestination, type OrgSlack } from "./slack-channels";
import { isBotToken, isChannelId, slackErrorThai } from "./slack";

const HOOK = "https://hooks.slack.com/services/T000/B000/xxxx";
// Made-up values, joined at run time so the file holds no string shaped like a real Slack token.
const FAKE_TOKEN_BODY = ["123456789012", "abcdefghijklmnop"].join("-");
const TOKEN = `xoxb-${FAKE_TOKEN_BODY}`;
const own = { id: "C0AAAAAA1", name: "alerts-site-a" };
const dflt = { id: "C0BBBBBB2", name: "alerts-example" };

const org = (over: Partial<OrgSlack> = {}): OrgSlack => ({ botToken: TOKEN, defaultChannel: dflt, webhookUrl: HOOK, ...over });

test("a monitor with its own channel posts there when the organization has a bot token", () => {
  const d = resolveDestination(org(), own);
  assert.equal(d.via, "channel");
  assert.equal(d.via === "channel" && d.channel.id, own.id);
});

test("without its own channel a monitor uses the default channel", () => {
  const d = resolveDestination(org(), null);
  assert.equal(d.via, "default");
  assert.equal(d.via === "default" && d.channel.id, dflt.id);
});

test("without a bot token everything goes to the webhook, even a monitor that has a channel row", () => {
  assert.deepEqual(resolveDestination(org({ botToken: null }), own), { via: "webhook", webhookUrl: HOOK });
  assert.deepEqual(resolveDestination(org({ botToken: null, defaultChannel: null }), null), { via: "webhook", webhookUrl: HOOK });
});

test("a bot token with no channel and no default falls back to the webhook, and to nothing without one", () => {
  assert.deepEqual(resolveDestination(org({ defaultChannel: null }), null), { via: "webhook", webhookUrl: HOOK });
  assert.deepEqual(resolveDestination(org({ defaultChannel: null, webhookUrl: null }), null), { via: "none" });
});

test("nothing saved means nothing is sent", () => {
  assert.deepEqual(resolveDestination(null, null), { via: "none" });
  assert.deepEqual(resolveDestination(undefined, own), { via: "none" });
  assert.deepEqual(resolveDestination({ botToken: null, defaultChannel: null, webhookUrl: null }, own), { via: "none" });
});

test("a bot destination keeps the webhook for the fallback", () => {
  const d = resolveDestination(org(), own);
  assert.equal(d.via === "channel" && d.webhookUrl, HOOK);
  const noHook = resolveDestination(org({ webhookUrl: null }), own);
  assert.equal(noHook.via === "channel" && noHook.webhookUrl, null);
});

test("events of sites in the same channel share a key; other channels and organizations do not", () => {
  const a = destinationKey("org1", resolveDestination(org(), own));
  const b = destinationKey("org1", resolveDestination(org(), { ...own }));
  const viaDefault = destinationKey("org1", resolveDestination(org(), dflt));
  const defaultToo = destinationKey("org1", resolveDestination(org(), null));
  assert.equal(a, b);
  assert.notEqual(a, viaDefault);
  assert.equal(viaDefault, defaultToo);
  assert.notEqual(a, destinationKey("org2", resolveDestination(org(), own)));
  assert.notEqual(a, destinationKey("org1", resolveDestination(org({ botToken: null }), own)));
  assert.equal(destinationKey("org1", { via: "webhook", webhookUrl: HOOK }), destinationKey("org1", { via: "webhook", webhookUrl: HOOK }));
});

test("the webhook fallback text starts with the warning line and keeps the message", () => {
  const t = fallbackText("alerts-site-a", "บอทยังไม่ได้อยู่ใน channel นี้", ":red_circle: *DOWN* example.com");
  const [first, ...rest] = t.split("\n");
  assert.equal(first, ":warning: ส่งเข้า #alerts-site-a ไม่ได้ (บอทยังไม่ได้อยู่ใน channel นี้) จึงส่งมาที่ channel นี้แทน");
  assert.equal(rest.join("\n"), ":red_circle: *DOWN* example.com");
});

test("channel ids and bot tokens are checked by shape", () => {
  assert.equal(isChannelId("C012ABCDEF"), true);
  assert.equal(isChannelId("G012ABCDEF"), true);
  assert.equal(isChannelId("D012ABCDEF"), false);
  assert.equal(isChannelId("c012abcdef"), false);
  assert.equal(isChannelId("C01"), false);
  assert.equal(isChannelId("C012ABC DEF"), false);
  assert.equal(isBotToken(TOKEN), true);
  assert.equal(isBotToken(`xoxp-${FAKE_TOKEN_BODY}`), false);
  assert.equal(isBotToken("xoxb-short"), false);
  assert.equal(isBotToken("https://hooks.slack.com/services/T/B/x"), false);
});

test("channel names are stored without the leading # and capped at 80 characters", () => {
  assert.equal(cleanChannelName("  #alerts-example "), "alerts-example");
  assert.equal(cleanChannelName("##x"), "x");
  assert.equal(cleanChannelName("a".repeat(120)).length, 80);
  assert.equal(cleanChannelName(42), "");
});

test("the channel value of a request: undefined leaves it, null removes it, an object sets it", () => {
  assert.equal(parseChannelInput(undefined), undefined);
  assert.equal(parseChannelInput(null), null);
  assert.deepEqual(parseChannelInput({ id: " C012ABCDEF ", name: "#alerts-example" }), { id: "C012ABCDEF", name: "alerts-example" });
  assert.throws(() => parseChannelInput({ id: "nope", name: "x" }), /ไม่ถูกต้อง/);
  assert.throws(() => parseChannelInput({ id: "C012ABCDEF", name: "  " }), /ไม่ถูกต้อง/);
  assert.throws(() => parseChannelInput("C012ABCDEF"), /ไม่ถูกต้อง/);
  assert.throws(() => parseChannelInput([]), /ไม่ถูกต้อง/);
});

test("Slack error codes are explained in Thai", () => {
  assert.match(slackErrorThai("not_in_channel"), /\/invite @/);
  assert.match(slackErrorThai("missing_scope"), /chat:write.*chat:write\.public.*channels:read.*groups:read/);
  for (const code of ["invalid_auth", "token_revoked", "account_inactive", "not_authed"]) assert.match(slackErrorThai(code), /token/);
  assert.match(slackErrorThai("is_archived"), /archive/);
  assert.match(slackErrorThai("channel_not_found"), /ไม่พบ channel/);
  assert.match(slackErrorThai("ratelimited"), /จำกัด/);
  assert.equal(slackErrorThai("something_new"), "Slack ตอบ error: something_new");
});
