import type {
  AppDetailStatus,
  ConsoleAppDetail,
  ConsoleAppStatus,
} from "@/lib/fugue/console";
import type { components } from "@/lib/fugue/openapi.generated";

export type ObservedStatusTone = "ok" | "run" | "err" | "warn" | "idle";

const DEFAULT_MAX_AGE_MS = 60_000;
const READY_PHASES = ["deployed", "ready", "running", "active", "healthy"];
type ConsoleStatus = ConsoleAppStatus | AppDetailStatus;
export type ObservedAppShape = {
  spec?: ConsoleAppDetail["spec"];
  route?: ConsoleAppDetail["route"];
  status?: ConsoleStatus | null;
  stored_status?: ConsoleStatus | null;
  observed_status?: ConsoleAppDetail["observed_status"];
};

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function appNeedsService(spec: ObservedAppShape["spec"]): boolean {
  if ((spec?.ports ?? []).some((port) => finite(port) && port > 0)) return true;
  const ssh = spec?.ssh;
  if (ssh === true) return true;
  if (ssh && typeof ssh === "object") {
    const enabled = (ssh as { enabled?: unknown }).enabled;
    return enabled === true;
  }
  return false;
}

/**
 * Green is deliberately evidence-bound. A durable `status.phase=deployed`
 * or historical replica count never qualifies by itself.
 */
export function isObservedReady(
  app: ObservedAppShape,
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
): boolean {
  const observed = app.observed_status;
  const specReplicas = app.spec?.replicas;
  const observedDesired = observed?.desired_replicas;
  // Both sides of the desired/observed contract must agree. Trusting a lower
  // observed desired count would let an incomplete rollout satisfy a weaker
  // readiness threshold than the current durable spec.
  if (
    !observed ||
    !finite(specReplicas) ||
    !finite(observedDesired) ||
    specReplicas <= 0 ||
    observedDesired !== specReplicas
  ) {
    return false;
  }
  const desired = specReplicas;
  if (String(observed.phase ?? "").toLowerCase() !== "deployed") return false;
  if (observed.fresh !== true) return false;
  if (!observed.observed_at) return false;
  const observedAt = Date.parse(observed.observed_at);
  if (!Number.isFinite(observedAt) || observedAt > now + 30_000 || now - observedAt > maxAgeMs) {
    return false;
  }
  if (!observed.cluster_id || !observed.evidence_source) return false;
  if (observed.runtime_object_present !== true || observed.namespace_present !== true) return false;
  // Active apps must have a proven endpoint. This intentionally fails closed
  // for background apps until the backend explicitly supplies endpoint
  // evidence, avoiding a false green from the route/control-plane state.
  if (observed.endpoint_present !== true || observed.endpoint_ready !== true) return false;
  if (appNeedsService(app.spec) && observed.service_present !== true) return false;
  const ready = observed.ready_replicas;
  const physical = observed.physical_replicas;
  if (!finite(ready) || ready < desired) return false;
  if (!finite(physical) || physical < desired || physical <= 0) return false;
  if (finite(observed.physical_desired_replicas) && observed.physical_desired_replicas < desired) return false;
  if (!finite(observed.generation) || !finite(observed.observed_generation) || observed.generation <= 0) {
    return false;
  }
  if (observed.observed_generation < observed.generation) return false;
  if (observed.image_present !== true) return false;
  if ((observed.invariant_violations ?? []).length > 0) return false;
  return true;
}

export function observedStatusTone(
  app: ObservedAppShape,
  now = Date.now(),
): ObservedStatusTone {
  if (isObservedReady(app, now)) return "ok";
  const phase = String(app.observed_status?.phase ?? app.status?.phase ?? "").toLowerCase();
  if (["failed", "error", "stop_blocked"].includes(phase) || (app.observed_status?.invariant_violations?.length ?? 0) > 0) {
    return "err";
  }
  if (["stopping", "pausing", "pausing_for_access", "deploying", "progressing", "building", "queued", "pending", "migrating"].includes(phase)) {
    return "run";
  }
  if (["paused_for_billing", "paused_for_access", "disabled", "paused", "stopped", "unavailable", "unknown", "deleting"].includes(phase)) {
    return "warn";
  }
  if (READY_PHASES.includes(phase)) return "warn";
  return "idle";
}

