import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mergeConnectionPatch,
  needsSealing,
  openConnectionConfig,
  readConnectionConfig,
  sealConnectionConfig,
} from "./connectionSecrets";

const PLAIN = JSON.stringify({ accessToken: "test-token", pixelId: "123" });

function withKey<T>(key: string | undefined, run: () => T): T {
  const before = process.env.WP_ENCRYPTION_KEY;
  if (key === undefined) delete process.env.WP_ENCRYPTION_KEY;
  else process.env.WP_ENCRYPTION_KEY = key;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env.WP_ENCRYPTION_KEY;
    else process.env.WP_ENCRYPTION_KEY = before;
  }
}

const sealed = withKey("throwaway-key-a", () => sealConnectionConfig(PLAIN));

test("round trip keeps the JSON and hides the values", () => {
  assert.ok(sealed.startsWith("enc:v1:"));
  assert.ok(!sealed.includes("test-token"));
  assert.equal(withKey("throwaway-key-a", () => openConnectionConfig(sealed)), PLAIN);
  assert.equal(needsSealing(sealed), false);
});

test("legacy plain and empty rows read as they are", () => {
  withKey("throwaway-key-a", () => {
    assert.equal(openConnectionConfig(PLAIN), PLAIN);
    assert.equal(openConnectionConfig(null), "{}");
    assert.equal(sealConnectionConfig("{}"), "{}");
  });
  assert.equal(needsSealing(PLAIN), true);
  assert.equal(needsSealing("{}"), false);
});

test("missing key: a write stays plain, a read of a sealed row is unreadable, not thrown", () => {
  withKey(undefined, () => {
    assert.equal(sealConnectionConfig(PLAIN), PLAIN);
    assert.equal(openConnectionConfig(sealed, "p1/META_ADS"), "{}");
    assert.deepEqual(readConnectionConfig(sealed, "p1/META_ADS"), { ok: false });
  });
});

test("wrong key is unreadable and saving over the row is refused", () => {
  withKey("throwaway-key-b", () => {
    assert.equal(openConnectionConfig(sealed, "p2/META_ADS"), "{}");
    assert.deepEqual(mergeConnectionPatch(sealed, { pixelId: "999" }), { ok: false });
  });
  withKey(undefined, () => assert.deepEqual(mergeConnectionPatch(sealed, { pixelId: "999" }), { ok: false }));
});

test("merge keeps a stored secret when the field is left blank", () => {
  withKey("throwaway-key-a", () => {
    assert.deepEqual(mergeConnectionPatch(sealed, { accessToken: "", pixelId: "999" }), {
      ok: true,
      merged: { accessToken: "test-token", pixelId: "999" },
    });
  });
});
