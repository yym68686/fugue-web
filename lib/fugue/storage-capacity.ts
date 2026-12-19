import type { components } from "@/lib/fugue/openapi.generated";
import { formatDiskMeasurement } from "@/lib/fugue/disk-usage";

export type Capacity = components["schemas"]["AppStorageCapacity"];
type Request = components["schemas"]["StorageCapacityRequest"];

export function capacityBytes(bytes?: number) {
  return formatDiskMeasurement({ bytes: bytes ?? null, incomplete: bytes == null });
}

export function capacityQuery(size: string, policy: "zero" | "full") {
  const limit = size.trim();
  return new URLSearchParams({
    storage_size: limit,
    storage_reservation: policy === "zero" ? "0" : limit,
  }).toString();
}

// Approval is for this exact plan. Do not rebuild the body from live form
// values when the user retries a lost response.
export function capacityApproval(view: Capacity, key: string) {
  const plan = view.plan;
  if (!plan?.executable || plan.action !== "replace_volume" || plan.blockers?.length ||
      view.effective.state !== "verified" || view.pending || !plan.requires_copy ||
      !plan.requires_downtime || !plan.digest || !plan.target.storage_reservation) return null;
  const body: Request = {
    storage_size: plan.target.storage_size,
    storage_reservation: plan.target.storage_reservation,
    expected_binding_revision: view.binding_revision,
    plan_digest: plan.digest,
    allow_replacement: true,
    allow_downtime: true,
  };
  return {
    body,
    headers: { "Content-Type": "application/json", "If-Match": `"${view.spec_sha256}"`, "Idempotency-Key": key },
  };
}
