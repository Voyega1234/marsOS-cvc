import { test } from "node:test";
import assert from "node:assert/strict";
import { connectionCopyConfig } from "./connectionCopy";
import { CONNECTOR_META } from "./connectors";
import { CONNECTION_TYPES } from "./enums";

test("connectionCopyConfig: no secret field survives the copy", () => {
  for (const type of CONNECTION_TYPES) {
    const fields = CONNECTOR_META[type].fields;
    const filled = JSON.stringify(Object.fromEntries(fields.map((f) => [f.key, `value-${f.key}`])));
    const copy = JSON.parse(connectionCopyConfig(type, filled) ?? "{}") as Record<string, string>;
    for (const f of fields) if (f.secret) assert.equal(copy[f.key], undefined, `${type}.${f.key}`);
  }
});

test("connectionCopyConfig: keeps plain fields, drops relayToken and unknown keys", () => {
  const got = connectionCopyConfig("LINE", JSON.stringify({ oaId: "@example", relayToken: "x", legacyToken: "y" }));
  assert.equal(got, JSON.stringify({ oaId: "@example" }));
});

test("connectionCopyConfig: the Google Sheet is not copied", () => {
  assert.equal(connectionCopyConfig("GOOGLE_SHEET", JSON.stringify({ sheetId: "abc" })), null);
});

test("connectionCopyConfig: unreadable config copies as empty", () => {
  assert.equal(connectionCopyConfig("GA4", "not json"), "{}");
});
