import type { components } from "@/lib/fugue/openapi.generated";
import { formatDiskMeasurement } from "@/lib/fugue/disk-usage";

export type Capacity = components["schemas"]["AppStorageCapacity"];
type Request = components["schemas"]["StorageCapacityRequest"];

export function capacityBytes(bytes?: number) {
  return formatDiskMeasurement({ bytes: bytes ?? null, incomplete: bytes == null });
}

export type ReservationChoice = "platform" | "zero" | "full";

function reservationFields(limit: string, policy: ReservationChoice): Record<string, string> {
  return policy === "platform" ? {} : { storage_reservation: policy === "zero" ? "0" : limit };
}

type Volume = components["schemas"]["AppPersistentStorageSpec"];

export function importVolume(value: unknown): Volume | undefined | null {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { path, size, policy } = value as Record<string, unknown>;
  if (typeof path !== "string") return null;
  const mount = path.trim();
  if (!mount.startsWith("/") || mount.length > 1024 ||
      mount.split("/").slice(1).some((part) => !part || part === "." || part === "..")) return null;
  if (policy === "account") {
    if (Object.keys(value).some((key) => key !== "policy" && key !== "path")) return null;
    return { mode: "movable_rwo", capacity_scope: "account", mounts: [{ kind: "directory", path: mount }] };
  }
  if (typeof size !== "string" ||
      (policy !== "platform" && policy !== "zero" && policy !== "full")) return null;
  const limit = size.trim();
  if (!limit || limit.length > 64 || limit === "0") return null;
  return {
    mode: "movable_rwo", storage_size: limit, mounts: [{ kind: "directory", path: mount }],
    ...reservationFields(limit, policy),
  };
}

export function capacityQuery(size: string, policy: ReservationChoice) {
  const limit = size.trim();
  return new URLSearchParams({
    storage_size: limit,
    ...reservationFields(limit, policy),
  }).toString();
}

// Approval is for this exact plan. Do not rebuild the body from live form
// values when the user retries a lost response.
export function capacityApproval(view: Capacity, key: string) {
  const plan = view.plan;
  if (!plan?.executable || plan.action !== "replace_volume" || plan.blockers?.length ||
      view.effective.state !== "verified" || view.pending || view.effective.pending_write_limit_bytes != null || !plan.requires_copy ||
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