export function observedStatusLabel(
  app: ObservedAppShape,
): string {
  if (app.observed_status?.phase) return app.observed_status.phase;
  const legacy = String(app.status?.phase ?? "").trim();
  if (READY_PHASES.includes(legacy.toLowerCase())) {
    return "unknown";
  }
  return legacy || "unknown";
}

export function appRuntimeIndicator(app: ObservedAppShape, now: number) {
  const tone = observedStatusTone(app, now);
  if (tone === "ok") return { tone, label: "running" };
  const phase = observedStatusLabel(app);
  const label = READY_PHASES.includes(phase.toLowerCase())
    ? tone === "err" ? "unavailable" : "unknown"
    : phase;
  return { tone, label };
}

export function lastFailedOperation(
  app: ObservedAppShape,
): ConsoleAppStatus["last_failed_operation"] {
  return app.status?.last_failed_operation ?? app.stored_status?.last_failed_operation ?? null;
}

export function observedFailureSummary(
  app: ObservedAppShape,
): string | null {
  const failure = lastFailedOperation(app);
  if (failure?.error_message || failure?.result_message) {
    return failure.error_message || failure.result_message || null;
  }
  if (failure) {
    const type = String(failure.type ?? '').trim();
    const id = String(failure.id ?? '').trim();
    if (type && id) return `${type} (${id})`;
    if (type || id) return type || id;
  }
  return null;
}

export const DATABASE_RESIZE_OPERATION = "database-resize";
type ResizeOperation = Pick<components["schemas"]["OperationSummary"],
  "app_id" | "service_id" | "type" | "status" | "requested_by_type" | "requested_by_id" |
  "created_at" | "completed_at"
>;

function databaseResizePolicy(operation: ResizeOperation): string | undefined {
  if (operation.requested_by_type !== "system") {
    return operation.requested_by_type ? "manual" : undefined;
  }
  return /^fugue-controller\/(postgres-(?:memory-request|cpu-request-downscale|cpu-limit-upscale))\//
    .exec(operation.requested_by_id)?.[1];
}

export function hasSuccessfulDatabaseResize(
  appId: string,
  failure: ResizeOperation,
  operations: readonly ResizeOperation[],
): boolean {
  const policy = databaseResizePolicy(failure);
  const failedAt = Date.parse(failure.completed_at ?? "");
  if (failure.app_id !== appId || failure.type !== DATABASE_RESIZE_OPERATION ||
    failure.status !== "failed" || !failure.service_id || !policy || !Number.isFinite(failedAt)) {
    return false;
  }

  let latestFailure = failedAt;
  let latestSuccess = failedAt;
  for (const operation of operations) {
    if (operation.app_id !== appId || operation.service_id !== failure.service_id ||
      operation.type !== DATABASE_RESIZE_OPERATION || databaseResizePolicy(operation) !== policy) {
      continue;
    }
    const completedAt = Date.parse(operation.completed_at ?? "");
    if (operation.status === "failed" && completedAt > latestFailure) latestFailure = completedAt;
    if (operation.status === "completed" && Date.parse(operation.created_at) > failedAt &&
      completedAt > latestSuccess) latestSuccess = completedAt;
  }
  return latestSuccess > latestFailure;
}

export type ObservedFailureNotice = {
  summary: string;
  type: string | null;
  id: string | null;
  occurredAt: string | null;
  supersededBy: "release" | "database-resize" | null;
};

export function observedFailureNotice(
  app: ObservedAppShape,
  databaseResizeRecovered = false,
): ObservedFailureNotice | null {
  const summary = observedFailureSummary(app);
  if (!summary) return null;

  const failure = lastFailedOperation(app);
  const occurredAt = failure?.completed_at || failure?.updated_at || failure?.created_at || null;
  const status = app.status ?? app.stored_status;
  const readyAt = status?.current_release_ready_at;
  const releaseStartedAt = status?.current_release_started_at;
  const type = String(failure?.type ?? "").trim() || null;
  const id = String(failure?.id ?? "").trim() || null;

  const failedAtMs = occurredAt ? Date.parse(occurredAt) : NaN;
  const releaseMs = releaseStartedAt ? Date.parse(releaseStartedAt) : NaN;
  const newerReleaseReady =
    Boolean(readyAt) &&
    Number.isFinite(failedAtMs) &&
    Number.isFinite(releaseMs) &&
    releaseMs > failedAtMs;

  // Database resizes have their own lifecycle and do not create app releases.
  const supersededBy = type === DATABASE_RESIZE_OPERATION
    ? databaseResizeRecovered ? "database-resize" : null
    : newerReleaseReady ? "release" : null;

  return { summary, type, id, occurredAt, supersededBy };
}

