import { test } from "node:test";
import assert from "node:assert/strict";
import { availableActions, downloadURL, type Release } from "@/lib/fugue/package-releases";

const row: Release = {
  version: "1.0.0", repository: "sample/tool", revision: "a".repeat(40), state: "building",
  created_at: new Date().toISOString(), automatic: false, events: [],
  jobs: [{ target: "linux-x64", state: "queued", attempt: 0 }],
};

test("only complete builds can publish and started publication cannot be discarded", () => {
  assert.deepEqual(availableActions(row), ["cancel"]);
  assert.deepEqual(availableActions({ ...row, state: "ready" }), ["publish", "cancel"]);
  assert.deepEqual(availableActions({ ...row, state: "failed", jobs: [
    { target: "publish", attempt: 1, state: "expired" },
  ] }), ["retry"]);
  assert.deepEqual(availableActions({ ...row, state: "published" }), []);
});

test("only direct HTTPS artifact links are offered", () => {
  for (const raw of ["javascript:void(0)", "file:///private/a", "https://a:b@example.org/a", "https://example.org/a?q=1"])
    assert.equal(downloadURL(raw), null);
  assert.equal(downloadURL("https://example.org/app.zip"), "https://example.org/app.zip");
});
