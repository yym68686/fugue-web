import type { components } from "./openapi.generated";

type Schema = components["schemas"];
export type BackupKind = "persistent-storage" | "app-database";
export type BackupStatus = Schema["AppBackupStatusResponse"];
export type BackupPlan = Pick<Schema["BackupRestorePlan"], "id" | "artifact_id" | "mode" |
  "plan_digest" | "execution_version" | "expires_at" | "executable" | "temporary_bytes"> & { blockers: string[] };
export type Drill = Pick<Schema["BackupRestoreRun"], "id" | "status" | "stage" | "verified_at" | "verification" | "error_code">;
export type RetentionImpact = { count: number; ids: string[]; digest: string };
export type BackupAction =
  | { action: "backup"; policy: string }
  | { action: "configure"; days: number; backend: string; policy?: string; digest?: string }
  | { action: "preview"; artifact: string }
  | { action: "execute"; plan: string; digest: string };
type Action = NonNullable<Schema["BackupPosture"]["actions"]>[number];

export function serviceBackupRows(app: string, status: BackupStatus) {
  if (status.app?.id !== app) throw new Error("The backup response does not match this service.");
  return (status.posture ?? []).flatMap(p => {
    const kind = p.target?.type;
    if (p.target?.app_id !== app || (kind !== "persistent-storage" && kind !== "app-database")) return [];
    const policy = status.policies?.find(item => item.id && item.id === p.policy_id &&
      item.app_id === app && item.target?.type === kind);
    const available = p.protection_state && (!p.policy_id || policy) ? p.actions ?? [] : [];
    const actions: Action[] = [];
    if (policy?.enabled && p.status === "active" && !p.blocker && p.protection_state !== "blocked" && available.includes("backup")) actions.push("backup");
    if (kind === "persistent-storage") {
      if (p.approved_backend_id && available.includes("configure") && p.capabilities?.includes("online_snapshot") &&
          (!p.policy_id || policy?.protection_requirement === "online_snapshot")) actions.push("configure");
      if (p.recovery_artifact_id && p.remote_verified_at && p.recovery_point_at && available.includes("preview_clone")) {
        actions.push("preview_clone");
        if (available.includes("execute_clone")) actions.push("execute_clone");
      }
    }
    return [{
      kind: kind as BackupKind, policy: policy?.id, enabled: policy?.enabled ?? false, actions,
      schedule: policy?.schedule, retention: policy?.retention, count: policy?.retain_count,
      state: p.protection_state ?? "unknown", engine: p.effective_engine, blocker: p.blocker?.code,
      backend: actions.includes("configure") ? p.approved_backend_id : undefined,
      recoveryPoint: p.recovery_point_at, verified: p.remote_verified_at, artifact: p.recovery_artifact_id,
      logical: p.recovery_logical_bytes, uploaded: p.recovery_uploaded_bytes,
      metering: p.metering_scope, billable: p.metering_scope === "exclusive_objects" && Number.isSafeInteger(p.billable_bytes)
        ? String(p.billable_bytes) : undefined,
      lastSuccess: p.last_successful_at, lastFailure: p.latest_error_code, consistency: p.consistency,
      drill: p.restore_drill_status ?? "untested", drillAt: p.drill_at,
      samePoint: Boolean(p.drill_artifact_id && p.drill_artifact_id === p.recovery_artifact_id),
    }];
  });
}
export type BackupRow = ReturnType<typeof serviceBackupRows>[number];

export function validBackupID(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(value);
}

// Match the maximum whole days in the API duration field.
export const maxRetentionDays = 106751;

export function parseBackupAction(value: unknown): BackupAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const only = (...fields: string[]) => Object.keys(data).every(key => key === "action" || fields.includes(key));
  switch (data.action) {
    case "backup":
      if (only("policy") && validBackupID(data.policy)) return { action: "backup", policy: data.policy };
      break;
    case "configure":
      if (only("days", "backend", "policy", "digest") && validBackupID(data.backend) &&
          (data.digest === undefined || validBackupID(data.policy) && typeof data.digest === "string" && /^[a-f0-9]{64}$/.test(data.digest)) &&
          (data.policy === undefined || validBackupID(data.policy)) && typeof data.days === "number" &&
          Number.isInteger(data.days) && data.days >= 1 && data.days <= maxRetentionDays) {
        return { action: "configure", backend: data.backend, policy: data.policy, days: data.days, ...(data.digest ? { digest: data.digest } : {}) };
      }
      break;
    case "preview":
      if (only("artifact") && validBackupID(data.artifact)) return { action: "preview", artifact: data.artifact };
      break;
    case "execute":
      if (only("plan", "digest") && validBackupID(data.plan) && typeof data.digest === "string" && /^[a-f0-9]{64}$/.test(data.digest)) {
        return { action: "execute", plan: data.plan, digest: data.digest };
      }
  }
  return null;
}

export function executableDrill(plan: BackupPlan, now: number) {
  return plan.execution_version === 2 && plan.mode === "clone" && plan.executable === true && !plan.blockers.length &&
    validBackupID(plan.id) && /^[a-f0-9]{64}$/.test(plan.plan_digest ?? "") && Date.parse(plan.expires_at ?? "") > now;
}
