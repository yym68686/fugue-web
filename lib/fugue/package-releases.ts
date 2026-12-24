import type { components } from "@/lib/fugue/openapi.generated";

export type Release = components["schemas"]["PackageRelease"];
export type Action = components["schemas"]["PackageReleaseAction"];
export type ReleaseList = components["schemas"]["PackageReleaseList"] & { canManage: boolean };

export function availableActions(row: Release): Action["action"][] {
  const publishedAttempt = row.jobs.some((job) => job.target === "publish" && job.attempt > 0);
  if (row.state === "published" || row.state === "cancelled") return [];
  const actions: Action["action"][] = [];
  if (row.state === "ready") actions.push("publish");
  if (row.state === "failed") actions.push("retry");
  if (!publishedAttempt) actions.push("cancel");
  return actions;
}

export function downloadURL(raw: string) {
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash)
      return url.href;
  } catch {}
  return null;
}
