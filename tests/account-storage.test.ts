import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { displayQuote, readStorageAction, storageGiB, storagePrice, type StorageOrder } from "@/lib/fugue/account-storage";
import { importVolume } from "@/lib/fugue/storage-capacity";
import { makeStorageApproval, readStorageApproval } from "@/lib/billing/storage-approval";

test("an account member conveys just a private mount, never the legacy default size", () => {
  const volume = { path: "/data", policy: "account" };
  assert.deepEqual(importVolume(volume), { mode: "movable_rwo", capacity_scope: "account", mounts: [{ kind: "directory", path: "/data" }] });
  for (const extra of [{ path: "../other" }, { size: "10Gi" }, { storage_reservation: "0" }, { claim_name: "other" }, { tenant_id: "other" }]) {
    assert.equal(importVolume({ ...volume, ...extra }), null);
  }
});

test("account byte counters keep zero, unknown, small and large quantities distinct", () => {
  assert.equal(storageGiB(), "—");
  assert.equal(storageGiB("0"), "0 GiB");
  assert.equal(storageGiB("4096"), "<0.01 GiB");
  assert.equal(storageGiB("64424509440"), "60 GiB");
  assert.equal(storageGiB("1152921504606846975"), "1073741823.99 GiB");
  assert.equal(storagePrice("30400", "USD"), "USD 0.000304");
  assert.equal(storagePrice("0", "USD"), "USD 0");
  assert.equal(storagePrice("9007199254740993", "USD"), "USD 90071992.54740993");
});

test("approval is bound to the server quote, original workspace and owner across retries", () => {
  process.env.WORKSPACE_STORE_SECRET = randomBytes(48).toString("hex");
  const q: StorageOrder = {
    state: "preview", node_name: "fixture-node", runtime_id: "runtime", tenant_id: "workspace-one",
    capacity_gibibytes: 60, previous_gibibytes: 40, other_bytes: "21474836480",
    total_gibibytes: 60, target_total_gibibytes: 80, minimum_total_gibibytes: 80,
    revision: 3, plan_digest: "a".repeat(64), currency: "USD", activates_envelope: false,
    allow_total_increase: true, executable: true, hourly_delta_microcents: "15200",
    monthly_delta_microcents: "11096000", expires_at: new Date(Date.now() + 60000).toISOString(),
  };
  const owner = "owner@example.invalid";
  const proof = makeStorageApproval(owner, q);
  assert.ok(proof);
  assert.equal(makeStorageApproval(owner, { ...q, executable: false }), undefined);
  assert.equal(makeStorageApproval(owner, { ...q, expires_at: new Date(0).toISOString() }), undefined);
  const ui = displayQuote(q, proof);
  assert.equal(ui.targetTotalGiB, 80);
  for (const hidden of [q.tenant_id, q.node_name!, q.plan_digest]) assert.equal(JSON.stringify(ui).includes(hidden), false);
  const accepted = readStorageApproval(proof, owner, q.tenant_id);
  assert.ok(accepted);
  assert.equal(accepted.body.plan_digest, q.plan_digest);
  assert.equal(accepted.body.preview, false);
  assert.equal(accepted.body.target_total_gibibytes, 80);
  assert.deepEqual(accepted, readStorageApproval(proof, owner, q.tenant_id));
  assert.equal(readStorageApproval(proof, owner, "another"), null);
  assert.equal(readStorageApproval(proof, "other@example.invalid", q.tenant_id), null);
  assert.equal(readStorageApproval("invalid", owner, q.tenant_id), null);
  for (const bad of [0, 1.5, Number.MAX_SAFE_INTEGER, "60"]) assert.equal(readStorageAction({ targetGiB: bad }), null);
  assert.equal(readStorageAction({ approval: proof, targetGiB: 120 }), null);
  assert.equal(readStorageAction({ targetGiB: 60, tenant_id: q.tenant_id }), null);
  assert.deepEqual(readStorageAction({ targetGiB: 60 }), { targetGiB: 60 });
});
