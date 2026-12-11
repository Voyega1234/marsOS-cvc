import test from "node:test";
import assert from "node:assert/strict";
import { slackListChannels } from "./slack";

// Made-up value, joined at run time so the file holds no string shaped like a real Slack token.
const TOKEN = `xoxb-${["123456789012", "abcdefghijklmnop"].join("-")}`;

interface FakePage {
  status?: number;
  body: Record<string, unknown>;
}

/** Replaces global fetch with a fake Slack: `answer` gets the method name and the cursor of each call. */
async function withSlack<T>(answer: (method: string, cursor: string, call: number) => FakePage, run: (calls: string[]) => Promise<T>): Promise<T> {
  const calls: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    const url = new URL(String(input));
    const method = url.pathname.split("/").pop() || "";
    const cursor = url.searchParams.get("cursor") || "";
    calls.push(`${method}?limit=${url.searchParams.get("limit")}&cursor=${cursor}`);
    const page = answer(method, cursor, calls.length);
    return new Response(JSON.stringify(page.body), { status: page.status ?? 200, headers: { "content-type": "application/json", "retry-after": "0" } });
  }) as typeof fetch;
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = real;
  }
}

const ch = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, is_private: false, is_member: false, ...extra });
const page = (channels: unknown[], next = "") => ({ body: { ok: true, channels, response_metadata: { next_cursor: next } } });

test("a channel the bot was invited to is listed even when the full listing never reaches it", async () => {
  await withSlack(
    (method) => {
      if (method === "users.conversations") return page([ch("C_NEW", "client-new-site", { is_member: undefined })]);
      // The full listing never ends and never contains the new channel.
      return page([ch("C_OLD", "client-old")], "more");
    },
    async (calls) => {
      const r = await slackListChannels(TOKEN);
      assert.equal(r.ok, true);
      assert.equal(r.truncated, true);
      assert.deepEqual(r.channels.map((c) => c.name), ["client-new-site", "client-old"]);
      assert.equal(r.channels[0].isMember, true);
      assert.equal(r.channels[1].isMember, false);
      assert.equal(calls.filter((c) => c.startsWith("conversations.list")).length, 20);
      assert.ok(calls[0].startsWith("users.conversations?limit=200"));
      assert.ok(calls[1].startsWith("conversations.list?limit=999"));
    },
  );
});

test("short and empty pages with a next cursor are followed to the end", async () => {
  await withSlack(
    (method, cursor) => {
      if (method === "users.conversations") return page([]);
      if (cursor === "") return page([], "p2");
      if (cursor === "p2") return page([ch("C2", "beta", { is_private: true, is_member: true })], "p3");
      return page([ch("C1", "alpha"), ch("C3", "old", { is_archived: true })]);
    },
    async () => {
      const r = await slackListChannels(TOKEN);
      assert.equal(r.ok, true);
      assert.equal(r.truncated, false);
      assert.deepEqual(r.channels, [
        { id: "C1", name: "alpha", isPrivate: false, isMember: false },
        { id: "C2", name: "beta", isPrivate: true, isMember: true },
      ]);
    },
  );
});

test("the same channel from both listings appears once and keeps the member flag", async () => {
  await withSlack(
    (method) => (method === "users.conversations" ? page([ch("C1", "alpha")]) : page([ch("C1", "alpha"), ch("C2", "beta")])),
    async () => {
      const r = await slackListChannels(TOKEN);
      assert.deepEqual(r.channels.map((c) => `${c.id}:${c.isMember}`), ["C1:true", "C2:false"]);
      assert.equal(r.truncated, false);
    },
  );
});

test("when the full listing is rate limited the bot's own channels still come back, marked as cut short", async () => {
  await withSlack(
    (method) => (method === "users.conversations" ? page([ch("C1", "alpha")]) : { status: 429, body: { ok: false, error: "ratelimited" } }),
    async (calls) => {
      const r = await slackListChannels(TOKEN);
      assert.equal(r.ok, true);
      assert.equal(r.truncated, true);
      assert.deepEqual(r.channels.map((c) => c.id), ["C1"]);
      // One retry after the 429, then it gives up on the full listing.
      assert.equal(calls.filter((c) => c.startsWith("conversations.list")).length, 2);
    },
  );
});

test("the full listing alone is enough when the bot's own listing fails", async () => {
  await withSlack(
    (method) => (method === "users.conversations" ? { body: { ok: false, error: "missing_scope" } } : page([ch("C1", "alpha")])),
    async () => {
      const r = await slackListChannels(TOKEN);
      assert.equal(r.ok, true);
      assert.equal(r.truncated, false);
      assert.equal(r.channels.length, 1);
    },
  );
});

test("an error from both listings is reported in Thai with no channels", async () => {
  await withSlack(
    () => ({ body: { ok: false, error: "invalid_auth" } }),
    async () => {
      const r = await slackListChannels(TOKEN);
      assert.equal(r.ok, false);
      assert.equal(r.channels.length, 0);
      assert.ok(r.error && /[ก-๙]/.test(r.error));
    },
  );
});
