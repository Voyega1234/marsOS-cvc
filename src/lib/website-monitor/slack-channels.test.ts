import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_CHANNELS_PER_KIND,
  channelsFor,
  cleanChannelName,
  destinationKey,
  fallbackText,
  mergeChannelSet,
  mergeSendResults,
  parseChannelInput,
  parseChannelsInput,
  resolveDestination,
  resolveDestinations,
  type MonitorChannelSet,
  type OrgSlack,
  type SlackSendResult,
} from "./slack-channels";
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

// ---------------------------------------------------------------------------
// Several channels per site, separate Site Audit channels
// ---------------------------------------------------------------------------

const second = { id: "C0CCCCCC3", name: "alerts-site-b" };
const auditA = { id: "C0DDDDDD4", name: "audit-site-a" };

test("a list of channels of a request: undefined leaves it, null or [] removes all, duplicates are dropped", () => {
  assert.equal(parseChannelsInput(undefined), undefined);
  assert.deepEqual(parseChannelsInput(null), []);
  assert.deepEqual(parseChannelsInput([]), []);
  assert.deepEqual(parseChannelsInput([{ id: " C012ABCDEF ", name: "#alerts-example" }, { id: "C0AAAAAA1", name: "x" }]), [
    { id: "C012ABCDEF", name: "alerts-example" },
    { id: "C0AAAAAA1", name: "x" },
  ]);
  assert.deepEqual(parseChannelsInput([own, { ...own, name: "other name" }, second]), [own, second]);
});

test("a list of channels of a request: bad shapes and too many channels are a 400", () => {
  assert.throws(() => parseChannelsInput("C012ABCDEF"), /ไม่ถูกต้อง/);
  assert.throws(() => parseChannelsInput({ id: "C012ABCDEF", name: "x" }), /ไม่ถูกต้อง/);
  assert.throws(() => parseChannelsInput([null]), /ไม่ถูกต้อง/);
  assert.throws(() => parseChannelsInput(["C012ABCDEF"]), /ไม่ถูกต้อง/);
  assert.throws(() => parseChannelsInput([{ id: "nope", name: "x" }]), /ไม่ถูกต้อง/);
  const many = Array.from({ length: MAX_CHANNELS_PER_KIND + 1 }, (_, i) => ({ id: `C0000000${String(i).padStart(2, "0")}`, name: `c${i}` }));
  assert.throws(() => parseChannelsInput(many), /ไม่เกิน/);
  assert.equal(parseChannelsInput(many.slice(0, MAX_CHANNELS_PER_KIND))?.length, MAX_CHANNELS_PER_KIND);
  try {
    parseChannelsInput("x");
  } catch (e) {
    assert.equal((e as { status?: number }).status, 400);
  }
});

test("channelsFor: each kind has only its own channels, Site Audit never borrows the Website Monitor ones", () => {
  const set: MonitorChannelSet = { monitor: [own, second], audit: [auditA] };
  assert.deepEqual(channelsFor(set, "monitor"), [own, second]);
  assert.deepEqual(channelsFor(set, "audit"), [auditA]);
  assert.deepEqual(channelsFor({ monitor: [own, second], audit: [] }, "audit"), []);
  assert.deepEqual(channelsFor({ monitor: [], audit: [auditA] }, "monitor"), []);
  assert.deepEqual(channelsFor({ monitor: [], audit: [] }, "audit"), []);
  assert.deepEqual(channelsFor(null, "monitor"), []);
  assert.deepEqual(channelsFor(undefined, "audit"), []);
});

test("resolveDestinations: one destination per channel with a bot token, else default, webhook or none", () => {
  const two = resolveDestinations(org(), [own, second]);
  assert.equal(two.length, 2);
  assert.deepEqual(two.map((d) => d.via === "channel" && d.channel.id), [own.id, second.id]);
  assert.equal(two[0].via === "channel" && two[0].webhookUrl, HOOK);
  const viaDefault = resolveDestinations(org(), []);
  assert.equal(viaDefault.length, 1);
  assert.equal(viaDefault[0].via, "default");
  assert.deepEqual(resolveDestinations(org({ botToken: null }), [own, second]), [{ via: "webhook", webhookUrl: HOOK }]);
  assert.deepEqual(resolveDestinations(org({ defaultChannel: null }), []), [{ via: "webhook", webhookUrl: HOOK }]);
  assert.deepEqual(resolveDestinations(org({ defaultChannel: null, webhookUrl: null }), []), [{ via: "none" }]);
  assert.deepEqual(resolveDestinations(null, [own]), [{ via: "none" }]);
  assert.deepEqual(resolveDestinations(undefined, []), [{ via: "none" }]);
});

