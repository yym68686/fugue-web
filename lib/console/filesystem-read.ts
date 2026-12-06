import { ConsoleResponseError, readConsoleResult } from "@/lib/console/response";

const READ_TIMEOUT_MS = 35_000;
const RETRY_DELAY_MS = 500;
const TRANSIENT_STATUS = new Set([500, 502, 503, 504]);
const UNAVAILABLE = "File access is temporarily unavailable. Try again.";

function waitForRetry(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, RETRY_DELAY_MS);
    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Retry one transient filesystem read, keeping the exact path and replica.
 * Writes deliberately do not use this helper: their outcome may be unknown. */
export async function readFilesystem<T>(url: string, caller: AbortSignal): Promise<T> {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(READ_TIMEOUT_MS)]);
  for (let attempt = 0; ; attempt++) {
    try {
      signal.throwIfAborted();
      const response = await fetch(url, { signal, cache: "no-store" });
      const result = await readConsoleResult<T>(response);
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new ConsoleResponseError(200, "The service returned an invalid response. Refresh and try again.");
      }
      return result;
    } catch (error) {
      if (caller.aborted) throw caller.reason;
      const transient = error instanceof TypeError ||
        (error instanceof ConsoleResponseError && !error.requestID && TRANSIENT_STATUS.has(error.status));
      if (!transient && !signal.aborted) throw error;
      if (attempt === 0 && !signal.aborted) {
        await waitForRetry(signal).catch(() => {});
        caller.throwIfAborted();
        if (!signal.aborted) continue;
      }
      throw new ConsoleResponseError(signal.aborted ? 504 : error instanceof ConsoleResponseError ? error.status : 503, UNAVAILABLE);
    }
  }
}
