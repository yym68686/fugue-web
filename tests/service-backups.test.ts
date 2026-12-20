import assert from "node:assert/strict";
import test from "node:test";
import { serviceBackupRows, executableDrill, parseBackupAction, maxRetentionDays,
  type BackupStatus, type BackupPlan } from "@/lib/fugue/service-backups";

function status(): BackupStatus {
  const target = { type: "persistent-storage" as const, app_id: "service_a" };
  return {
    app: { id: "service_a" },
    policies: [{ id: "policy_1", target, app_id: target.app_id, enabled: true,
      protection_requirement: "online_snapshot", retention: { mode: "days", retain_days: 7 } }],
    posture: [{ target, status: "active", policy_id: "policy_1", recovery_artifact_id: "artifact_1",
      recovery_point_at: "2026-12-20T00:00:00Z", remote_verified_at: "2026-12-20T00:04:00Z",
      metering_scope: "shared_repository", billable_bytes: 123, recovery_uploaded_bytes: "0",
      actions: ["backup","configure","preview_clone","execute_clone","replace"], protection_state: "protected",
      capabilities: ["online_snapshot"], approved_backend_id: "repo_1", restore_drill_status: "succeeded",
      drill_artifact_id: "older_1", drill_at: "2026-12-18T22:00:00Z", internal_note: "private-object-path" },
      { target: { type: "app-database", app_id: "other" }, status: "active", actions: ["backup"] }],
  };
}

test("service backup controls depend on both the authorized capabilities and the selected service", () => {
  const view = status();
  assert.throws(() => serviceBackupRows("other", view));
  const rows = serviceBackupRows("service_a", view);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].actions, ["backup","configure","preview_clone","execute_clone"]);
  assert.equal(rows[0].samePoint, false);
  assert.equal(rows[0].billable, undefined);
  assert.equal(rows[0].uploaded, "0");
  assert.doesNotMatch(JSON.stringify(rows), /private-object-path|other/);
  const posture = view.posture![0];
  delete posture.protection_state;
  assert.deepEqual(serviceBackupRows("service_a", view)[0].actions, []);
  posture.protection_state = "protected";
  view.policies![0].app_id = "other";
  assert.deepEqual(serviceBackupRows("service_a", view)[0].actions, []);
  view.policies![0].app_id = "service_a";
  posture.actions = [];
  assert.deepEqual(serviceBackupRows("service_a", view)[0].actions, []);
});

test("an isolated preview cannot be replayed through legacy, expired, blocked or replacement requests", () => {
  const now = Date.now();
  const plan: BackupPlan = { id: "plan_1", mode: "clone", execution_version: 2, plan_digest: "a".repeat(64),
    expires_at: new Date(now + 10_000).toISOString(), executable: true, blockers: [] };
  assert.ok(executableDrill(plan, now));
  for (const override of [{ mode: "replace" as const }, { blockers: ["restore_writer_unfenced"] },
    { execution_version: undefined }, { executable: false }, { plan_digest: "1234" }]) {
    assert.equal(executableDrill({ ...plan, ...override }, now), false);
  }
  assert.equal(executableDrill(plan, now + 10_000), false);
  const input = { action: "execute", plan: plan.id, digest: plan.plan_digest };
  assert.deepEqual(parseBackupAction(input), input);
  for (const override of [{ plan: "../../" }, { app_id: "other" }, { mode: "replace" },
    { confirm_replace: true }, { execution_version: 1 }]) {
    assert.equal(parseBackupAction({ ...input, ...override }), null);
  }
});

test("daily policies use an explicit day unit and cannot submit a combined legacy limit", () => {
  const config = { action: "configure", backend: "repo_1", days: 7, policy: "policy_1" };
  assert.deepEqual(parseBackupAction(config), config);
  assert.ok(parseBackupAction({ ...config, days: 366 }));
  for (const days of [0, 1.2, NaN, "7", maxRetentionDays + 1]) assert.equal(parseBackupAction({ ...config, days }), null);
  assert.equal(parseBackupAction({ ...config, retain_count: 3 }), null);
});

test("a retention digest must be bound to an existing policy", () => {
  const request = {action:"configure", days:4, backend:"r2", digest:"b".repeat(64)};
  assert.equal(parseBackupAction(request), null);
  assert.equal(parseBackupAction({...request, policy:"one", digest:"invalid"}), null);
  assert.deepEqual(parseBackupAction({...request, policy:"one"}), {...request, policy:"one"});
});

test("logical and snapshot policies on the same database keep separate evidence", () => {
  const target = {type:"app-database" as const,app_id:"service_a"};
  const status: BackupStatus = {app:{id:"service_a"},
    policies: ["dump","volume"].map(id => ({id,enabled:true,target,app_id:"service_a"})),
    posture:[
      {target, policy_id:"dump", effective_engine:"logical-pgdump", status:"active", protection_state:"unknown"},
      {target, policy_id:"volume", effective_engine:"longhorn-snapshot", status:"active",
        protection_state:"protected", recovery_artifact_id:"point", remote_verified_at:"2026-12-10T03:00:00Z"},
    ]};
  const rows = serviceBackupRows("service_a",status);
  assert.equal(rows[0].verified, undefined);
  assert.equal(rows[0].state,"unknown");
  assert.equal(rows[1].state,"protected");
  assert.equal(rows[1].artifact,"point");
});
