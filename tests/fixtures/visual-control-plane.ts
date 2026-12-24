import { createServer } from "node:http";
import { ensureDbSchema } from "@/lib/db/schema";
import { queryDb, withDbTransaction } from "@/lib/db/pool";
import { sealText } from "@/lib/security/seal";
import type { BillingEvent, BillingResourceSpec } from "@/lib/fugue/console";

const fixtureDbPort = process.env.FUGUE_TEST_DATABASE_PORT ?? "55461";
if (!/^\d{1,5}$/.test(fixtureDbPort) ||
    process.env.DATABASE_URL !== `postgresql://127.0.0.1:${fixtureDbPort}/fugue_visual` ||
    process.env.FUGUE_VISUAL_FIXTURE !== "1") {
  throw new Error("Use the dedicated local fugue_visual test database.");
}

const scopes = ["runtime.reserve", "storage.read", "app.read", "app.write", "project.read", "project.write", "apikey.read", "apikey.write", "billing.read", "object_store.read", "object_store.write"];
const project = { id: "fixture-project", name: "International production platform 长名称数据库迁移预览", updated_at: "2026-11-25T23:00:00Z" };
const app = { id: "fixture-app", project_id: project.id, tenant_id: "fixture-tenant-0", name: "release-verification-console-worker-with-a-very-long-service-name", status: { phase: "Running" },
  route: { hostname: "example.invalid", public_url: "https://example.invalid" },
  spec: { replicas: 1 }, build_source: { repo_url: "https://example.invalid/a-long-owner/a-long-service", type: "git" }, tech_stack: [{ name: "Next.js" }],
  current_resource_usage: { cpu_millicores: 100, memory_bytes: 129000000, persistent_storage_used_bytes: 11600000000, persistent_storage_capacity_bytes: 20000000000 },
};
const recoveredProject = { ...project, id: "fixture-recovered-project" };
const recoveredApp = {
  ...app, project_id: recoveredProject.id, id: "fixture-recovered-app", name: "Recovered resize service",
};
const diskProject = { ...project, id: "fixture-disk-project", name: "Disk usage fixture" };
const diskApp = {
  ...app, project_id: diskProject.id, id: "fixture-disk-app", name: "Disk workload",
  current_resource_usage: { cpu_millicores: 2, memory_bytes: 8388608, ephemeral_storage_bytes: 524288 },
  backing_services: [{
    id: "fixture-disk-db", name: "Disk database", type: "postgres", status: "active",
    spec: { postgres: { image: `ghcr.io/example/managed-postgres:18-test@sha256:${"a".repeat(64)}` } },
    current_resource_usage: {
      cpu_millicores: 3, memory_bytes: 8388608, persistent_storage_used_bytes: 4194304,
      persistent_storage_capacity_bytes: 1073741824, ephemeral_storage_bytes: 262144,
    },
  }],
};
const diskWorker = {
  ...app, project_id: diskProject.id, id: "fixture-disk-worker", name: "Disk worker",
  current_resource_usage: { cpu_millicores: 1, memory_bytes: 8388608, ephemeral_storage_bytes: 262144 },
};
const partialDiskProject = { ...project, id: "fixture-partial-disk-project", name: "Partial disk fixture" };
function liveDiskApp() {
  return {
    ...diskApp,
    observed_status: {
      phase: "deployed", desired_replicas: 1, ready_replicas: 1, physical_replicas: 1,
      runtime_object_present: true, namespace_present: true, endpoint_present: true,
      endpoint_ready: true, image_present: true, fresh: true, observed_at: new Date().toISOString(),
      cluster_id: "fixture-cluster", evidence_source: "kubernetes_api", generation: 1, observed_generation: 1,
    },
  };
}
const partialDiskApp = {
  ...diskApp, project_id: partialDiskProject.id, id: "fixture-partial-disk-app", name: "Partial disk workload",
  current_resource_usage: { cpu_millicores: 2, memory_bytes: 8388608 },
};
const failedResize = {
  id: "fixture-recovered-failure", app_id: recoveredApp.id, service_id: "fixture-recovered-db",
  type: "database-resize", status: "failed", requested_by_type: "system",
  requested_by_id: "fugue-controller/postgres-memory-request/old-pod/512",
  created_at: "2026-11-25T22:59:00Z", completed_at: "2026-11-25T23:00:00Z",
  error_message: "Database resize could not lower the effective memory request.",
};
const node = {
  name: "node-abcdefghij-0123456789-production-ipv6", region: "United States",
  roles: ["control-plane", "app-runtime"], status: "Ready",
  cpu: { usage_percent: 72, request_percent: 80, capacity_millicores: 4000, used_millicores: 2880 },
  memory: { usage_percent: 90, request_percent: 92, capacity_bytes: 17000000000, used_bytes: 15300000000 },
  ephemeral_storage: { usage_percent: 54, capacity_bytes: 50000000000, used_bytes: 27000000000 },
  workloads: [
    { kind: "app", id: "fixture-app", name: "fixture-cluster-workload", tenant_id: "fixture-tenant-0", pod_count: 2,
      requested_cpu_millicores: 1000, used_cpu_millicores: 18, requested_memory_bytes: 256 << 20, used_memory_bytes: 64 << 20 },
    { kind: "app", id: "fixture-idle", name: "idle-app", pod_count: 1,
      requested_cpu_millicores: 10, used_cpu_millicores: 0, requested_memory_bytes: 32 << 20, used_memory_bytes: 0 },
    { kind: "backing_service", id: "fixture-db", name: "postgres-db", tenant_id: "fixture-tenant-1", service_type: "postgres", pod_count: 1,
      requested_cpu_millicores: 250, used_cpu_millicores: 900, requested_memory_bytes: 1 << 30, used_memory_bytes: 512 << 20 },
    { kind: "app", id: "fixture-pending", name: "pending-app", tenant_id: "fixture-unmapped-tenant", pod_count: 1,
      requested_cpu_millicores: 100, requested_memory_bytes: 64 << 20 },
  ],
};
const store = { id: "fixture-storage", project_id: project.id, name: "release-artifacts-and-object-storage", bucket: "fixture-bucket", endpoint: "https://objects.example.invalid", status: "active" };
const nodeResourceRows = node.workloads.map(workload => ({
  kind: workload.kind, id: workload.id, name: workload.name, namespace: "fixture-namespace",
  pod_count: workload.pod_count, container_count: workload.pod_count,
  cpu_measured_containers: "used_cpu_millicores" in workload ? workload.pod_count : 0,
  memory_measured_containers: "used_memory_bytes" in workload ? workload.pod_count : 0,
  cpu_request_millicores: workload.requested_cpu_millicores,
  memory_request_bytes: workload.requested_memory_bytes,
  cpu_usage_millicores: workload.used_cpu_millicores ?? null, memory_usage_bytes: workload.used_memory_bytes ?? null,
}));
nodeResourceRows.push({
  kind: "StorageController", id: "fixture-storage-controller", name: "fixture-storage-controller", namespace: "fixture-system",
  pod_count: 1, container_count: 2, cpu_measured_containers: 1, memory_measured_containers: 2,
  cpu_request_millicores: 125, memory_request_bytes: 128 << 20, cpu_usage_millicores: 451.285, memory_usage_bytes: 256 << 20,
});
const mutableBilling = process.env.FUGUE_TEST_BILLING_WRITE === "1";
const priceBook = { currency: "USD", hours_per_month: 730, cpu_microcents_per_millicore_hour: 154, memory_microcents_per_mib_hour: 53, storage_microcents_per_gib_hour: 760 };
const caps: Record<number, Required<BillingResourceSpec>> = {
  0: { cpu_millicores: 1000, memory_mebibytes: 4096, storage_gibibytes: 20 },
  1: { cpu_millicores: 550, memory_mebibytes: 1600, storage_gibibytes: 5 },
};
const events: Record<number, BillingEvent[]> = { 0: [], 1: [] };
const balances = [2314099888872, 0];
function billing(tenant: number) {
  const cap = caps[tenant];
  const balance = balances[tenant];
  const hourly = cap.cpu_millicores * priceBook.cpu_microcents_per_millicore_hour +
    cap.memory_mebibytes * priceBook.memory_microcents_per_mib_hour +
    cap.storage_gibibytes * priceBook.storage_microcents_per_gib_hour;
  return {
    tenant_id: `fixture-tenant-${tenant}`, status: "active", app_count: 1, managed_cap: cap,
    managed_committed: {}, balance_microcents: balance, hourly_rate_microcents: hourly,
    monthly_estimate_microcents: hourly * priceBook.hours_per_month, runway_hours: balance / hourly,
    current_usage: { cpu_millicores: 250, memory_bytes: 1073741824 },
    price_book: priceBook, events: events[tenant],
  };
}
const snapshot = {
  ...project, app_count: 1, service_count: 0, service_badges: [],
  resource_usage_snapshot: app.current_resource_usage,
  lifecycle: { label: "Running", tone: "positive", live: false, sync_mode: "idle" },
};
const diskSnapshot = {
  ...diskProject, app_count: 2, service_count: 3, service_badges: [],
  resource_usage_snapshot: { cpu_millicores: 6, memory_bytes: 25165824, ephemeral_storage_bytes: 1048576,
    persistent_storage_used_bytes: 4194304, persistent_storage_capacity_bytes: 1073741824 },
};
const imageUsage = { projects: [
  { project_id: project.id, measurement_status: "unavailable", measurement_reasons: ["no_storage_evidence"], total_size_bytes: 0 },
  { project_id: diskProject.id, measurement_status: "complete", total_size_bytes: 3145728, apps: [
    { app_id: diskApp.id, measurement_status: "complete", total_size_bytes: 2097152 },
    { app_id: diskWorker.id, measurement_status: "complete", total_size_bytes: 2097152 },
  ] },
  { project_id: partialDiskProject.id, measurement_status: "partial", measurement_reasons: ["missing_blob"], total_size_bytes: 2097152, apps: [
    { app_id: partialDiskApp.id, measurement_status: "partial", measurement_reasons: ["missing_blob"], total_size_bytes: 2097152 },
  ] },
], measurement_status: "partial" };
const platformDiskApps = [diskApp, diskWorker, {
  ...app, id: "fixture-member-worker", tenant_id: "fixture-tenant-1", project_id: "fixture-member-project",
  current_resource_usage: { ephemeral_storage_bytes: 1048576 },
}];
const platformDiskImages = { projects: [
  imageUsage.projects[1],
  { project_id: "fixture-member-project", measurement_status: "unavailable" },
], measurement_status: "partial" };
const platformDiskServices = [
  { ...diskApp.backing_services[0], tenant_id: "fixture-tenant-0" },
  {
    id: "fixture-standalone-db", type: "postgres", tenant_id: "fixture-tenant-1",
    current_resource_usage: { persistent_storage_used_bytes: 2097152, persistent_storage_capacity_bytes: 1073741824 },
  },
];
const inventoryDatabase = {
  id: "fixture-inventory-db", name: "postgres-db", type: "postgres", tenant_id: "fixture-tenant-1", status: "active",
  spec: { postgres: { instances: 1, resources: { cpu_millicores: 1000, memory_mebibytes: 128 },
    runtime_resources: { cpu_millicores: 250, memory_mebibytes: 1024 } } },
  current_resource_usage: { cpu_millicores: 900, memory_bytes: 512 << 20 },
  runtime_status: { phase: "active", ready_instances: 1, desired_instances: 1 },
};
const worktree = { pod: "fixture-app-0123456789-abcde", workspace_root: "/workspace/long-directory-name/fixture-service" };

