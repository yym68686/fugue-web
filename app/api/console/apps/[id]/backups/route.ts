import { withWorkspaceKey } from "@/lib/console/route-helpers";
import { fugueGet, fugueSend } from "@/lib/fugue/console";
import type { components } from "@/lib/fugue/openapi.generated";
import { jsonError, readJsonBody, readRouteParam, type RouteContextWithParams } from "@/lib/fugue/product-route";
import { parseBackupAction, serviceBackupRows, validBackupID, type BackupPlan, type Drill, type RetentionImpact } from "@/lib/fugue/service-backups";

type Schema = components["schemas"];
type Context = RouteContextWithParams<"id">;
const path = (id: string) => `/v1/apps/${encodeURIComponent(id)}/backups`;

async function status(key: string, id: string) {
  const response = await fugueGet<Schema["AppBackupStatusResponse"]>(key, path(id) + "/status");
  return serviceBackupRows(id, response);
}

function drillReceipt(id: string, run?: Schema["BackupRestoreRun"]): Drill {
  if (run?.app_id !== id || run.execution_version !== 2 || run.mode !== "clone" || !run.id) {
    throw new Error("Invalid isolated recovery receipt.");
  }
  return { id: run.id, status: run.status, stage: run.stage, verified_at: run.verified_at,
    verification: run.verification, error_code: run.error_code };
}

export async function GET(request: Request, context: Context) {
  const id = await readRouteParam(context, "id");
  const params = new URL(request.url).searchParams;
  if (!validBackupID(id)) return jsonError(400, "Invalid service.");
  if (!params.size) return withWorkspaceKey(key => status(key, id));
  const run = params.get("drill");
  if (params.size !== 1 || !validBackupID(run)) return jsonError(400, "Invalid recovery request.");
  return withWorkspaceKey(async key => {
    const data = await fugueGet<Schema["BackupRestoreRunResponse"]>(key, `/v1/backups/restore-runs/${run}`);
    if (data.run?.id !== run) return jsonError(404, "Recovery receipt unavailable.");
    return drillReceipt(id, data.run);
  });
}

export async function POST(request: Request, context: Context) {
  const id = await readRouteParam(context, "id");
  const body = parseBackupAction(await readJsonBody(request));
  const idempotencyKey = request.headers.get("Idempotency-Key") ?? "";
  if (!validBackupID(id) || !body || new URL(request.url).search ||
    (["backup", "execute"].includes(body.action) && !validBackupID(idempotencyKey))) {
    return jsonError(400, "Invalid backup request.");
  }
  return withWorkspaceKey<unknown>(async key => {
    const options = { redirect: "error" as const, idempotencyKey };
    if (body.action === "execute") {
      const data = await fugueSend<Schema["BackupRestoreRunResponse"]>(key, "POST", "/v1/backups/restore-runs", {
        app_id: id, plan_id: body.plan, plan_digest: body.digest, mode: "clone", execution_version: 2,
      } satisfies Schema["BackupRestoreRunRequest"], options);
      return drillReceipt(id, data.run);
    }
    const rows = await status(key, id);
    const stale = () => jsonError(409, "Backup settings changed. Refresh before continuing.");
    if (body.action === "backup") {
      if (!rows.some(row => row.policy === body.policy && row.actions.includes("backup"))) return stale();
      const data = await fugueSend<Schema["BackupRunResponse"]>(key, "POST", path(id) + "/runs", {
        policy_id: body.policy,
      } satisfies Schema["BackupRunRequest"], options);
      if (!data.run?.id || data.run.app_id !== id) return stale();
      return { id: data.run.id, status: data.run.status };
    }
    const row = rows.find(item => item.kind === "persistent-storage");
    if (!row) return stale();
    if (body.action === "configure") {
      if (!row.actions.includes("configure") || row.backend !== body.backend || row.policy !== body.policy) return stale();
      const retention = { mode: "days", retain_days: body.days, protect_latest: 1 } as const;
      if (row.policy && !body.digest) {
        const impact = await fugueSend<Schema["BackupRetentionReview"]>(key, "POST",
          `/v1/backups/policies/${encodeURIComponent(row.policy)}/retention-preview`, retention, { redirect: "error" });
        if (impact?.policy_id !== row.policy || impact.retention?.mode !== "days" ||
            impact.retention.retain_days !== body.days || impact.retention.protect_latest !== 1 ||
            impact.billing_effect !== "unchanged_until_verified_cleanup" || !Number.isSafeInteger(impact.newly_expiring) ||
            impact.newly_expiring < 0 || !Array.isArray(impact.artifact_ids) || impact.artifact_ids.length !== Math.min(impact.newly_expiring, 25) ||
            !impact.artifact_ids.every(validBackupID) || !/^[a-f0-9]{64}$/.test(impact.retention_digest)) return stale();
        if (impact.newly_expiring > 0) {
          return { review: { count: impact.newly_expiring, ids: impact.artifact_ids,
            digest: impact.retention_digest } satisfies RetentionImpact };
        }
      }
      const result = await fugueSend<Schema["BackupPolicyResponse"]>(key, "POST", path(id) + "/policies", {
        id: row.policy, name: row.policy ? undefined : "daily-files", enabled: true,
        target: { type: "persistent-storage" }, protection_requirement: "online_snapshot",
        schedule: "0 2 * * *", backend_id: row.backend, retention, retention_digest: body.digest,
      } satisfies Schema["BackupPolicyRequest"], { redirect: "error" });
      if (!result.policy?.id || result.policy.app_id !== id) return stale();
      return { id: result.policy.id };
    }
    if (!row.actions.includes("preview_clone") || row.artifact !== body.artifact) return stale();
    const { plan } = await fugueSend<Schema["BackupRestorePlanResponse"]>(key, "POST", "/v1/backups/restore-plans", {
      artifact_id: body.artifact, app_id: id, execution_version: 2, mode: "clone",
    } satisfies Schema["BackupRestorePlanRequest"], { redirect: "error" });
    if (plan?.execution_version !== 2 || plan.mode !== "clone" || plan.artifact_id !== body.artifact || plan.target?.app_id !== id) return stale();
    return {
      id: plan.id, execution_version: plan.execution_version, mode: plan.mode, plan_digest: plan.plan_digest,
      expires_at: plan.expires_at, artifact_id: plan.artifact_id, temporary_bytes: plan.temporary_bytes,
      executable: plan.executable && row.actions.includes("execute_clone"), blockers: plan.blockers?.map(b => b.code) ?? [],
    } satisfies BackupPlan;
  });
}
