import assert from "node:assert/strict";
import test from "node:test";
import { readFilesystem } from "@/lib/console/filesystem-read";
import { ConsoleResponseError } from "@/lib/console/response";

const url = "/api/console/apps/fixture-app/filesystem/file?path=%2Fnotes.txt&pod=fixture-pod";

test("retries a transient filesystem read once with the original path and pod", async t => {
  const payload = { path: "/notes.txt", content: "fixture" };
  let attempts = 0;
  const requests = t.mock.method(globalThis, "fetch", async (...[input, init]: Parameters<typeof fetch>) => {
    assert.equal(input, url);
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(init?.cache, "no-store");
    if (++attempts === 1) return new Response("<html>upstream failure</html>", { status: 502 });
    return Response.json({ ok: true, result: payload });
  });
  assert.deepEqual(await readFilesystem(url, new AbortController().signal), payload);
  assert.equal(requests.mock.callCount(), 2);
});

test("does not retry permissions, expired sessions or missing filesystem paths", async t => {
  let status = 403;
  const requests = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: "Fixture read rejected." }, { status }));
  for (const code of [401, 403, 404, 409, 429]) {
    status = code;
    await assert.rejects(readFilesystem(url, new AbortController().signal),
      error => error instanceof ConsoleResponseError && error.status === code);
  }
  assert.equal(requests.mock.callCount(), 5);
});

test("cancels both the request and its pending retry when leaving the Files tab", async t => {
  const controller = new AbortController();
  const requests = t.mock.method(globalThis, "fetch", async (...[, init]: Parameters<typeof fetch>) => {
    assert.ok(init?.signal);
    return new Response("", { status: 503 });
  });
  const result = readFilesystem(url, controller.signal);
  const abort = new DOMException("Test navigation", "AbortError");
  const rejected = assert.rejects(result, error => error === abort);
  setTimeout(() => controller.abort(abort), 25);
  await rejected;
  assert.equal(requests.mock.callCount(), 1);
});
