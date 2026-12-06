import "server-only";

import { NextResponse } from "next/server";
import { FugueApiError } from "@/lib/fugue/console";
import {
  FILESYSTEM_OUTCOME_MESSAGE,
  FILESYSTEM_OUTCOME_UNKNOWN,
  readFilesystemRequestID,
} from "@/lib/console/filesystem-receipt";
import { readPublicErrorStatus, sanitizePublicErrorMessage } from "@/lib/security/public-error.mjs";

export async function filesystemResponse<T>(
  action: (onResponse: (response: Response) => void) => Promise<T>,
  mutation = false,
): Promise<NextResponse> {
  const headers = new Headers({ "Cache-Control": "no-store" });
  try {
    const result = await action((response) => {
      const id = readFilesystemRequestID(response.headers);
      if (id) headers.set("X-Request-ID", id);
    });
    return NextResponse.json({ ok: true, result }, { headers });
  } catch (error) {
    // A lost transport response cannot tell us whether the backend committed
    // the write. Never replay it or turn it into a generic "try again" error.
    if (mutation && (!(error instanceof FugueApiError) ||
      error.code === FILESYSTEM_OUTCOME_UNKNOWN || error.status === 408 ||
      (error.status >= 500 && (error.status !== 503 || !headers.has("X-Request-ID"))))) {
      return NextResponse.json({ error: FILESYSTEM_OUTCOME_MESSAGE, code: FILESYSTEM_OUTCOME_UNKNOWN, retryable: false },
        { status: 409, headers });
    }
    const status = readPublicErrorStatus(error);
    return NextResponse.json({ error: sanitizePublicErrorMessage(error, status) }, { status, headers });
  }
}
