export const FILESYSTEM_OUTCOME_UNKNOWN = "filesystem_outcome_unknown";
export const FILESYSTEM_OUTCOME_MESSAGE = "The file may have changed. Check its current contents and audit record before saving again.";

// Fugue generates these IDs. Never echo arbitrary upstream header values.
export function readFilesystemRequestID(headers: Headers): string | undefined {
  const id = headers.get("X-Request-ID");
  return id && /^fsreq_[0-9a-f]{8}_[0-9a-f]{32}$/.test(id) ? id : undefined;
}