await ensureDbSchema();
for (let i = 0; i < 2; i++) {
  const email = i === 0 ? "operator-with-a-long-display-identifier@example.invalid" : "member@example.invalid";
  await withDbTransaction(async (client) => {
    await client.query("SET LOCAL fugue.allow_admin_promotion = 'on'");
    await client.query("INSERT INTO app_users(email, name, provider, verified, is_admin) VALUES ($1,$2,'email',TRUE,$3) ON CONFLICT DO NOTHING", [email, i === 0 ? "Visual test administrator" : "Visual test member", i === 0]);
  });
  await queryDb("INSERT INTO app_workspaces(user_email,tenant_id,tenant_name,admin_key_id,admin_key_label,admin_key_secret_sealed,admin_key_scopes) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING", [email,`fixture-tenant-${i}`,"Visual workspace",`fixture-key-${i}`,"Workspace key",sealText(`fixture-backend-${i}`),JSON.stringify(scopes)]);
  await queryDb("INSERT INTO app_api_keys(fugue_key_id,user_email,tenant_id,label,prefix,status,source,scopes,secret_sealed) VALUES($1,$2,$3,$4,'fg_preview','active','managed',$5,$6) ON CONFLICT DO NOTHING", [`fixture-managed-${i}`,email,`fixture-tenant-${i}`,"Deploy automation token with a long name",JSON.stringify(scopes),sealText("fake-visual-secret-not-a-credential")]);
}

