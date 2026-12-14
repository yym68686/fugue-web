import type { TranslateFn } from "./translate";

const statusLabels = new Map([
  ["active", "Active"],
  ["building", "Building"],
  ["database", "Database"],
  ["degraded", "Degraded"],
  ["deleting", "Deleting"],
  ["deployed", "Deployment complete"],
  ["deploying", "Deploying"],
  ["disabled", "Disabled"],
  ["down", "Offline"],
  ["drain", "Draining"],
  ["draining", "Draining"],
  ["error", "Error"],
  ["failed", "Failed"],
  ["healthy", "Healthy"],
  ["idle", "Idle"],
  ["importing", "Importing"],
  ["migrating", "Migrating"],
  ["not ready", "Not ready"],
  ["notready", "Not ready"],
  ["not_ready", "Not ready"],
  ["offline", "Offline"],
  ["online", "Online"],
  ["paused", "Paused"],
  ["pausing", "Pausing"],
  ["paused_for_billing", "Paused for billing"],
  ["pausing_for_access", "Pausing for tenant access"],
  ["paused_for_access", "Paused for tenant access"],
  ["pending", "Pending"],
  ["progressing", "Progressing"],
  ["queued", "Queued"],
  ["ready", "Ready"],
  ["revoked", "Revoked"],
  ["resuming", "Resuming"],
  ["running", "Running"],
  ["stopped", "Stopped"],
  ["stopping", "Stopping"],
  ["stop_blocked", "Stop blocked"],
  ["suspended", "Suspended"],
  ["suspending", "Suspending"],
  ["unavailable", "Unavailable"],
  ["unknown", "Unknown"],
  ["updating", "Updating"],
]);

export function translateRuntimeStatus(t: TranslateFn, status: string): string {
  const label = statusLabels.get(status.trim().toLowerCase());
  if (!label) return status;
  const translated = t(label);
  return translated === label && !status.includes("_") ? status : translated;
}