/**
 * Why the current observation fails the readiness contract.
 *
 * `observedStatusMessage` is the wrong thing to show for this: it falls back to
 * `last_message`, which describes the last *operation*. A ready deployment whose
 * observation has merely aged out therefore reported "deployment ready (2/2
 * replicas)" as its reason for being unavailable. These branches mirror the
 * order of the checks in `isObservedReady`, so the reason names the check that
 * actually failed, and none of them can be a success message.
 */
export type ObservedUnreadyReason =
  | { kind: "no_evidence" }
  | { kind: "scaled_to_zero" }
  | { kind: "stale"; ageMs: number }
  | { kind: "violations"; violations: string[] }
  | { kind: "converging" }
  | { kind: "phase"; phase: string }
  | { kind: "endpoint" }
  | { kind: "replicas"; ready: number | null; desired: number }
  | { kind: "image" }
  | { kind: "unknown" };

export function observedUnreadyReason(
  app: ObservedAppShape,
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
): ObservedUnreadyReason | null {
  if (isObservedReady(app, now, maxAgeMs)) return null;

  const observed = app.observed_status;
  if (!observed) return { kind: "no_evidence" };

  const specReplicas = app.spec?.replicas;

  const violations = observed.invariant_violations ?? [];
  if (violations.length > 0) return { kind: "violations", violations: [...violations] };

  // Staleness outranks the remaining branches: once the evidence has aged out,
  // every field below it describes a moment that may no longer hold.
  const observedAt = observed.observed_at ? Date.parse(observed.observed_at) : NaN;
  if (observed.fresh !== true || !Number.isFinite(observedAt)) {
    return { kind: "stale", ageMs: Number.isFinite(observedAt) ? Math.max(0, now - observedAt) : 0 };
  }
  if (observedAt > now + 30_000 || now - observedAt > maxAgeMs) {
    return { kind: "stale", ageMs: Math.max(0, now - observedAt) };
  }

  const phase = String(observed.phase ?? "").toLowerCase();
  if (["pausing", "paused_for_billing", "pausing_for_access", "paused_for_access", "stopping", "stop_blocked"].includes(phase)) {
    return { kind: "phase", phase };
  }
  if (specReplicas === 0 && phase === "disabled") return { kind: "scaled_to_zero" };
  const desired = finite(specReplicas) ? specReplicas : observed.desired_replicas;
  if (
    !finite(desired) ||
    !finite(observed.desired_replicas) ||
    observed.desired_replicas !== desired ||
    !finite(observed.generation) ||
    !finite(observed.observed_generation) ||
    observed.generation <= 0 ||
    observed.observed_generation < observed.generation
  ) {
    return { kind: "converging" };
  }

  if (phase !== "deployed") return { kind: "phase", phase: observed.phase || "unknown" };

  if (
    !observed.cluster_id ||
    !observed.evidence_source ||
    observed.runtime_object_present !== true ||
    observed.namespace_present !== true ||
    observed.endpoint_present !== true ||
    observed.endpoint_ready !== true ||
    (appNeedsService(app.spec) && observed.service_present !== true)
  ) {
    return { kind: "endpoint" };
  }

  const ready = observed.ready_replicas;
  const physical = observed.physical_replicas;
  if (
    !finite(ready) ||
    ready < desired ||
    !finite(physical) ||
    physical < desired ||
    physical <= 0 ||
    (finite(observed.physical_desired_replicas) && observed.physical_desired_replicas < desired)
  ) {
    return { kind: "replicas", ready: finite(ready) ? ready : null, desired };
  }

  if (observed.image_present !== true) return { kind: "image" };

  return { kind: "unknown" };
}

/** Current observation context for a warning; deliberately not labelled as a failure. */
export function observedStatusMessage(
  app: ObservedAppShape,
): string | null {
  return (
    app.observed_status?.message ||
    app.observed_status?.reason ||
    app.status?.last_message ||
    app.stored_status?.last_message ||
    null
  );
}
