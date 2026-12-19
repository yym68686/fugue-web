import "server-only";
import { randomUUID } from "node:crypto";
import { sealText, unsealText } from "@/lib/security/seal";
import type { StorageOrder, StorageRequest } from "@/lib/fugue/account-storage";

const purpose = "workspace.storage-capacity.v1";
type Approval = { purpose: string; owner: string; key: string; body: StorageRequest };

export function makeStorageApproval(owner: string, order: StorageOrder) {
  if (order.state !== "preview" || !order.executable || order.blocker || !order.node_name ||
      !order.allow_total_increase || !/^[a-f0-9]{64}$/.test(order.plan_digest) ||
      !Number.isSafeInteger(order.target_total_gibibytes) || order.target_total_gibibytes < order.capacity_gibibytes ||
      !(Date.parse(order.expires_at) > Date.now())) return undefined;
  const approval: Approval = {
    purpose, owner, key: randomUUID(),
    body: {
      tenant_id: order.tenant_id, runtime_id: order.runtime_id, node_name: order.node_name,
      capacity_gibibytes: order.capacity_gibibytes, allow_total_increase: true,
      plan_digest: order.plan_digest, expires_at: order.expires_at, preview: false,
      target_total_gibibytes: order.target_total_gibibytes,
    },
  };
  return sealText(JSON.stringify(approval));
}

export function readStorageApproval(value: string, owner: string, tenant: string) {
  try {
    const approval: Approval = JSON.parse(unsealText(value));
    // Only the control plane knows whether a now-expired quote already has a
    // receipt. Replaying the original key must still work after an interruption.
    if (approval.purpose === purpose && approval.owner === owner && approval.body.tenant_id === tenant &&
        approval.body.preview === false && approval.key && approval.body.plan_digest) return approval;
  } catch {
    return null;
  }
  return null;
}