test("resolveDestinations for the Site Audit report: its own channels through the bot, never the default channel or the webhook", () => {
  const picked = resolveDestinations(org(), [auditA, second], "audit");
  assert.deepEqual(picked.map((d) => d.via === "channel" && d.channel.id), [auditA.id, second.id]);
  // A failed post of the report does not go to the webhook (the uptime channel).
  assert.equal(picked.every((d) => d.via === "channel" && d.webhookUrl === null), true);
  // No Site Audit channel: nothing is sent, although the organization has a default channel and a webhook.
  assert.deepEqual(resolveDestinations(org(), [], "audit"), [{ via: "none" }]);
  assert.deepEqual(resolveDestinations(org(), channelsFor({ monitor: [own], audit: [] }, "audit"), "audit"), [{ via: "none" }]);
  // No bot token: the picked channels cannot be reached, and the webhook is not used in their place.
  assert.deepEqual(resolveDestinations(org({ botToken: null }), [auditA], "audit"), [{ via: "none" }]);
  assert.deepEqual(resolveDestinations(null, [auditA], "audit"), [{ via: "none" }]);
  // The Website Monitor routing is unchanged.
  assert.equal(resolveDestinations(org(), [], "monitor")[0].via, "default");
  assert.deepEqual(resolveDestinations(org({ botToken: null }), [own], "monitor"), [{ via: "webhook", webhookUrl: HOOK }]);
});

test("resolveDestination of one channel gives the same answer as before", () => {
  assert.deepEqual(resolveDestination(org(), own), resolveDestinations(org(), [own])[0]);
  assert.deepEqual(resolveDestination(org(), null), resolveDestinations(org(), [])[0]);
});

test("every channel of a site has its own destination key, so each gets its own combined message", () => {
  const keys = resolveDestinations(org(), [own, second]).map((d) => destinationKey("org1", d));
  assert.equal(new Set(keys).size, 2);
});

test("mergeChannelSet: the first channel then the extras by position; audit rows only in the audit list", () => {
  const set = mergeChannelSet(own, [
    { kind: "monitor", channelId: "C0EEEEEE5", channelName: "third", position: 2 },
    { kind: "audit", channelId: auditA.id, channelName: auditA.name, position: 0 },
    { kind: "monitor", channelId: second.id, channelName: second.name, position: 1 },
  ]);
  assert.deepEqual(set.monitor.map((c) => c.id), [own.id, second.id, "C0EEEEEE5"]);
  assert.deepEqual(set.audit, [auditA]);
});

test("mergeChannelSet: no first channel, empty input and repeated ids", () => {
  assert.deepEqual(mergeChannelSet(null, []), { monitor: [], audit: [] });
  const set = mergeChannelSet(null, [
    { kind: "monitor", channelId: second.id, channelName: second.name, position: 1 },
    { kind: "monitor", channelId: second.id, channelName: "again", position: 2 },
  ]);
  assert.deepEqual(set.monitor, [second]);
  assert.deepEqual(mergeChannelSet(own, [{ kind: "monitor", channelId: own.id, channelName: own.name, position: 1 }]).monitor, [own]);
});

const sent = (name: string): SlackSendResult => ({ ok: true, error: null, via: "channel", channelName: name });
const failed = (name: string | null, error: string): SlackSendResult => ({ ok: false, error, via: name ? "channel" : "webhook", channelName: name });

test("mergeSendResults: one result is returned unchanged, none is a failure", () => {
  const one = sent("a");
  assert.equal(mergeSendResults([one]), one);
  const bad = failed("a", "บอทยังไม่ได้อยู่ใน channel นี้");
  assert.equal(mergeSendResults([bad]), bad);
  const none = mergeSendResults([]);
  assert.equal(none.ok, false);
  assert.equal(none.via, "none");
  assert.equal(none.channelName, null);
});

test("mergeSendResults: all delivered gives every name and no error", () => {
  const r = mergeSendResults([sent("a"), sent("b"), sent("c")]);
  assert.deepEqual(r, { ok: true, error: null, via: "channel", channelName: "a, #b, #c" });
  assert.equal(`#${r.channelName}`, "#a, #b, #c");
});

test("mergeSendResults: some delivered is ok, with the failures named", () => {
  const r = mergeSendResults([sent("a"), failed("b", "บอทยังไม่ได้อยู่ใน channel นี้"), failed("c", "ไม่พบ channel")]);
  assert.equal(r.ok, true);
  assert.equal(r.channelName, "a");
  assert.equal(r.error, "#b: บอทยังไม่ได้อยู่ใน channel นี้ · #c: ไม่พบ channel");
});

test("mergeSendResults: nothing delivered is a failure, via is the first destination's", () => {
  const r = mergeSendResults([failed("a", "x"), failed("b", "y")]);
  assert.equal(r.ok, false);
  assert.equal(r.via, "channel");
  assert.equal(r.channelName, null);
  assert.equal(r.error, "#a: x · #b: y");
  assert.equal(mergeSendResults([failed(null, "webhook down"), failed("b", "y")]).error, "webhook down · #b: y");
});
