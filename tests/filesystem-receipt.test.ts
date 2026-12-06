import assert from "node:assert/strict";
import test from "node:test";
import { filesystemResponse } from "@/lib/console/filesystem-route";
import { FILESYSTEM_OUTCOME_MESSAGE, FILESYSTEM_OUTCOME_UNKNOWN } from "@/lib/console/filesystem-receipt";
import { readFilesystem } from "@/lib/console/filesystem-read";
import { ConsoleResponseError, readConsoleResult } from "@/lib/console/response";
import { FugueApiError } from "@/lib/fugue/console";

const requestID = "fsreq_12345678_00112233445566778899aabbccddeeff";
const receipt = () => new Response(null, { headers: { "X-Request-ID": requestID } });

test("a successful file response retains the upstream audit ID", async () => {
  const response = await filesystemResponse(async (capture) => {
    capture(receipt());
    return { content: "fixture" };
  });
  assert.equal(response.headers.get("X-Request-ID"), requestID);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await readConsoleResult(response), { content: "fixture" });
});

test("an unresolved write keeps its audit ID and cannot be reported as retryable", async () => {
  let calls = 0;
  const response = await filesystemResponse(async (capture) => {
    calls++;
    capture(receipt());
    throw new FugueApiError(409, "private diagnostic", FILESYSTEM_OUTCOME_UNKNOWN);
  }, true);
  assert.equal(calls, 1);
  assert.equal(response.status, 409);
  assert.deepEqual(await response.clone().json(), {
    error: FILESYSTEM_OUTCOME_MESSAGE, code: FILESYSTEM_OUTCOME_UNKNOWN, retryable: false,
  });
  await assert.rejects(readConsoleResult(response),
    error => error instanceof ConsoleResponseError && error.requestID === requestID &&
      error.code === FILESYSTEM_OUTCOME_UNKNOWN && error.message === FILESYSTEM_OUTCOME_MESSAGE);
});

test("a lost write response is not replayed and cannot reflect arbitrary header values", async () => {
  let calls = 0;
  const response = await filesystemResponse(async (capture) => {
    calls++;
    capture(new Response(null, { headers: { "X-Request-ID": "arbitrary-upstream-value" } }));
    throw new TypeError("fixture connection lost");
  }, true);
  assert.equal(calls, 1);
  assert.equal(response.status, 409);
  assert.equal(response.headers.has("X-Request-ID"), false);
  assert.equal((await response.json()).code, FILESYSTEM_OUTCOME_UNKNOWN);
});

test("an audited rejection is not mistaken for transport failure or retried", async (t) => {
  const response = await filesystemResponse(async (capture) => {
    capture(receipt());
    throw new FugueApiError(503, "fixture write never dispatched");
  }, true);
  assert.equal(response.status, 503);
  const fetch = t.mock.method(globalThis, "fetch", async () => response);
  await assert.rejects(readFilesystem("/fixture", new AbortController().signal),
    error => error instanceof ConsoleResponseError && error.status === 503 &&
      error.requestID === requestID && error.code === undefined);
  assert.equal(fetch.mock.callCount(), 1);
});