let siteValue = "";
createServer(async (req, res) => {
  const { pathname: path, searchParams } = new URL(req.url ?? "/", "http://127.0.0.1");
  const skeletonDelay = Number(process.env.FUGUE_TEST_SKELETON_DELAY_MS ?? 0);
  const platform = req.headers.authorization === "Bearer fixture-operator";
  const readingServiceInventory = platform && searchParams.get("include_live_status") === "true";
  if (skeletonDelay > 0 && req.method === "GET" &&
    (path === "/v1/console/projects/fixture-project" || path === "/v1/billing/summaries" ||
      (path === "/v1/apps" && readingServiceInventory))) {
    await new Promise(resolve => setTimeout(resolve, skeletonDelay));
  }
  const tenant = req.headers.authorization?.endsWith("-1") ? 1 : 0;
  let body: unknown;
  res.setHeader("content-type","application/json");
  if (mutableBilling && req.method === "PATCH" && path === "/v1/billing") {
    if (req.headers.authorization !== "Bearer fixture-operator") {
      return res.writeHead(403).end('{"error":"platform administrator required"}');
    }
    try {
      let content = "";
      for await (const chunk of req) content += chunk;
      const { tenant_id, managed_cap } = JSON.parse(content);
      if (tenant_id !== "fixture-tenant-1") {
        return res.writeHead(403).end('{"error":"unexpected fixture write target"}');
      }
      if (managed_cap.storage_gibibytes < 5) {
        return res.writeHead(409).end('{"error":"Requested storage is below the committed 5 GiB."}');
      }
      caps[1] = managed_cap;
      events[1].push({
        id: `fixture-cap-${events[1].length}`, type: "config-updated",
        amount_microcents: 0, balance_after_microcents: balances[1], created_at: new Date().toISOString(),
      });
      return res.end(JSON.stringify({ billing: billing(1) }));
    } catch {
      return res.writeHead(400).end('{"error":"Invalid fixture write"}');
    }
  }
  // Exercise the console proxy with synthetic metadata only. No replica or
  // remote target is ever contacted, even when the user clicks confirm.
  if (path.startsWith("/v1/apps/fixture-app/backups/") || path.startsWith("/v1/backups/restore-") || path === "/v1/backups/policies/policy_files/retention-preview") {
    if (platform || !req.headers.authorization) return res.writeHead(403).end("{}");
    const target = { type: "persistent-storage", app_id: app.id };
    const active = process.env.FUGUE_TEST_BACKUP_WRITES === "1" && tenant === 1;
    if (req.method === "GET" && path === "/v1/apps/fixture-app/backups/status") {
      return res.end(JSON.stringify({ app, policies: [{
        id: "policy_files", app_id: app.id, target, enabled: true, schedule: "0 2 * * *",
        protection_requirement: "online_snapshot", retention: { mode: "days", retain_days: 7, protect_latest: 1 },
      }], posture: [{
        target, policy_id: "policy_files", status: "active", approved_backend_id: "store_files",
        effective_engine: "longhorn-snapshot", capabilities: ["online_snapshot"], protection_state: "protected",
        actions: active ? ["backup", "preview_clone", "execute_clone", "configure"] : [],
        recovery_point_at: "2026-12-10T02:00:00Z", remote_verified_at: "2026-12-10T02:02:30Z",
        consistency: "crash_consistent", recovery_artifact_id: "files_12",
        metering_scope: "shared_repository", recovery_logical_bytes: "2147483648", recovery_uploaded_bytes: "0",
        restore_drill_status: "succeeded", drill_artifact_id: "files_11", drill_at: "2026-12-09T03:00:00Z",
        latest_error_code: "backup_source_changed",
      }, { target: { ...target, type: "app-database" }, protection_state: "disabled" }],
      artifacts: [{ object_key: "private-backup-object", manifest: { metadata: { url: "private-backup-location" } } }] }));
    }
    if (!active) return res.writeHead(403).end("{}");
    const receipt = { id: "drill_files", app_id: app.id, mode: "clone", execution_version: 2 };
    if (path === "/v1/backups/restore-runs/drill_files" && req.method === "GET") {
      return res.end(JSON.stringify({ run: { ...receipt, status: "succeeded", verified_at: new Date().toISOString(),
        verification: "remote_block_map_verified" } }));
    }
    if (req.method !== "POST") return res.writeHead(405).end("{}");
    let payload = "";
    for await (const chunk of req) payload += chunk;
    const input = JSON.parse(payload);
    if (path === "/v1/backups/policies/policy_files/retention-preview" && input.mode === "days") {
      const affected = input.retain_days < 7 ? ["older_file_1", "older_file_2"] : [];
      return res.end(JSON.stringify({ policy_id: "policy_files", retention: input, newly_expiring: affected.length,
        artifact_ids: affected, retention_digest: "b".repeat(64), billing_effect: "unchanged_until_verified_cleanup" }));
    }
    if (path === "/v1/apps/fixture-app/backups/policies" && input.id === "policy_files" &&
        input.retention?.mode === "days" && (input.retention?.retain_days === 10 || input.retention?.retain_days === 4 && input.retention_digest === "b".repeat(64)) && input.retain_count == null &&
        input.protection_requirement === "online_snapshot" && input.target?.type === target.type) {
      return res.end(JSON.stringify({ policy: { id: "policy_files", app_id: app.id } }));
    }
    if (path === "/v1/apps/fixture-app/backups/runs" && input.policy_id === "policy_files" && req.headers["idempotency-key"]) {
      return res.end(JSON.stringify({ run: { id: "run_files", app_id: app.id, status: "pending" } }));
    }
    if (input.app_id !== app.id || input.mode !== "clone" || input.execution_version !== 2) return res.writeHead(400).end("{}");
    if (path === "/v1/backups/restore-plans" && input.artifact_id === "files_12") {
      return res.end(JSON.stringify({ plan: { ...receipt, id: "plan_files", target, artifact_id: input.artifact_id,
        plan_digest: "a".repeat(64), temporary_bytes: "2147483648", expires_at: new Date(Date.now() + 60_000).toISOString(),
        executable: true, blockers: [] } }));
    }
    if (path === "/v1/backups/restore-runs" && input.plan_id === "plan_files" && input.plan_digest === "a".repeat(64)
        && req.headers["idempotency-key"]) {
      return res.end(JSON.stringify({ run: { ...receipt, status: "running", stage: "verify_remote" } }));
    }
    return res.writeHead(409).end("{}");
  }
  const sitePath = "/v1/apps/fixture-app/route/site-verifications";
  if (path === sitePath || path === sitePath + "/site_test") {
    if (req.method !== "GET" && (process.env.FUGUE_TEST_SITE_WRITE !== "1" || req.headers.authorization !== "Bearer fixture-backend-1")) {
      return res.writeHead(403).end("{}");
    }
    let status = "published";
    if (req.method === "POST" && path === sitePath) {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const input = JSON.parse(raw);
      if (input.expected_hostname !== app.route.hostname || typeof input.value !== "string") return res.writeHead(400).end("{}");
      siteValue = input.value;
      status = "pending";
    } else if (req.method === "DELETE" && path === sitePath + "/site_test") {
      status = "withdrawing";
    } else if (req.method !== "GET") return res.writeHead(405).end("{}");
    const records = siteValue ? [{ id: "site_test", value: siteValue, status }] : [];
    if (status === "withdrawing") siteValue = "";
    return res.end(JSON.stringify({ hostname: app.route.hostname, eligibility: "eligible", checked_at: new Date().toISOString(), records }));
  }
  const syntheticCopy = req.method === "POST" && path === "/v1/apps/fixture-app/storage/capacity";
  if (req.method !== "GET" && !syntheticCopy) return res.writeHead(405).end('{"error":"Synthetic test data are read-only"}');
  switch (path) {
    case "/v1/auth/context": body = { principal: { scopes, tenant_id: `fixture-tenant-${tenant}`, actor_type: "api_key", actor_id: `fixture-key-${tenant}` } }; break;
    case "/v1/console/gallery": body = { projects: [snapshot] }; break;
    case "/v1/console/projects/snapshot": body = { projects: [snapshot, diskSnapshot], image_usage: imageUsage }; break;
    case "/v1/console/projects/fixture-project": body = { project, project_id: project.id, project_name: project.name, apps: [app] }; break;
    case "/v1/console/projects/fixture-recovered-project": body = {
      project: recoveredProject, project_id: recoveredProject.id, project_name: recoveredProject.name, apps: [recoveredApp],
    }; break;
    case "/v1/console/projects/fixture-disk-project": body = {
      project: diskProject, project_id: diskProject.id, project_name: diskProject.name, apps: [diskApp, diskWorker],
    }; break;
    case "/v1/console/projects/fixture-partial-disk-project": body = {
      project: partialDiskProject, project_id: partialDiskProject.id,
      project_name: partialDiskProject.name, apps: [partialDiskApp],
    }; break;
    case "/v1/apps/fixture-disk-app": body = { app: liveDiskApp() }; break;
    case "/v1/apps/fixture-disk-worker": body = { app: diskWorker }; break;
    case "/v1/apps/fixture-partial-disk-app": body = { app: partialDiskApp }; break;
    case "/v1/apps": {
      const readingPlatformDisk = platform && searchParams.get("include_resource_usage") === "true";
      const scopedApps = searchParams.get("project_id") === diskProject.id ? [liveDiskApp(), diskWorker, app] : [app];
      const inventoryApp = { ...app, id: "fixture-inventory-app",
        spec: { replicas: 2, resources: { cpu_millicores: 500, memory_mebibytes: 128 } },
        current_resource_usage: readingPlatformDisk ? { cpu_millicores: 0, memory_bytes: 64 << 20 } : undefined };
      body = { apps: readingServiceInventory
        ? [inventoryApp, { ...app, id: "fixture-unmeasured", name: "Unmeasured worker", tenant_id: "fixture-unmapped-tenant", current_resource_usage: undefined }]
        : readingPlatformDisk ? platformDiskApps : scopedApps };
      break;
    }
    case "/v1/backing-services": body = { backing_services: readingServiceInventory ? [{
      ...inventoryDatabase, current_resource_usage: searchParams.get("include_resource_usage") === "true" ? inventoryDatabase.current_resource_usage : undefined,
    }] : platform ? platformDiskServices : [] }; break;
    case "/v1/apps/fixture-app/storage/capacity": {
      if (platform || !req.headers.authorization) return res.writeHead(403).end("{}");
      const limit = 20 * 2 ** 30;
      const digest = "a".repeat(64);
      const spec = "b".repeat(64);
      if (req.method === "POST") {
        let data = "";
        for await (const chunk of req) data += chunk;
        const input = JSON.parse(data);
        if (req.headers["if-match"] !== `"${spec}"` || !req.headers["idempotency-key"] ||
            input.plan_digest !== digest || input.expected_binding_revision !== 7 ||
            input.storage_reservation !== "20Gi" || input.storage_size !== "20Gi" ||
            !input.allow_replacement || !input.allow_downtime) return res.writeHead(412).end("{}");
        res.statusCode = 202;
        body = { operation: { app_id: app.id, type: "app_storage_capacity", id: "fixture-copy" } };
        break;
      }
      if (searchParams.get("view") !== "allocation") return res.writeHead(400).end("{}");
      const target = { storage_size: searchParams.get("storage_size"), storage_reservation: searchParams.get("storage_reservation") };
      const blocked = target.storage_size !== "20Gi";
      body = {
        volume_id: "fixture-vol", binding_revision: 7, spec_sha256: spec,
        desired: { storage_size: "20Gi", storage_reservation: "0" },
        capabilities: { reservation: ["zero", "full"], in_place_reservation: false, in_place_limit_growth: false },
        effective: { state: "verified", accounting_basis: "project_blocks", effective_reservation_bytes: 0,
          effective_limit_bytes: 8 * 2 ** 30, used_bytes: 5 * 2 ** 30, write_headroom_bytes: 3 * 2 ** 30, shared_pressure: "warning",
          inodes_used: 108, inode_limit: 20000, observed_at: new Date().toISOString() },
        policy: { source: "runtime_default", mode: "elastic" },
        budget: { limit_bytes: 40 * 2 ** 30, authorized_bytes: 14 * 2 ** 30,
          available_to_authorize_bytes: 26 * 2 ** 30, unknown_volumes: 1 },
        plan: searchParams.has("storage_size") ? {
          budget_projection: { before_bytes: 14 * 2 ** 30, peak_bytes: 34 * 2 ** 30, after_release_bytes: 26 * 2 ** 30, shortfall_bytes: 0, retained_generations: 0 },
          target, digest, action: "replace_volume", executable: !blocked, requires_copy: true,
          requires_downtime: true, additional_parent_bytes: limit, additional_tenant_budget_bytes: limit,
          peak_tenant_bytes: 28 * 2 ** 30, retained_bytes: 8 * 2 ** 30, blockers: blocked ? [{ code: "storage_stop_required" }] : [],
        } : undefined,
      };
      break;
    }
    case "/v1/apps/fixture-app": body = { app: {
      ...app,
      spec: { ...app.spec, persistent_storage: { storage_size: "20Gi", storage_reservation: "0", mounts: [{ path: "/data" }] } },
      status: {
        ...app.status,
        last_failed_operation: {
          id: "fixture-failed-resize",
          type: "database-resize",
          completed_at: "2026-11-25T23:00:00Z",
          error_message: "Database resize could not lower the effective memory request.\n" + "long-diagnostic-token-".repeat(32),
        },
      },
      backing_services: [{ id: "fixture-db", name: "Fixture database", type: "postgres", status: "active" }],
    } }; break;
    case "/v1/apps/fixture-recovered-app": body = { app: {
      ...recoveredApp,
      status: { phase: "deployed", last_failed_operation: failedResize },
      backing_services: [{ id: failedResize.service_id, name: "Recovered resize database", type: "postgres", status: "active" }],
    } }; break;
    case "/v1/operations/fixture-copy": body = { operation: { id: "fixture-copy", app_id: app.id, type: "app_storage_capacity", status: "running" } }; break;
    case "/v1/operations": body = { operations: searchParams.get("app_id") === recoveredApp.id && searchParams.get("type") === failedResize.type
      ? [failedResize, {
        ...failedResize, id: "fixture-successful-retry", status: "completed",
        requested_by_id: "fugue-controller/postgres-memory-request/new-pod/512",
        created_at: "2026-11-26T00:00:00Z", completed_at: "2026-11-26T00:01:00Z",
      }] : [] }; break;
    case "/v1/apps/fixture-app/domains": body = { domains: [{
      hostname: "verify-this-long-domain-for-visual-regression.example.invalid",
      route_target: "d-0123456789abcdef0123.dns.fugue.pro",
      tls_status: "pending",
      verification_txt_name: "_fugue.example.invalid",
      verification_txt_value: "synthetic-txt-value",
    }] }; break;
    case "/v1/apps/fixture-app/env": body = { env: { DEMO_CREDENTIAL: "fake-example", LONG_CONFIGURATION_NAME: "long-example" } }; break;
    case "/v1/apps/fixture-app/runtime-logs": body = { logs: "Synthetic runtime log: " + "line-without-breaks-".repeat(16), pods: [worktree.pod] }; break;
    case "/v1/apps/fixture-app/build-logs": body = { available: true, logs: "Synthetic build log" }; break;
    case "/v1/apps/fixture-app/filesystem/tree": {
      const path = searchParams.get("path") ?? "/";
      body = { ...worktree, path, entries: path === "/data"
        ? [{ name: "notes.txt", path: "/data/notes.txt", kind: "file", size: 28 }]
        : [
            { name: "config.toml", path: "/config.toml", kind: "file", size: 28 },
            { name: "data", path: "/data", kind: "dir", has_children: true },
          ] };
      break;
    }
    case "/v1/apps/fixture-app/filesystem/file": body = { ...worktree, path: searchParams.get("path"), content: "name = \"visual-fixture\"", size: 28, encoding: "utf-8" }; break;
    case "/v1/apps/fixture-app/images": body = { app_id: app.id, registry_configured: true, measurement_status: "unavailable", measurement_reasons: ["no_storage_evidence"], versions: [{ image_ref: "registry.example.invalid/long-owner/long-repository@sha256:" + "abc123".repeat(10), current: true, size_measurement_status: "unavailable", size_measurement_reasons: ["no_storage_evidence"] }] }; break;
    case "/v1/apps/fixture-app/observability/metrics/summary": body = { source: { available: false, reason: "No synthetic metrics for this interval" }, metrics: [] }; break;
    case "/v1/apps/fixture-app/observability/requests": body = { source: { available: true }, requests: [{ method: "GET", route: "/long-audit-route/isolated-browser-fixture", status: 200, request_id: "fixture-request-01", trace_id: "fixture-trace-01", duration_ms: 72 }] }; break;
    case "/v1/admin/cluster/network": {
      if (!platform) return res.writeHead(403).end();
      const observed_at = new Date().toISOString();
      const metric = (value: number) => ({ value, samples: 80, observed_at });
      const metrics = {
        rtt_ms: metric(148), jitter_ms: metric(8), retransmission_ratio: metric(.019),
        stall_ratio: metric(searchParams.get("stall_ms") === "10000" ? .01 : .035),
        inbound_bps: metric(14500000), outbound_bps: metric(21400000),
        upload_bytes_sec: metric(2300000), delivery_bytes_sec: metric(3200000),
        read_p50_ms: metric(810), read_p95_ms: metric(5000), read_p99_ms: metric(17200),
        gap_p95_ms: metric(7200), origin_wait_p95_ms: metric(8500), dispatch_p95_ms: metric(0),
      };
      const peer = { network: "AS64500", region: "Europe", connections: 8, total: 16, metrics };
      const detail = {
        name: node.name, metrics, peers: [peer],
        series: Array.from({ length: 16 }, (_,i) => ({
          key: new Date(Date.now()-(15-i)*60_000).toISOString(),
          metrics: i===6 ? {} : Object.fromEntries(Object.entries(metrics).map(([key, m],j) =>
            [key, metric(m.value*(1+0.28*Math.sin(i+j)+0.15*Math.cos(i*2))) ])),
        })),
        sizes: [{ key: "3", metrics, stalls: [45,32,2,1] }],
        protocols: [{ protocol: "h2", probe_host: "service.example.test", configured: true, ready: true, listening: true, alt_svc: true, reachable: true, observed_at, requests: 80, metrics },
          { protocol: "h3", probe_host: "service.example.test", configured: true, ready: true, reachable: false, observed_at, metrics: {listener_responses:metric(126)} }],
        slow: [{ cause: "read_gap", count: 3, examples: [{id: "DAD26E239DE6B012",duration_ms: 80000,gap_ms: 72159}] },
          { cause: "disk", count: 1, examples: [{id: "ADC34568D112CA01",duration_ms: 8000,file_ms: 7600}] }],
      };
      const selected = searchParams.get("node");
      const nodes = [detail, { name: "node-inventory", metrics: { outbound_bps: metric(0) }, peers: [peer] }];
      body = { generated_at: observed_at, since: observed_at, summary: { ...metrics, outbound_bps: { ...metrics.outbound_bps, samples: 2 } }, step_seconds: 60, stall_ms: Number(searchParams.get("stall_ms") ?? 5000), unavailable: [],
        nodes: selected ? [nodes.find(item => item.name === selected) ?? { name: selected, metrics: {} }] : nodes };
      break;
    }
    case "/v1/cluster/nodes": body = { cluster_nodes: [
      { ...node, observed_at: new Date().toISOString(), conditions: { Ready: { status: "True" } } },
      { name: "node-inventory", region: "US", roles: [], status: "Ready", workloads: [
        { kind: "app", id: "fixture-inventory-app", name: "inventory-worker", tenant_id: "fixture-tenant-0", pod_count: 2 },
        { kind: "backing_service", id: "fixture-inventory-db", name: "inventory-db", tenant_id: "fixture-tenant-1", pod_count: 1 },
      ] },
      { name: "node-draining", region: "de", roles: [], status: "Draining" },
      { name: "node-unavailable", region: "Asia Pacific", roles: [], status: "NotReady" },
      { name: "node-unknown-region", roles: [], status: "Unknown" },
    ] }; break;
    case "/v1/cluster/resources": {
      const name = searchParams.get("node");
      const services = name === node.name ? nodeResourceRows : [];
      body = { node: name, observed_at: new Date().toISOString(), services };
      break;
    }
    case "/v1/projects/image-usage": body = platform ? platformDiskImages : imageUsage; break;
    case "/v1/projects": body = { projects: [project] }; break;
    case "/v1/runtimes": body = { runtimes: [
      { id: "fixture-owned-server", name: "Fixture owned server", tenant_id: `fixture-tenant-${tenant}`,
        type: "managed-owned", status: "active", cluster_node_name: node.name, node_key_id: "fixture-node-key" },
      { id: "fixture-shared-server", name: "Fixture shared server", tenant_id: "fixture-other-tenant",
        type: "external-owned", status: "active", labels: { "fugue.io/location-country-code": "DE" } },
    ] }; break;
    case "/v1/node-keys": body = { node_keys: [{
      id: "fixture-node-key", tenant_id: `fixture-tenant-${tenant}`, label: "Visual fixture node key", status: "active",
    }] }; break;
    case "/v1/object-stores": body = { stores: [store] }; break;
    case "/v1/object-stores/fixture-storage/credentials": body = { credentials: [] }; break;
    case "/v1/admin/storage/jobs": body = { jobs: [] }; break;
    case "/v1/admin/storage": body = { observed_at: "2026-11-25T23:00:00Z", configured: true, account_id: "fixture-account",
      buckets_complete: true, longhorn_complete: false, metrics_status: "partial", billing_status: "unknown", warnings: [],
      buckets: [{ name: "fixture-bucket", source: "configured" }], namespaces: [{
        kind: "object-store", resource_id: store.id, name: store.name, tenant_id: app.tenant_id, project_id: project.id,
        bucket: store.bucket, prefix: "/visual-fixture", status: "active",
      }], longhorn: [],
    }; break;
    case "/v1/billing": body = { billing: billing(tenant) }; break;
    case "/v1/billing/summaries": body = { billings: [billing(0), billing(1)], missing_tenant_ids: [] }; break;
    default: return res.writeHead(404).end(JSON.stringify({ error: `No synthetic data for ${path}` }));
  }
  res.end(JSON.stringify(body));
}).listen(Number(process.env.FUGUE_TEST_CONTROL_PLANE_PORT ?? 3319), "127.0.0.1", () => console.log("Synthetic demo control plane ready"));
