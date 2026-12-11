import test from "node:test";
import assert from "node:assert/strict";
import { isLayoutRefusal, postSlack, slackPostMessage, type SlackBlockTiers } from "./slack";

// Made-up values, joined at run time so the file holds no string shaped like a real Slack secret.
const TOKEN = `xoxb-${["123456789012", "abcdefghijklmnop"].join("-")}`;
const WEBHOOK = `https://hooks.slack.com/${["services", "T000", "B000", "abcdefgh"].join("/")}`;

const TIERS: SlackBlockTiers = [
  [{ type: "layout" }, { type: "data_table" }],
  [{ type: "section" }, { type: "data_table" }],
  [{ type: "section" }, { type: "table" }],
];

interface Sent {
  blocks: string[] | null;
  text: string;
}

/** Replaces global fetch: `answer` gets each request body and returns the HTTP status and the JSON body. */
async function withSlack<T>(answer: (sent: Sent, call: number) => { status?: number; body?: unknown }, run: (sent: Sent[]) => Promise<T>): Promise<T> {
  const sent: Sent[] = [];
  const real = globalThis.fetch;
  const silenced = console.warn;
  globalThis.fetch = (async (_input: unknown, init?: { body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}") as { text: string; blocks?: { type: string }[] };
    const s = { text: body.text, blocks: body.blocks ? body.blocks.map((b) => b.type) : null };
    sent.push(s);
    const a = answer(s, sent.length);
    return new Response(JSON.stringify(a.body ?? { ok: true }), { status: a.status ?? 200, headers: { "content-type": "application/json", "retry-after": "0" } });
  }) as typeof fetch;
  console.warn = () => undefined;
  try {
    return await run(sent);
  } finally {
    globalThis.fetch = real;
    console.warn = silenced;
  }
}

test("a refused layout is a reason to try a simpler one; a delivery failure is not", () => {
  for (const code of ["invalid_blocks", "invalid_blocks_format", "invalid_arguments", "msg_too_long", "http_400"]) {
    assert.equal(isLayoutRefusal(code), true, code);
  }
  for (const code of ["channel_not_found", "not_in_channel", "is_archived", "invalid_auth", "token_revoked", "missing_scope", "ratelimited", "timeout", "network", "http_500", "http_503"]) {
    assert.equal(isLayoutRefusal(code), false, code);
  }
  assert.equal(isLayoutRefusal(null), false);
});

test("the bot token send uses the richest layout when Slack accepts it", async () => {
  await withSlack(
    () => ({ body: { ok: true } }),
    async (sent) => {
      const r = await slackPostMessage(TOKEN, "C0123456789", "plain", TIERS);
      assert.equal(r.ok, true);
      assert.equal(sent.length, 1);
      assert.deepEqual(sent[0].blocks, ["layout", "data_table"]);
      assert.equal(sent[0].text, "plain");
    },
  );
});

test("the bot token send steps down one layout at a time and ends on plain text", async () => {
  await withSlack(
    (s) => (s.blocks ? { body: { ok: false, error: "invalid_blocks" } } : { body: { ok: true } }),
    async (sent) => {
      const r = await slackPostMessage(TOKEN, "C0123456789", "plain", TIERS);
      assert.equal(r.ok, true);
      assert.deepEqual(sent.map((s) => (s.blocks ? s.blocks.join("+") : "text")), ["layout+data_table", "section+data_table", "section+table", "text"]);
    },
  );
});

test("the bot token send stops at the first layout Slack accepts", async () => {
  await withSlack(
    (_s, call) => (call === 1 ? { body: { ok: false, error: "invalid_blocks" } } : { body: { ok: true } }),
    async (sent) => {
      const r = await slackPostMessage(TOKEN, "C0123456789", "plain", TIERS);
      assert.equal(r.ok, true);
      assert.equal(sent.length, 2);
      assert.deepEqual(sent[1].blocks, ["section", "data_table"]);
    },
  );
});

test("the bot token send does not repeat a message the channel cannot receive", async () => {
  await withSlack(
    () => ({ body: { ok: false, error: "not_in_channel" } }),
    async (sent) => {
      const r = await slackPostMessage(TOKEN, "C0123456789", "plain", TIERS);
      assert.equal(r.ok, false);
      assert.equal(r.code, "not_in_channel");
      assert.equal(sent.length, 1);
    },
  );
});

test("without layouts the bot token send is one plain message", async () => {
  await withSlack(
    () => ({ body: { ok: true } }),
    async (sent) => {
      const r = await slackPostMessage(TOKEN, "C0123456789", "plain");
      assert.equal(r.ok, true);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].blocks, null);
    },
  );
});

test("the webhook send steps down on HTTP 400 and ends on plain text", async () => {
  await withSlack(
    (s) => (s.blocks ? { status: 400 } : { status: 200 }),
    async (sent) => {
      const r = await postSlack(WEBHOOK, "plain", TIERS);
      assert.equal(r.ok, true);
      assert.deepEqual(sent.map((s) => (s.blocks ? s.blocks.join("+") : "text")), ["layout+data_table", "section+data_table", "section+table", "text"]);
    },
  );
});

test("the webhook send does not retry a failure that is not about the layout", async () => {
  await withSlack(
    () => ({ status: 404 }),
    async (sent) => {
      const r = await postSlack(WEBHOOK, "plain", TIERS);
      assert.equal(r.ok, false);
      assert.equal(r.status, 404);
      assert.equal(sent.length, 1);
    },
  );
});
