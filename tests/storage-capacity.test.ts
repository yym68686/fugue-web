import assert from "node:assert/strict";
import test from "node:test";
import { capacityApproval, capacityBytes, capacityQuery, type Capacity } from "@/lib/fugue/storage-capacity";

test("storage shows missing measurements and explicit zero differently", () => {
  assert.equal(capacityBytes(undefined), "—");
  assert.equal(capacityBytes(0), "0 B");
  assert.equal(capacityQuery(" 20Gi ", "full"), "storage_size=20Gi&storage_reservation=20Gi");
  assert.equal(capacityQuery("20Gi", "zero"), "storage_size=20Gi&storage_reservation=0");
});

test("only the reviewed plan's target and preconditions can be submitted", () => {
  const view: Capacity = {
    volume_id: "volume", binding_revision: 2, spec_sha256: "a".repeat(64),
    desired: { storage_size: "20Gi", storage_reservation: "20Gi" },
    effective: { state: "verified", accounting_basis: "thick_lv" },
    capabilities: { reservation: ["full", "zero"], in_place_reservation: false, in_place_limit_growth: false },
    plan: {
      action: "replace_volume", executable: true, digest: "b".repeat(64),
      target: { storage_size: "21Gi", storage_reservation: "0" },
      requires_copy: true, requires_downtime: true, additional_parent_bytes: 0, additional_tenant_budget_bytes: 0,
    },
  };
  const first = capacityApproval(view, "same-key");
  assert.ok(first);
  assert.equal(first.body.storage_reservation, "0");
  assert.equal(first.body.storage_size, "21Gi");
  assert.equal(first.body.expected_binding_revision, 2);
  assert.equal(first.headers["If-Match"], `"${view.spec_sha256}"`);
  assert.equal(first.headers["Idempotency-Key"], "same-key");
  assert.deepEqual(capacityApproval(view, "same-key"), first);
  assert.equal(capacityApproval({ ...view, pending: view.desired }, "key"), null);
  assert.equal(capacityApproval({ ...view, plan: { ...view.plan!, executable: false } }, "key"), null);
  assert.equal(capacityApproval({ ...view, effective: { state: "unverified", accounting_basis: "unknown" } }, "key"), null);
});
