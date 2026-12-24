// Runs the served snippet against a minimal fake page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { GET } from "./route";

interface FakeAnchor {
  tagName: string;
  href: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

function anchor(href: string): FakeAnchor {
  return {
    tagName: "A",
    href,
    getAttribute(name) { return name === "href" ? this.href : null; },
    setAttribute(name, value) { if (name === "href") this.href = value; },
  };
}

async function run(search: string, answer: () => Promise<unknown>, served?: string) {
  const script = {
    src: "https://hub.example.com/embed.js?project=your-project-slug",
    getAttribute: (name: string) => (name === "data-project" ? "your-project-slug" : null),
  };
  const buttons = [anchor("#"), anchor("https://lin.ee/abc")];
  const sent: string[] = [];
  const stored: Record<string, string> = {};
  const context = {
    URL,
    location: { search, href: `https://example.com/${search}` },
    document: {
      currentScript: script,
      cookie: "",
      referrer: "",
      querySelectorAll: (sel: string) => (sel === "[data-line-add]" ? buttons : []),
      addEventListener: () => {},
    },
    window: {},
    navigator: {},
    console: { warn: () => {} },
    localStorage: { getItem: () => null, setItem: (k: string, v: string) => { stored[k] = v; } },
    fetch: async (_url: string, init: { body: string }) => {
      sent.push(init.body);
      const data = await answer();
      return { json: async () => data };
    },
  };
  runInNewContext(served ?? (await GET().text()), context);
  await new Promise((resolve) => setImmediate(resolve));
  return { buttons, sent, stored };
}

test("a malformed % in the page address does not stop the script", async () => {
  const { sent } = await run("?utm_campaign=50%off&utm_source=a%20b", async () => ({ clickId: "clk_1" }));
  const payload = JSON.parse(sent[0]);
  assert.equal(payload.utm_campaign, "50%off");
  assert.equal(payload.utm_source, "a b");
});

test("with a click id the buttons carry it", async () => {
  const { buttons, stored } = await run("", async () => ({ clickId: "clk_1" }));
  for (const b of buttons) {
    assert.equal(b.href, "https://hub.example.com/line/start?project=your-project-slug&click_id=clk_1");
  }
  assert.equal(stored["linehub_click_your-project-slug"], "clk_1");
});

test("a failed or empty tracking answer still wires the buttons, without a click id", async () => {
  for (const answer of [async () => { throw new Error("offline"); }, async () => ({ clickId: null })]) {
    const { buttons, stored } = await run("", answer);
    assert.equal(buttons[0].href, "https://hub.example.com/line/start?project=your-project-slug");
    assert.equal(buttons[1].href, "https://lin.ee/abc");
    assert.deepEqual(stored, {});
  }
});

test("a paused script sends and stores nothing and leaves LINE links alone", async () => {
  const served = await GET().text();
  assert.ok(served.includes("var paused = false;"));
  const { buttons, sent, stored } = await run("?utm_source=a", async () => ({ clickId: "clk_1" }),
    served.replace("var paused = false;", "var paused = true;"));
  assert.deepEqual(sent, []);
  assert.deepEqual(stored, {});
  assert.equal(buttons[0].href, "https://hub.example.com/line/start?project=your-project-slug");
  assert.equal(buttons[1].href, "https://lin.ee/abc");
});
