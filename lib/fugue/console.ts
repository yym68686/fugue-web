import "server-only";

import type { WorkspaceAccess } from "@/lib/workspace/store";
import type { ImageMeasurementStatus } from "@/lib/format";
import type { components as FugueAPIComponents } from "@/lib/fugue/openapi.generated";
import { readBoundedResponseBody } from "@/lib/security/read-bounded-response-body";
import { DATABASE_RESIZE_OPERATION, hasSuccessfulDatabaseResize } from "@/lib/fugue/observed-status";
import { apiTimingName, measurePageDependency, recordPageBackendTiming } from "@/lib/server/page-timing";

export type { ImageMeasurementStatus } from "@/lib/format";

/**
 * Minimal client for the fugue backend "console" aggregation endpoints.
 *
 * These endpoints are purpose-built for the web console: they return the
 * project gallery and per-project detail (apps + resource usage) already
 * scoped to the caller's workspace, because the admin key we authenticate
 * with is tenant-scoped. That gives us multi-tenant isolation for free — the
 * backend only ever returns projects the key can see.
 */

export type ConsoleResourceUsage = {
  cpu_millicores?: number;
  memory_bytes?: number;
  ephemeral_storage_bytes?: number;
  persistent_storage_used_bytes?: number;
  persistent_storage_capacity_bytes?: number;
};

/* ---- billing (managed-cap editor + price book) ---- */

export type BillingResourceSpec = {
  cpu_millicores?: number;
  memory_mebibytes?: number;
  storage_gibibytes?: number;
};

export type BillingPriceBook = {
  currency: string;
  hours_per_month: number;
  cpu_microcents_per_millicore_hour: number;
  memory_microcents_per_mib_hour: number;
  storage_microcents_per_gib_hour: number;
};

export type BillingEvent = {
  id: string;
  type: string;
  amount_microcents: number;
  balance_after_microcents: number;
  created_at?: string | null;
  metadata?: Record<string, string> | null;
};

export type BillingSummary = {
  tenant_id: string;
  app_count?: number;
  status: string;
  status_reason?: string | null;
  byo_vps_free?: boolean;
  over_cap?: boolean;
  balance_restricted?: boolean;
  paused_workloads?: FugueAPIComponents["schemas"]["BillingWorkloadPause"][];
  managed_cap: BillingResourceSpec;
  managed_committed?: BillingResourceSpec;
  managed_available?: BillingResourceSpec;
  // Present when the summary is fetched with include_current_usage=true. The
  // backend fills it in from live cluster metrics (or null when unavailable).
  current_usage?: ConsoleResourceUsage | null;
  price_book: BillingPriceBook;
  hourly_rate_microcents: number;
  monthly_estimate_microcents: number;
  balance_microcents: number;
  runway_hours?: number | null;
  last_accrued_at?: string | null;
  updated_at?: string | null;
  events?: BillingEvent[];
};

export type ConsoleProjectBadge = {
  kind: string;
  label: string;
  meta: string;
};

export type ConsoleProjectLifecycle = {
  label: string;
  live: boolean;
  sync_mode: string;
  tone: string;
};

export type ConsoleProjectSummary = {
  id: string;
  name: string;
  app_count: number;
  service_count: number;
  resource_usage_snapshot: ConsoleResourceUsage;
  service_badges: ConsoleProjectBadge[];
  lifecycle: ConsoleProjectLifecycle;
};

type GeneratedAppStatus = FugueAPIComponents["schemas"]["AppStatus"];
type GeneratedOperationFailure = { [key: string]: any };
type GeneratedObservedStatus = { [key: string]: any };
export type ImageMeasurementReason =
  | "digest_conflict" | "size_conflict" | "stale_inventory"
  | "missing_manifest_evidence" | "missing_size_evidence"
  | "missing_manifest_size_evidence" | "missing_blob_size_evidence"
  | "missing_child_manifest" | "missing_blob" | "no_storage_evidence"
  | "registry_not_configured";

// The Console adapter still accepts older backend responses that predate some
// required contract fields, but the field names and value types come only from
// the generated OpenAPI source. The UI's readiness gate treats every omitted
// field as unknown, so compatibility cannot turn a partial response green.
export type ConsoleOperationFailure = Partial<GeneratedOperationFailure>;
export type ConsoleAppStatus = Omit<Partial<GeneratedAppStatus>, "last_failed_operation"> & {
  last_failed_operation?: ConsoleOperationFailure | null;
};

/** Point-in-time runtime evidence; omitted fields mean the query could not
 * prove that fact. This is intentionally separate from ConsoleAppStatus. */
export type ConsoleObservedStatus = Partial<GeneratedObservedStatus>;

export type ConsoleAppRoute = {
  hostname?: string;
  path_prefix?: string;
  public_url?: string;
  service_port?: number;
  // Retain legacy aliases while older Console adapters are still accepted.
  host?: string;
  path?: string;
  url?: string;
};

/** A detected technology (language/framework/runtime) for an app. */
export type AppTechnology = {
  kind: string; // e.g. "language" | "framework" | "runtime"
  slug: string;
  name: string;
  source?: string;
};

export type ConsoleApp = {
  storage_summary?: FugueAPIComponents["schemas"]["AppStorageSummary"];
  id: string;
  tenant_id?: string;
  project_id?: string;
  name: string;
  spec?: AppSpec;
  description?: string;
  route?: ConsoleAppRoute | null;
  status?: ConsoleAppStatus;
  observed_status?: ConsoleObservedStatus | null;
  stored_status?: ConsoleAppStatus | null;
  current_resource_usage?: ConsoleResourceUsage | null;
  backing_services?: BackingService[];
  tech_stack?: AppTechnology[];
  build_source?: AppSource | null;
  origin_source?: AppSource | null;
  created_at?: string;
  updated_at?: string;
};

export type ConsoleProject = {
  id?: string;
  tenant_id?: string;
  name?: string;
  slug?: string;
  description?: string;
  created_at?: string;
  updated_at?: string;
};

export type ConsoleProjectDetail = {
  project: ConsoleProject | null;
  project_id: string;
  project_name: string;
  apps: ConsoleApp[];
};

export type ProjectImageUsage = {
  project_id: string;
  version_count: number;
  current_version_count: number;
  stale_version_count: number;
  total_size_bytes?: number;
  current_size_bytes?: number;
  stale_size_bytes?: number;
  reclaimable_size_bytes?: number;
  measurement_status?: ImageMeasurementStatus;
  measurement_note?: string;
  measurement_reasons?: ImageMeasurementReason[];
  apps?: AppImageUsageMeasurement[];
};

export type ProjectImageUsageResponse = {
  registry_configured?: boolean;
  reclaim_requires_gc?: boolean;
  reclaim_note?: string;
  image_store_mode?: string;
  measurement_status: ImageMeasurementStatus;
  measurement_note?: string;
  measurement_reasons?: ImageMeasurementReason[];
  observed_at?: string;
  projects: ProjectImageUsage[];
};

export type ProjectImageMeasurement = {
  total_size_bytes?: number;
  measurement_status: ImageMeasurementStatus;
  measurement_note?: string;
  measurement_reasons?: ImageMeasurementReason[];
};

type AppImageUsageMeasurement = ProjectImageMeasurement & { app_id: string };

/** Aggregated resource usage for a single project, computed on the frontend. */
export type ProjectResourceRollup = {
  cpu_millicores: number;
  memory_bytes: number;
  ephemeral_storage_bytes: number;
  persistent_storage_used_bytes?: number;
  persistent_storage_capacity_bytes?: number;
  image_total_bytes?: number;
  image_measurement_status: ImageMeasurementStatus;
  image_measurement_note?: string;
  image_measurement_reasons?: ImageMeasurementReason[];
  image_observed_at?: string;
};

export type ClusterNodeStat = {
  schedulable_free_bytes?: number;
  capacity_bytes?: number;
  allocatable_bytes?: number;
  used_bytes?: number;
  usage_percent?: number;
  requested_bytes?: number;
  request_percent?: number;
};

export type ClusterNodeCpuStat = {
  schedulable_free_millicores?: number;
  capacity_millicores?: number;
  allocatable_millicores?: number;
  used_millicores?: number;
  usage_percent?: number;
  requested_millicores?: number;
  request_percent?: number;
};

/** A pod belonging to a workload scheduled on a node. */
export type ClusterNodeWorkloadPod = FugueAPIComponents["schemas"]["ClusterNodeWorkloadPod"];

/** A workload (app or backing service) scheduled on a node. */
export type ClusterNodeWorkload = FugueAPIComponents["schemas"]["ClusterNodeWorkload"];

/**
 * Effective node role/capability policy. The backend fills the `effective_*`
 * flags in only for platform-admin principals; they are the authoritative
 * source for whether a node acts as edge / dns / control-plane / app runtime.
 */
export type ClusterNodePolicy = {
  effective_app_runtime?: boolean;
  effective_builds?: boolean;
  effective_edge?: boolean;
  effective_dns?: boolean;
  effective_control_plane_role?: string;
  effective_dedicated_mode?: string;
  effective_schedulable?: boolean;
};

export type ClusterNode = {
  edge_observation?: FugueAPIComponents["schemas"]["EdgeNodeInventoryObservation"];
  name: string;
  status: string;
  roles?: string[];
  region?: string;
  zone?: string;
  internal_ip?: string;
  external_ip?: string;
  public_ip?: string;
  kubelet_version?: string;
  os_image?: string;
  container_runtime?: string;
  cpu?: ClusterNodeCpuStat;
  memory?: ClusterNodeStat;
  ephemeral_storage?: ClusterNodeStat;
  image_filesystem?: ClusterNodeStat | null;
  policy?: ClusterNodePolicy;
  workloads?: ClusterNodeWorkload[];
  observed_at?: string;
  created_at?: string;
};

export class FugueApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "FugueApiError";
    this.status = status;
    this.code = code;
  }
}

function readApiBaseUrl(): string {
  const raw = (process.env.FUGUE_INTERNAL_API_URL ?? process.env.FUGUE_API_URL)?.trim();
  if (!raw) {
    throw new Error("Missing FUGUE_API_URL. Configure the fugue backend URL.");
  }
  return raw.replace(/\/+$/, "");
}

/**
 * Extract the backend's human-readable error message from a failed response.
 * The fugue API returns `{ error, code, category, retryable }`; fall back to a
 * generic message when the body is empty or unparseable.
 */
async function readFugueError(
  response: Response,
  method: string,
  path: string,
): Promise<FugueApiError> {
  let message = `fugue ${method} ${path} failed with ${response.status}`;
  let code: string | undefined;
  try {
    const text = await readBoundedResponseBody(response);
    if (text) {
      const body = JSON.parse(text) as { error?: unknown; code?: unknown } | null;
      if (typeof body?.error === "string") message = body.error;
      if (typeof body?.code === "string") code = body.code;
    }
  } catch {
    // keep the generic message
  }
  return new FugueApiError(response.status, message, code);
}

type FugueReadOptions = { signal?: AbortSignal; onResponse?: (response: Response) => void };

export async function fugueGet<T>(adminKey: string, path: string, options?: FugueReadOptions): Promise<T> {
  return measurePageDependency("api", apiTimingName(path), () => fugueGetUnmeasured<T>(adminKey, path, options));
}

async function fugueGetUnmeasured<T>(adminKey: string, path: string, options?: FugueReadOptions): Promise<T> {
  const url = `${readApiBaseUrl()}${path}`;
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${adminKey}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: options?.signal,
  });

  options?.onResponse?.(response);
  recordPageBackendTiming(response.headers.get("server-timing"));

  if (!response.ok) {
    throw await readFugueError(response, "GET", path);
  }

  return (await response.json()) as T;
}

export async function fugueSend<T>(
  adminKey: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  options?: FugueReadOptions & { ifMatch?: string; idempotencyKey?: string; redirect?: RequestRedirect },
): Promise<T> {
  const url = `${readApiBaseUrl()}${path}`;
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${adminKey}`,
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options?.ifMatch ? { "If-Match": options.ifMatch } : {}),
      ...(options?.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: options?.signal,
    redirect: options?.redirect,
  });

  options?.onResponse?.(response);
  if (!response.ok) {
    throw await readFugueError(response, method, path);
  }

  // Some mutations return 204 No Content.
  if (response.status === 204) {
    return {} as T;
  }
  const text = await response.text();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

/**
 * POST a multipart/form-data body to the backend (used for source uploads).
 * The Authorization header is set here; the browser/undici sets the multipart
 * Content-Type + boundary automatically from the FormData.
 */
async function fugueSendForm<T>(
  adminKey: string,
  path: string,
  form: FormData,
): Promise<T> {
  const url = `${readApiBaseUrl()}${path}`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${adminKey}`,
      Accept: "application/json",
    },
    body: form,
    cache: "no-store",
  });

  if (!response.ok) {
    throw await readFugueError(response, "POST", path);
  }
  const text = await response.text();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

export function isFugueNotFound(error: unknown): boolean {
  return error instanceof FugueApiError && error.status === 404;
}

/** The public HTTP status carried by a FugueApiError, or null. */
export function fugueErrorStatus(error: unknown): number | null {
  return error instanceof FugueApiError ? error.status : null;
}

function readBootstrapKey(): string {
  const raw = process.env.FUGUE_BOOTSTRAP_KEY?.trim();
  if (!raw) {
    throw new Error(
      "Missing FUGUE_BOOTSTRAP_KEY. Platform-admin views require the bootstrap key.",
    );
  }
  return raw;
}

/** List the projects visible to this workspace's admin key. */
export async function listConsoleGallery(
  adminKey: string,
): Promise<ConsoleProjectSummary[]> {
  const data = await fugueGet<{ projects?: ConsoleProjectSummary[] }>(
    adminKey,
    "/v1/console/gallery?include_live_status=true",
  );
  return Array.isArray(data.projects) ? data.projects : [];
}

/** Fetch a single project's detail (apps + resource usage) by id. */
export async function getConsoleProject(
  adminKey: string,
  projectId: string,
): Promise<ConsoleProjectDetail> {
  const data = await fugueGet<ConsoleProjectDetail>(
    adminKey,
    `/v1/console/projects/${encodeURIComponent(projectId)}?include_live_status=true`,
  );
  return {
    project: data.project ?? null,
    project_id: data.project_id ?? projectId,
    project_name: data.project_name ?? "",
    apps: Array.isArray(data.apps) ? data.apps : [],
  };
}

/**
 * List all apps with their current resource usage. The gallery endpoint
 * deliberately skips resource usage, so we fetch it here and roll it up by
 * project on the frontend.
 */
export async function listAppsWithUsage(adminKey: string): Promise<ConsoleApp[]> {
  const data = await fugueGet<{ apps?: ConsoleApp[] }>(
    adminKey,
    "/v1/apps?view=summary&include_resource_usage=true&include_live_status=true",
  );
  return Array.isArray(data.apps) ? data.apps : [];
}

/** Refresh only live app status for the requested project. */
export async function listProjectAppsWithLiveStatus(
  adminKey: string,
  projectId: string,
  signal: AbortSignal,
): Promise<ConsoleApp[]> {
  const params = new URLSearchParams({
    view: "summary", include_resource_usage: "false", include_live_status: "true",
  });
  if (projectId !== "unassigned") params.set("project_id", projectId);
  const { apps } = await fugueGet<{ apps: ConsoleApp[] }>(adminKey, `/v1/apps?${params}`, { signal });
  const expectedProject = projectId === "unassigned" ? "" : projectId;
  return apps.filter((app) => (app.project_id ?? "") === expectedProject);
}

/**
 * List apps across ALL tenants for the platform admin console. Authenticates
 * with the bootstrap key and omits `tenant_id`, which the backend interprets
 * (for a platform-admin principal) as "every tenant". Only ever called from
 * server components behind an is-admin gate. Each returned app carries its
 * `tenant_id`, so callers can group/attribute by owner.
 */
export async function listAllAppsWithStatus(): Promise<ConsoleApp[]> {
  const data = await fugueGet<{ apps?: ConsoleApp[] }>(
    readBootstrapKey(),
    "/v1/apps?view=summary&include_resource_usage=true&include_live_status=true",
    { signal: AbortSignal.timeout(12_000) },
  );
  if (!Array.isArray(data?.apps)) throw new Error("Fugue returned an incomplete application inventory");
  return data.apps;
}

/** Platform administrator inventory; includes standalone and app-owned databases. */
export async function listAllBackingServicesWithStatus() {
  type Service = FugueAPIComponents["schemas"]["BackingService"];
  const data = await fugueGet<{ backing_services?: Service[] | null }>(
    readBootstrapKey(),
    "/v1/backing-services?include_resource_usage=true&include_live_status=true",
    { signal: AbortSignal.timeout(12_000) },
  );
  if (data?.backing_services === null) return [];
  if (!Array.isArray(data?.backing_services)) throw new Error("Fugue returned an incomplete database inventory");
  return data.backing_services;
}

/** Read disk evidence for the platform user list with a fixed number of requests. */
export async function getPlatformDiskUsageSnapshot() {
  const key = readBootstrapKey();
  const options = { signal: AbortSignal.timeout(8_000) };
  const [apps, services, images] = await Promise.all([
    fugueGet<{ apps: ConsoleApp[] }>(
      key, "/v1/apps?view=summary&include_resource_usage=true&include_live_status=false", options,
    ).then((data) => Array.isArray(data?.apps) ? data.apps : null, () => null),
    fugueGet<{ backing_services: BackingService[] | null }>(
      key, "/v1/backing-services?include_resource_usage=true&include_live_status=false", options,
    ).then((data) => {
      if (data?.backing_services === null) return [];
      return Array.isArray(data?.backing_services) ? data.backing_services : null;
    }, () => null),
    fugueGet<unknown>(key, "/v1/projects/image-usage", options)
      .then(normalizeProjectImageUsageResponse, () => null),
  ]);
  return { apps, services, images };
}

const IMAGE_USAGE_UNAVAILABLE_NOTE =
  "Fugue did not return fresh image storage evidence for this request";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function nonNegativeNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function optionalNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

const IMAGE_MEASUREMENT_REASONS = [
  "digest_conflict",
  "size_conflict",
  "stale_inventory",
  "missing_manifest_evidence",
  "missing_size_evidence",
  "missing_manifest_size_evidence",
  "missing_blob_size_evidence",
  "missing_child_manifest",
  "missing_blob",
  "no_storage_evidence",
  "registry_not_configured",
] as const satisfies readonly ImageMeasurementReason[];

const IMAGE_MEASUREMENT_REASON_SET = new Set<string>(IMAGE_MEASUREMENT_REASONS);

function normalizeImageMeasurementReasons(
  value: unknown,
): ImageMeasurementReason[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<ImageMeasurementReason>();
  const reasons: ImageMeasurementReason[] = [];
  for (const reason of value) {
    if (typeof reason !== "string" || !IMAGE_MEASUREMENT_REASON_SET.has(reason)) continue;
    const normalized = reason as ImageMeasurementReason;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    reasons.push(normalized);
  }
  return reasons.length > 0 ? reasons : undefined;
}

export function normalizeImageMeasurementStatus(
  value: unknown,
  fallback: ImageMeasurementStatus,
): ImageMeasurementStatus {
  switch (value) {
    case "complete":
    case "partial":
    case "unavailable":
      return value;
    default:
      return fallback;
  }
}

export function combineImageMeasurementStatus(
  left: ImageMeasurementStatus | undefined,
  right: ImageMeasurementStatus | undefined,
): ImageMeasurementStatus {
  if (!left) return right ?? "unavailable";
  if (!right || left === right) return left;
  if (left === "complete" && right === "complete") return "complete";
  if (left === "unavailable" && right === "unavailable") return "unavailable";
  return "partial";
}

export function unavailableProjectImageUsageResponse(
  note = IMAGE_USAGE_UNAVAILABLE_NOTE,
): ProjectImageUsageResponse {
  return {
    registry_configured: false,
    reclaim_requires_gc: false,
    measurement_status: "unavailable",
    measurement_note: note,
    projects: [],
  };
}

function normalizeAppImageUsageMeasurements(
  apps: unknown,
  fallback: ImageMeasurementStatus,
): AppImageUsageMeasurement[] | undefined {
  if (!Array.isArray(apps)) return undefined;
  return apps.filter(isRecord).flatMap((app) => {
    const appId = optionalString(app.app_id);
    if (!appId) return [];
    const bytes = optionalNonNegativeNumber(app.total_size_bytes);
    const status = bytes === undefined
      ? "unavailable"
      : normalizeImageMeasurementStatus(app.measurement_status, fallback);
    return [{
      app_id: appId,
      total_size_bytes: status === "unavailable" ? undefined : bytes,
      measurement_status: status,
      measurement_reasons: status === "complete"
        ? undefined : normalizeImageMeasurementReasons(app.measurement_reasons),
    }];
  });
}

/** Normalize both the current contract and older responses safely. */
export function normalizeProjectImageUsageResponse(data: unknown): ProjectImageUsageResponse {
  if (!isRecord(data)) return unavailableProjectImageUsageResponse();

  const rawProjects: unknown[] | null = Array.isArray(data.projects) ? data.projects : null;
  const hasProjectsArray = rawProjects !== null;
  const legacyFallback: ImageMeasurementStatus =
    data.registry_configured === false ? "unavailable" : "complete";
  const measurementStatus = hasProjectsArray
    ? normalizeImageMeasurementStatus(data.measurement_status, legacyFallback)
    : "unavailable";
  const projects = rawProjects
    ? rawProjects
        .filter(isRecord)
        .map((project): ProjectImageUsage | null => {
          const projectId = optionalString(project.project_id);
          if (!projectId) return null;
          const totalSizeBytes = optionalNonNegativeNumber(project.total_size_bytes);
          const projectMeasurementStatus = normalizeImageMeasurementStatus(
            project.measurement_status,
            measurementStatus,
          );
          const normalizedProjectStatus =
            projectMeasurementStatus === "complete" && totalSizeBytes === undefined
              ? "unavailable"
              : projectMeasurementStatus;
          return {
            project_id: projectId,
            version_count: nonNegativeNumber(project.version_count),
            current_version_count: nonNegativeNumber(project.current_version_count),
            stale_version_count: nonNegativeNumber(project.stale_version_count),
            total_size_bytes: totalSizeBytes,
            current_size_bytes: optionalNonNegativeNumber(project.current_size_bytes),
            stale_size_bytes: optionalNonNegativeNumber(project.stale_size_bytes),
            reclaimable_size_bytes: optionalNonNegativeNumber(project.reclaimable_size_bytes),
            measurement_status: normalizedProjectStatus,
            measurement_note: optionalString(project.measurement_note),
            measurement_reasons:
              normalizedProjectStatus === "complete"
                ? undefined
                : normalizeImageMeasurementReasons(project.measurement_reasons),
            apps: normalizeAppImageUsageMeasurements(project.apps, normalizedProjectStatus),
          };
        })
        .filter((project): project is ProjectImageUsage => project !== null)
    : [];

  return {
    registry_configured:
      typeof data.registry_configured === "boolean" ? data.registry_configured : undefined,
    reclaim_requires_gc:
      typeof data.reclaim_requires_gc === "boolean" ? data.reclaim_requires_gc : undefined,
    reclaim_note: optionalString(data.reclaim_note),
    image_store_mode: optionalString(data.image_store_mode),
    measurement_status: measurementStatus,
    measurement_note: optionalString(data.measurement_note),
    measurement_reasons:
      measurementStatus === "complete"
        ? undefined
        : normalizeImageMeasurementReasons(data.measurement_reasons),
    observed_at: optionalString(data.observed_at),
    projects,
  };
}

export function projectImageMeasurement(
  response: ProjectImageUsageResponse,
  projectId: string,
): ProjectImageMeasurement {
  const overallStatus = normalizeImageMeasurementStatus(
    response.measurement_status,
    "unavailable",
  );
  const project = response.projects.find((entry) => entry.project_id === projectId);
  if (!project) {
    return overallStatus === "complete"
      ? {
          total_size_bytes: 0,
          measurement_status: "complete",
          measurement_note: response.measurement_note,
        }
      : {
          measurement_status: "unavailable",
          measurement_note: response.measurement_note ?? IMAGE_USAGE_UNAVAILABLE_NOTE,
          measurement_reasons: response.measurement_reasons,
        };
  }

  const normalizedStatus = normalizeImageMeasurementStatus(
    project.measurement_status,
    overallStatus,
  );
  const status =
    normalizedStatus === "complete" && project.total_size_bytes === undefined
      ? "unavailable"
      : normalizedStatus;
  return {
    total_size_bytes: status === "unavailable" ? undefined : project.total_size_bytes ?? 0,
    measurement_status: status,
    measurement_note:
      project.measurement_note ?? response.measurement_note ?? undefined,
    measurement_reasons:
      status === "complete" ? undefined : project.measurement_reasons,
  };
}

export function projectAppImageMeasurements(
  response: ProjectImageUsageResponse,
  projectId: string,
): ReadonlyMap<string, ProjectImageMeasurement> {
  const project = response.projects.find((entry) => entry.project_id === projectId);
  return new Map(project?.apps?.map(({ app_id, ...measurement }) => [app_id, {
    ...measurement,
    measurement_note: project.measurement_note ?? response.measurement_note,
  }]));
}

/** Per-project container-image disk usage. */
export async function listProjectImageUsage(
  adminKey: string,
): Promise<ProjectImageUsageResponse> {
  const data = await fugueGet<unknown>(
    adminKey,
    "/v1/projects/image-usage",
  );
  return normalizeProjectImageUsageResponse(data);
}

/**
 * Roll up per-app resource usage into per-project totals, keyed by project_id.
 * Image usage is merged in from the image-usage endpoint.
 */
export function rollupProjectResources(
  apps: ConsoleApp[],
  imageUsage: ProjectImageUsageResponse,
): Map<string, ProjectResourceRollup> {
  const rollup = new Map<string, ProjectResourceRollup>();

  const ensure = (projectId: string): ProjectResourceRollup => {
    let entry = rollup.get(projectId);
    if (!entry) {
      entry = {
        cpu_millicores: 0,
        memory_bytes: 0,
        ephemeral_storage_bytes: 0,
        image_measurement_status: "unavailable",
      };
      rollup.set(projectId, entry);
    }
    return entry;
  };

  const addUsage = (
    entry: ProjectResourceRollup,
    usage: ConsoleResourceUsage | null | undefined,
  ) => {
    if (!usage) return;
    entry.cpu_millicores += usage.cpu_millicores ?? 0;
    entry.memory_bytes += usage.memory_bytes ?? 0;
    entry.ephemeral_storage_bytes += usage.ephemeral_storage_bytes ?? 0;
    if (usage.persistent_storage_used_bytes != null) {
      entry.persistent_storage_used_bytes =
        (entry.persistent_storage_used_bytes ?? 0) + usage.persistent_storage_used_bytes;
    }
    if (usage.persistent_storage_capacity_bytes != null) {
      entry.persistent_storage_capacity_bytes =
        (entry.persistent_storage_capacity_bytes ?? 0) +
        usage.persistent_storage_capacity_bytes;
    }
  };

  const seenBackingServices = new Set<string>();
  for (const app of apps) {
    const projectId = app.project_id;
    if (!projectId) continue;
    const entry = ensure(projectId);
    addUsage(entry, app.current_resource_usage);
    for (const service of app.backing_services ?? []) {
      const serviceId = service.id?.trim();
      if (!serviceId) continue;
      const serviceKey = `${projectId}\u0000${serviceId}`;
      if (seenBackingServices.has(serviceKey)) continue;
      seenBackingServices.add(serviceKey);
      addUsage(entry, service.current_resource_usage);
    }
  }

  const normalizedImageUsage = normalizeProjectImageUsageResponse(imageUsage);
  const applyImageMeasurement = (projectId: string) => {
    const entry = ensure(projectId);
    const measurement = projectImageMeasurement(normalizedImageUsage, projectId);
    entry.image_measurement_status = measurement.measurement_status;
    entry.image_measurement_note = measurement.measurement_note;
    entry.image_measurement_reasons = measurement.measurement_reasons;
    entry.image_observed_at = normalizedImageUsage.observed_at;
    if (measurement.measurement_status === "unavailable") {
      entry.image_total_bytes = undefined;
    } else {
      entry.image_total_bytes = measurement.total_size_bytes ?? 0;
    }
  };

  for (const project of normalizedImageUsage.projects) {
    applyImageMeasurement(project.project_id);
  }
  for (const projectId of rollup.keys()) {
    applyImageMeasurement(projectId);
  }

  return rollup;
}

export async function getConsoleGalleryData(adminKey: string) {
  const snapshot = await fugueGet<{
    projects: ConsoleProjectSummary[];
    image_usage: ProjectImageUsageResponse;
  }>(
    adminKey,
    "/v1/console/projects/snapshot",
  );
  if (!Array.isArray(snapshot.projects) || !Array.isArray(snapshot.image_usage?.projects)) {
    throw new Error("Fugue returned an incomplete project snapshot");
  }
  const imageUsage = normalizeProjectImageUsageResponse(snapshot.image_usage);
  const resources = new Map<string, ProjectResourceRollup>();
  for (const project of snapshot.projects) {
    const usage = project.resource_usage_snapshot;
    if (!usage) throw new Error("Fugue omitted project resource usage");
    const image = projectImageMeasurement(imageUsage, project.id);
    resources.set(project.id, {
      cpu_millicores: usage.cpu_millicores ?? 0,
      memory_bytes: usage.memory_bytes ?? 0,
      ephemeral_storage_bytes: usage.ephemeral_storage_bytes ?? 0,
      persistent_storage_used_bytes: usage.persistent_storage_used_bytes,
      persistent_storage_capacity_bytes: usage.persistent_storage_capacity_bytes,
      image_total_bytes: image.total_size_bytes,
      image_measurement_status: image.measurement_status,
      image_measurement_note: image.measurement_note,
      image_measurement_reasons: image.measurement_reasons,
      image_observed_at: imageUsage.observed_at,
    });
  }
  return { projects: snapshot.projects, resources };
}

/**
 * List every cluster node with CPU/memory/disk stats. Requires platform-admin
 * scope, so this authenticates with the bootstrap key rather than a workspace
 * key. Only ever called from server components behind an is-admin gate.
 */
export async function listClusterNodes(): Promise<ClusterNode[]> {
  const data = await fugueGet<{ cluster_nodes?: ClusterNode[] }>(
    readBootstrapKey(),
    "/v1/cluster/nodes?sync_locations=false",
    { signal: AbortSignal.timeout(12_000) },
  );
  if (!Array.isArray(data?.cluster_nodes)) throw new Error("Fugue returned an incomplete node inventory");
  return data.cluster_nodes;
}

export async function getClusterNetwork(query: URLSearchParams, signal: AbortSignal) {
  const report = await fugueGet<FugueAPIComponents["schemas"]["ClusterNetworkQuality"]>(
    readBootstrapKey(),
    `/v1/admin/cluster/network?${query}`,
    { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) },
  );
  const node = query.get("node");
  if (!report?.summary || !Array.isArray(report.nodes) || !Array.isArray(report.unavailable) ||
      !Number.isFinite(Date.parse(report.generated_at)) ||
      (node && (report.nodes.length !== 1 || report.nodes[0]?.name !== node))) {
    throw new Error("Invalid network report");
  }
  return report;
}

export async function getClusterNodeResourceReport(node: string) {
  const query = new URLSearchParams({ node, window_hours: "1" });
  const report = await fugueGet<FugueAPIComponents["schemas"]["ClusterResourceReport"]>(
    readBootstrapKey(),
    `/v1/cluster/resources?${query}`,
    { signal: AbortSignal.timeout(12_000) },
  );
  if (report?.node !== node || !Array.isArray(report.services)) {
    throw new Error("Fugue returned an incomplete node resource report");
  }
  return report;
}

export async function listEdgeInventory(): Promise<FugueAPIComponents["schemas"]["EdgeNode"][]> {
  const data = await fugueGet<FugueAPIComponents["schemas"]["EdgeNodeListResponse"]>(
    readBootstrapKey(),
    "/v1/edge/nodes?include_stale=true",
  );
  return Array.isArray(data.nodes) ? data.nodes : [];
}

/* ------------------------------------------------------------------ *
 * App detail — full spec/status for a single app (workbench view).    *
 * ------------------------------------------------------------------ */

export type AppSpec = {
  image?: string;
  ports?: number[];
  ssh?: unknown;
  image_mirror_limit?: number;
  network_mode?: string;
  runtime_id?: string;
  replicas?: number;
  command?: string;
  failover?: unknown;
  node_loss?: FugueAPIComponents["schemas"]["AppNodeLossPolicy"];
  persistent_storage?: FugueAPIComponents["schemas"]["AppPersistentStorageSpec"];
  resources?: FugueAPIComponents["schemas"]["ResourceSpec"];
};

export type AppRouteInfo = {
  base_domain?: string;
  domain_name?: string;
  entrypoint_name?: string;
  hostname?: string;
  path_prefix?: string;
  public_url?: string;
  service_port?: number;
};

export type AppSource = {
  type?: string;
  repo_url?: string;
  repo_branch?: string;
  commit_sha?: string;
  image_ref?: string;
  resolved_image_ref?: string;
  upload_filename?: string;
  build_strategy?: string;
  dockerfile_path?: string;
  detected_provider?: string;
  detected_stack?: string;
  compose_service?: string;
};

export type AppDetailStatus = ConsoleAppStatus;

/** A backing service (database) attached to an app/project. */
export type BackingService = {
  id?: string;
  tenant_id?: string;
  name?: string;
  type?: string;
  provisioner?: string;
  status?: string;
  owner_app_id?: string;
  owner_app_name?: string;
  spec?: { postgres?: { image?: string } };
  current_resource_usage?: ConsoleResourceUsage | null;
  database_runtime_id?: string;
  location_label?: string;
  failover_configured?: boolean;
  failover_target_runtime_id?: string;
  transfer_target_runtime_id?: string;
  continuity?: { label?: string; tone?: string; live?: boolean };
};

export type ConsoleAppDetail = {
  storage_summary?: FugueAPIComponents["schemas"]["AppStorageSummary"];
  release_explanation?: FugueAPIComponents["schemas"]["AppReleaseExplanation"];
  id: string;
  tenant_id?: string;
  project_id?: string;
  name: string;
  description?: string;
  created_at?: string;
  updated_at?: string;
  current_resource_usage?: ConsoleResourceUsage | null;
  internal_service?: {
    host?: string;
    name?: string;
    namespace?: string;
    port?: number;
  };
  route?: AppRouteInfo | null;
  build_source?: AppSource | null;
  origin_source?: AppSource | null;
  spec?: AppSpec;
  status?: AppDetailStatus;
  observed_status?: ConsoleObservedStatus | null;
  stored_status?: AppDetailStatus | null;
  backing_services?: BackingService[];
  tech_stack?: AppTechnology[];
};

export type AppEnv = {
  env: Record<string, string>;
  already_current?: boolean;
};

export type RuntimeLogs = {
  component?: string;
  container?: string;
  logs: string;
  namespace?: string;
  pods?: string[];
  selector?: string;
  warnings?: string[];
};

export type BuildLogs = {
  available?: boolean;
  build_strategy?: string;
  completed_at?: string;
  error_message?: string;
  job_name?: string;
  last_updated_at?: string;
  logs: string;
  operation_id?: string;
  operation_status?: string;
  result_message?: string;
  source?: string;
  started_at?: string;
};

export type FilesystemEntry = {
  name: string;
  path: string;
  // The backend emits "dir" (not "directory"), "file", or "symlink".
  kind: "file" | "dir" | "symlink" | null;
  size?: number;
  mode?: string;
  modified_at?: string;
  has_children?: boolean;
};

export type FilesystemTree = {
  component?: string;
  depth?: number;
  entries: FilesystemEntry[];
  path?: string;
  pod?: string;
  workspace_root?: string;
};

export type FilesystemFile = {
  component?: string;
  content: string;
  encoding?: string;
  mode?: string;
  modified_at?: string;
  path: string;
  pod?: string;
  size?: number;
  truncated?: boolean;
  workspace_root?: string;
};

export type ImageVersion = {
  current?: boolean;
  delete_supported?: boolean;
  digest?: string;
  image_ref: string;
  last_deployed_at?: string;
  reclaimable_size_bytes?: number;
  redeploy_supported?: boolean;
  redeploy_blocked_reason?: FugueAPIComponents["schemas"]["AppImageVersion"]["redeploy_blocked_reason"];
  fresh_replica_observed?: FugueAPIComponents["schemas"]["AppImageVersion"]["fresh_replica_observed"];
  runtime_image_ref?: string;
  size_bytes?: number;
  size_measurement_status?: ImageMeasurementStatus;
  size_measurement_reasons?: ImageMeasurementReason[];
  status?: string;
  source?: AppSource | null;
};

export type ImageSummary = {
  version_count?: number;
  current_version_count?: number;
  stale_version_count?: number;
  total_size_bytes?: number;
  current_size_bytes?: number;
  stale_size_bytes?: number;
  reclaimable_size_bytes?: number;
};

export type ImageInventory = {
  app_id?: string;
  desired_spec_hash?: FugueAPIComponents["schemas"]["AppImageInventoryResponse"]["desired_spec_hash"];
  registry_configured?: boolean;
  reclaim_requires_gc?: boolean;
  reclaim_note?: string;
  measurement_status?: ImageMeasurementStatus;
  measurement_note?: string;
  measurement_reasons?: ImageMeasurementReason[];
  observed_at?: string;
  summary?: ImageSummary;
  versions: ImageVersion[];
};

export type AppDomain = {
  hostname: string;
  status?: string;
  dns_mode?: string;
  dns_record_id?: string;
  dns_zone_id?: string;
  dns_status?: string;
  route_target?: string;
  tls_status?: string;
  verification_txt_name?: string;
  verification_txt_value?: string;
  verified_at?: string;
  last_message?: string;
  created_at?: string;
  updated_at?: string;
};

export type ObservabilitySource = {
  available?: boolean;
  status?: string;
  mode?: string;
  retention?: string;
  reason?: string;
};

export type ObservabilityMetric = {
  name: string;
  value: number;
  unit?: string;
  labels?: Record<string, string>;
};

export type ObservabilityMetricsSummary = {
  source?: ObservabilitySource;
  window?: { since?: string; until?: string };
  metrics: ObservabilityMetric[];
};

export type ObservabilityRequest = {
  timestamp?: string;
  trace_id?: string;
  request_id?: string;
  route?: string;
  method?: string;
  status_code?: number;
  duration_ms?: number;
  ttft_ms?: number;
  summary?: string;
};

export type ObservabilityRequests = {
  source?: ObservabilitySource;
  window?: { since?: string; until?: string };
  requests: ObservabilityRequest[];
};

export type RouteAvailability = {
  available?: boolean;
  base_domain?: string;
  current?: boolean;
  hostname?: string;
  label?: string;
  path_prefix?: string;
  public_url?: string;
  reason?: string;
  valid?: boolean;
};

const appPath = (id: string, suffix = "") =>
  `/v1/apps/${encodeURIComponent(id)}${suffix}`;

export function readStorageCapacity(key: string, id: string, query: URLSearchParams) {
  const path = appPath(id, "/storage/capacity");
  return fugueGet<FugueAPIComponents["schemas"]["AppStorageCapacity"]>(
    key, query.size ? `${path}?${query}` : path,
  );
}

export async function storageOperationStatus(key: string, appId: string, operationId: string) {
  const { operation } = await fugueGet<FugueAPIComponents["schemas"]["OperationResponse"]>(
    key, `/v1/operations/${encodeURIComponent(operationId)}`,
  );
  if (operation?.id !== operationId || operation.type !== "app_storage_capacity" || operation.app_id !== appId) {
    throw new Error("Storage operation receipt does not match this application.");
  }
  return { status: operation.status };
}

export async function applyStorageCapacity(
  key: string, id: string,
  input: FugueAPIComponents["schemas"]["StorageCapacityRequest"],
  ifMatch: string, idempotencyKey: string,
) {
  const { operation } = await fugueSend<FugueAPIComponents["schemas"]["OperationResponse"]>(
    key, "POST", appPath(id, "/storage/capacity"), input,
    { ifMatch, idempotencyKey, redirect: "error" },
  );
  if (!operation?.id || operation.type !== "app_storage_capacity" || operation.app_id !== id) {
    throw new Error("Storage operation receipt does not match this application.");
  }
  return { id: operation.id };
}

/** Fetch a single app's full detail (spec, status, route, backing services). */
export async function getConsoleApp(
  adminKey: string,
  appId: string,
): Promise<ConsoleAppDetail> {
  const data = await fugueGet<{ app: ConsoleAppDetail }>(
    adminKey,
    appPath(appId),
  );
  return data.app;
}

/** Verify recovery with the workspace key. Return only the verdict to the workbench. */
export async function getDatabaseResizeRecovery(
  adminKey: string,
  appId: string,
  failedOperationId: string,
): Promise<boolean> {
  const options = { signal: AbortSignal.timeout(3000) };
  const params = new URLSearchParams({ app_id: appId, type: DATABASE_RESIZE_OPERATION, limit: "25" });
  params.append("status", "completed");
  params.append("status", "failed");

  const { operations } = await fugueGet<FugueAPIComponents["schemas"]["OperationListResponse"]>(
    adminKey, `/v1/operations?${params}`, options,
  );
  if (!operations.some((operation) => operation.status === "completed")) return false;

  // An older failure can fall outside the bounded list while the app still retains it.
  const failure = operations.find((operation) => operation.id === failedOperationId) ?? (
    await fugueGet<FugueAPIComponents["schemas"]["OperationResponse"]>(
      adminKey, `/v1/operations/${encodeURIComponent(failedOperationId)}`, options,
    )
  ).operation;
  return hasSuccessfulDatabaseResize(appId, failure, operations);
}

export async function getAppEnv(
  adminKey: string,
  appId: string,
): Promise<AppEnv> {
  const data = await fugueGet<AppEnv>(adminKey, appPath(appId, "/env"));
  return { env: data.env ?? {}, already_current: data.already_current };
}

export async function getAppRuntimeLogs(
  adminKey: string,
  appId: string,
  opts: { component?: string; tailLines?: number } = {},
): Promise<RuntimeLogs> {
  const params = new URLSearchParams();
  params.set("tail_lines", String(opts.tailLines ?? 200));
  if (opts.component) params.set("component", opts.component);
  return fugueGet<RuntimeLogs>(
    adminKey,
    appPath(appId, `/runtime-logs?${params.toString()}`),
  );
}

export async function getAppBuildLogs(
  adminKey: string,
  appId: string,
  opts: { operationId?: string; tailLines?: number } = {},
): Promise<BuildLogs> {
  const params = new URLSearchParams();
  params.set("tail_lines", String(opts.tailLines ?? 200));
  if (opts.operationId) params.set("operation_id", opts.operationId);
  return fugueGet<BuildLogs>(
    adminKey,
    appPath(appId, `/build-logs?${params.toString()}`),
  );
}

export async function getAppFilesystemTree(
  adminKey: string,
  appId: string,
  opts: { depth?: number; path?: string; pod?: string } & FugueReadOptions = {},
): Promise<FilesystemTree> {
  const params = new URLSearchParams();
  // The backend currently supports only depth=1; each directory level is
  // fetched on demand by passing its `path`.
  params.set("depth", String(opts.depth ?? 1));
  if (opts.path) params.set("path", opts.path);
  if (opts.pod) params.set("pod", opts.pod);
  const data = await fugueGet<FilesystemTree>(
    adminKey,
    appPath(appId, `/filesystem/tree?${params.toString()}`),
    opts,
  );
  return { ...data, entries: Array.isArray(data.entries) ? data.entries : [] };
}

export async function getAppFilesystemFile(
  adminKey: string,
  appId: string,
  path: string,
  opts: { pod?: string } & FugueReadOptions = {},
): Promise<FilesystemFile> {
  const params = new URLSearchParams();
  params.set("path", path);
  params.set("max_bytes", "262144");
  if (opts.pod) params.set("pod", opts.pod);
  return fugueGet<FilesystemFile>(
    adminKey,
    appPath(appId, `/filesystem/file?${params.toString()}`),
    opts,
  );
}

export async function getAppImages(
  adminKey: string,
  appId: string,
): Promise<ImageInventory> {
  const data = await fugueGet<unknown>(adminKey, appPath(appId, "/images"));
  return normalizeAppImageInventoryResponse(data);
}

export function normalizeAppImageInventoryResponse(data: unknown): ImageInventory {
  const raw = isRecord(data) ? data : {};
  const rawVersions = Array.isArray(raw.versions) ? raw.versions.filter(isRecord) : [];
  const fallbackStatus: ImageMeasurementStatus =
    raw.registry_configured === false ? "unavailable" : "complete";
  const versions = rawVersions.map((version): ImageVersion => {
    const sizeBytes = optionalNonNegativeNumber(version.size_bytes);
    const normalizedStatus = normalizeImageMeasurementStatus(
      version.size_measurement_status,
      fallbackStatus,
    );
    const status =
      normalizedStatus === "complete" && sizeBytes === undefined
        ? "unavailable"
        : normalizedStatus;
    return {
      ...version,
      image_ref: optionalString(version.image_ref) ?? "",
      size_bytes: sizeBytes,
      size_measurement_status: status,
      size_measurement_reasons:
        status === "complete"
          ? undefined
          : normalizeImageMeasurementReasons(version.size_measurement_reasons),
    } as ImageVersion;
  });
  const summarizedStatus =
    versions.reduce<ImageMeasurementStatus | undefined>(
      (status, version) =>
        combineImageMeasurementStatus(status, version.size_measurement_status),
      undefined,
    ) ?? fallbackStatus;
  let measurementStatus = normalizeImageMeasurementStatus(
    raw.measurement_status,
    summarizedStatus,
  );
  if (versions.length === 0 && raw.registry_configured === false) {
    measurementStatus = "unavailable";
  }
  const measurementReasons =
    measurementStatus === "complete"
      ? undefined
      : normalizeImageMeasurementReasons(raw.measurement_reasons);
  return {
    app_id: optionalString(raw.app_id),
    registry_configured:
      typeof raw.registry_configured === "boolean" ? raw.registry_configured : undefined,
    reclaim_requires_gc:
      typeof raw.reclaim_requires_gc === "boolean" ? raw.reclaim_requires_gc : undefined,
    reclaim_note: optionalString(raw.reclaim_note),
    measurement_status: measurementStatus,
    measurement_note: optionalString(raw.measurement_note),
    measurement_reasons: measurementReasons,
    observed_at: optionalString(raw.observed_at),
    summary: isRecord(raw.summary) ? (raw.summary as ImageSummary) : undefined,
    versions,
  };
}

export async function getAppDomains(
  adminKey: string,
  appId: string,
): Promise<AppDomain[]> {
  const data = await fugueGet<{ domains?: AppDomain[] }>(
    adminKey,
    appPath(appId, "/domains"),
  );
  return Array.isArray(data.domains) ? data.domains : [];
}

export type SiteVerifications = FugueAPIComponents["schemas"]["AppSiteVerifications"];
export type AddSiteVerification = FugueAPIComponents["schemas"]["AddAppSiteVerificationRequest"];

const verificationPath = (id: string) => appPath(id, "/route/site-verifications");

export type SiteVerificationRead = SiteVerifications | { available: false };

export async function getSiteVerifications(key: string, id: string): Promise<SiteVerificationRead> {
  try {
    return await fugueGet<SiteVerifications>(key, verificationPath(id));
  } catch (error) {
    if (isFugueNotFound(error)) return { available: false };
    throw error;
  }
}

export function addSiteVerification(key: string, id: string, input: AddSiteVerification) {
  return fugueSend<SiteVerifications>(key, "POST", verificationPath(id), input);
}

export function removeSiteVerification(key: string, id: string, record: string) {
  return fugueSend<SiteVerifications>(key, "DELETE", verificationPath(id) + "/" + encodeURIComponent(record));
}

export type AppMailResponse = FugueAPIComponents["schemas"]["AppMailResponse"];
export type AppMailState = FugueAPIComponents["schemas"]["AppMailBinding"]["state"];
export type AppMailDNSObservation = FugueAPIComponents["schemas"]["AppMailDNSObservation"];

export function getAppMailDNS(key: string, id: string) {
  return fugueGet<AppMailDNSObservation>(key, appPath(id, "/mail/dns"));
}

export async function getAppMail(key: string, id: string): Promise<AppMailResponse | null> {
  try { return await fugueGet<AppMailResponse>(key, appPath(id, "/mail")); }
  catch (error) { if (error instanceof FugueApiError && error.status === 404) return null; throw error; }
}
export function putAppMail(key: string, id: string, input: { state: AppMailState; expected_generation: number; local_part: string }) {
  return fugueSend<AppMailResponse>(key, "PUT", appPath(id, "/mail"), input);
}
export function createAppMailCredential(key: string, id: string, input: { generation: number; mailbox_id: string }) {
  return fugueSend<{ id: string; key: string; mailboxId: string }>(key, "POST", appPath(id, "/mail/credentials"), input);
}
export function revokeAppMailCredential(key: string, id: string, input: { id: string }) {
  return fugueSend<{ ok: boolean }>(key, "DELETE", appPath(id, "/mail/credentials"), input);
}

export function setAppMailboxLogin(key: string, id: string, input: { generation: number; mailbox_id: string; enabled: boolean }) {
  return fugueSend<{ mailboxId: string; email: string; enabled: boolean; password?: string }>(key, "POST", appPath(id, "/mail/login"), input);
}

export async function getAppObservabilityMetrics(
  adminKey: string,
  appId: string,
  since: string,
): Promise<ObservabilityMetricsSummary> {
  const params = new URLSearchParams({ since });
  const data = await fugueGet<ObservabilityMetricsSummary>(
    adminKey,
    appPath(appId, `/observability/metrics/summary?${params.toString()}`),
  );
  return { ...data, metrics: Array.isArray(data.metrics) ? data.metrics : [] };
}

export async function getAppObservabilityRequests(
  adminKey: string,
  appId: string,
  since: string,
): Promise<ObservabilityRequests> {
  const params = new URLSearchParams({ since, limit: "20" });
  const data = await fugueGet<ObservabilityRequests>(
    adminKey,
    appPath(appId, `/observability/requests?${params.toString()}`),
  );
  return { ...data, requests: Array.isArray(data.requests) ? data.requests : [] };
}

/* ------------------------------------------------------------------ *
 * Mutations — all tenant-scoped via the workspace admin key.          *
 * Called only from protected /api/console routes, never the client.   *
 * ------------------------------------------------------------------ */

export type OperationResult = { operation?: unknown };

/** Restart an app (rolling restart, keeps replica count). */
export async function restartApp(adminKey: string, appId: string) {
  return fugueSend<OperationResult>(adminKey, "POST", appPath(appId, "/restart"));
}

/** Start / unpause an app by scaling it back to N replicas (default 1). */
export async function scaleApp(adminKey: string, appId: string, replicas = 1) {
  return fugueSend<OperationResult>(adminKey, "POST", appPath(appId, "/scale"), {
    replicas,
  });
}

/** Pause / disable an app (scale to zero). */
export async function disableApp(adminKey: string, appId: string) {
  return fugueSend<OperationResult>(adminKey, "POST", appPath(appId, "/disable"));
}

/** Delete an app. force=true tears it down even if operations are pending. */
export async function deleteApp(adminKey: string, appId: string, force = false) {
  const suffix = force ? "?force=true" : "";
  return fugueSend<OperationResult>(adminKey, "DELETE", appPath(appId) + suffix);
}

/** Patch environment variables: set new/changed keys and delete removed ones. */
export async function patchAppEnv(
  adminKey: string,
  appId: string,
  changes: { set?: Record<string, string>; delete?: string[] },
) {
  return fugueSend<AppEnv>(adminKey, "PATCH", appPath(appId, "/env"), changes);
}

/** Patch app spec settings (image retention, startup command, storage). */
export async function patchApp(
  adminKey: string,
  appId: string,
  patch: {
    image_mirror_limit?: number;
    startup_command?: string;
    persistent_storage?: unknown;
    node_loss?: FugueAPIComponents["schemas"]["AppNodeLossPolicy"];
  },
) {
  return fugueSend<OperationResult>(adminKey, "PATCH", appPath(appId), patch);
}

/** Change the app's primary ingress route. */
export async function patchAppRoute(
  adminKey: string,
  appId: string,
  route: { hostname: string; path_prefix?: string },
) {
  return fugueSend<{ availability?: RouteAvailability }>(
    adminKey,
    "PATCH",
    appPath(appId, "/route"),
    route,
  );
}

export async function checkRouteAvailability(
  adminKey: string,
  appId: string,
  hostname: string,
  pathPrefix?: string,
): Promise<RouteAvailability> {
  const params = new URLSearchParams({ hostname });
  if (pathPrefix) params.set("path_prefix", pathPrefix);
  const data = await fugueGet<{ availability: RouteAvailability }>(
    adminKey,
    appPath(appId, `/route/availability?${params.toString()}`),
  );
  return data.availability ?? {};
}

/** Add a custom domain to the app. */
export async function addAppDomain(
  adminKey: string,
  appId: string,
  body: { hostname: string; dns_mode?: string; overwrite?: boolean },
) {
  return fugueSend<{ domain?: AppDomain; availability?: unknown }>(
    adminKey,
    "POST",
    appPath(appId, "/domains"),
    body,
  );
}

export async function verifyAppDomain(
  adminKey: string,
  appId: string,
  hostname: string,
) {
  return fugueSend<{ domain?: AppDomain; verified?: boolean }>(
    adminKey,
    "POST",
    appPath(appId, "/domains/verify"),
    { hostname },
  );
}

export async function deleteAppDomain(
  adminKey: string,
  appId: string,
  hostname: string,
) {
  const params = new URLSearchParams({ hostname });
  return fugueSend<{ domain?: AppDomain }>(
    adminKey,
    "DELETE",
    appPath(appId, `/domains?${params.toString()}`),
  );
}

/** Redeploy a saved image version. */
export async function redeployImage(
  adminKey: string,
  appId: string,
  plan: Required<FugueAPIComponents["schemas"]["AppImageRedeployRequest"]>,
  specHash: string,
) {
  return fugueSend<OperationResult>(adminKey, "POST", appPath(appId, "/images/redeploy"), plan, { ifMatch: `"${specHash}"` });
}

/** Delete a saved image version from the registry. */
export async function deleteImage(
  adminKey: string,
  appId: string,
  imageRef: string,
) {
  return fugueSend<{ deleted?: boolean; reclaimed_size_bytes?: number }>(
    adminKey,
    "POST",
    appPath(appId, "/images/delete"),
    { image_ref: imageRef },
  );
}

/** Trigger a rebuild of the app from source. */
export async function rebuildApp(
  adminKey: string,
  appId: string,
  opts: { branch?: string } = {},
) {
  return fugueSend<OperationResult>(adminKey, "POST", appPath(appId, "/rebuild"), opts);
}

/**
 * Write a file into the live app filesystem. The backend reads `pod` from the
 * query string (not the JSON body), so it is passed separately from `body`.
 */
export async function putAppFilesystemFile(
  adminKey: string,
  appId: string,
  body: { path: string; content: string; encoding?: string; mkdir_parents?: boolean },
  opts: { pod?: string } & FugueReadOptions = {},
) {
  const query = opts.pod ? `?pod=${encodeURIComponent(opts.pod)}` : "";
  return fugueSend<{ path?: string; size?: number }>(
    adminKey,
    "PUT",
    appPath(appId, `/filesystem/file${query}`),
    body,
    { ...opts, redirect: "error" },
  );
}

/* ------------------------------------------------------------------ *
 * Project-level read/write.                                           *
 * ------------------------------------------------------------------ */

export async function createProject(
  adminKey: string,
  input: { name: string; description?: string },
) {
  // tenant_id is omitted: the backend resolves it from the tenant-scoped
  // admin key, so the project lands in the caller's own workspace.
  return fugueSend<{ project?: ConsoleProject }>(
    adminKey,
    "POST",
    "/v1/projects",
    { name: input.name, description: input.description ?? "" },
  );
}

/** The api key metadata the backend returns from POST /v1/api-keys. */
export type CreatedApiKey = {
  id: string;
  tenant_id: string;
  label: string;
  prefix: string | null;
  status: string;
  scopes: string[];
  created_at: string;
};

/**
 * Mint a new API key in the caller's workspace. tenant_id is omitted so the
 * backend resolves it from the tenant-scoped admin key; the requested scopes
 * must be a subset of the admin key's own scopes (the backend rejects any it
 * does not hold). The secret is returned exactly once and never persisted by
 * the backend, so callers must surface it immediately.
 */
export async function createApiKey(
  adminKey: string,
  input: { label: string; scopes: string[] },
) {
  return fugueSend<{ api_key?: CreatedApiKey; secret?: string }>(
    adminKey,
    "POST",
    "/v1/api-keys",
    { label: input.label, scopes: input.scopes },
  );
}

/**
 * Update an existing API key's label and/or scopes (PATCH /v1/api-keys/{id}).
 * Both fields are optional — send only what changed. As with minting, requested
 * scopes must be a subset of the admin key's own scopes; the backend replaces
 * the full scope set when `scopes` is provided (it is not additive). Returns the
 * updated key metadata so callers can re-mirror label/scopes/status locally.
 */
export async function updateApiKey(
  adminKey: string,
  id: string,
  input: { label?: string; scopes?: string[] },
) {
  const body: Record<string, unknown> = {};
  if (input.label !== undefined) body.label = input.label;
  if (input.scopes !== undefined) body.scopes = input.scopes;
  return fugueSend<{ api_key?: CreatedApiKey }>(
    adminKey,
    "PATCH",
    `/v1/api-keys/${encodeURIComponent(id)}`,
    body,
  );
}

/** Disable (revoke) an API key without deleting it (POST .../disable). Reversible via enableApiKey. */
export async function disableApiKey(adminKey: string, id: string) {
  return fugueSend<{ api_key?: CreatedApiKey }>(
    adminKey,
    "POST",
    `/v1/api-keys/${encodeURIComponent(id)}/disable`,
  );
}

/** Re-enable a previously disabled API key (POST .../enable). */
export async function enableApiKey(adminKey: string, id: string) {
  return fugueSend<{ api_key?: CreatedApiKey }>(
    adminKey,
    "POST",
    `/v1/api-keys/${encodeURIComponent(id)}/enable`,
  );
}

/** Permanently delete an API key (DELETE /v1/api-keys/{id}). Returns { deleted, api_key }. */
export async function deleteApiKey(adminKey: string, id: string) {
  return fugueSend<{ deleted?: boolean; api_key?: CreatedApiKey }>(
    adminKey,
    "DELETE",
    `/v1/api-keys/${encodeURIComponent(id)}`,
  );
}

/* ---- node keys & runtime nodes (servers page) ---- */

/** A node-enrollment key as returned by /v1/node-keys (hash omitted client-side). */
export type FugueNodeKey = {
  id: string;
  tenant_id: string | null;
  label: string;
  prefix: string | null;
  scope: string | null;
  status: string | null;
  created_at: string | null;
  updated_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
};

/** A runtime node (an enrolled VPS) as returned by /v1/runtimes. */
export type FugueRuntimeNode = {
  id: string;
  tenant_id?: string | null;
  name: string;
  machine_name?: string | null;
  type: string;
  status: string;
  endpoint?: string | null;
  node_key_id?: string | null;
  cluster_node_name?: string | null;
  last_seen_at?: string | null;
  last_heartbeat_at?: string | null;
  created_at: string | null;
  updated_at: string | null;
};

/** List all node-enrollment keys visible to the tenant (GET /v1/node-keys). */
export async function listNodeKeys(adminKey: string) {
  return fugueGet<{ node_keys?: FugueNodeKey[] }>(adminKey, "/v1/node-keys");
}

/**
 * Mint a tenant-runtime node-enrollment key (POST /v1/node-keys). tenant_id is
 * required for the tenant-runtime scope; the secret is returned exactly once and
 * must be surfaced to the user immediately (it feeds the join command). Requires
 * the runtime.attach scope, which workspace admin keys hold.
 */
export async function createNodeKey(
  adminKey: string,
  input: { label: string; tenantId: string },
) {
  return fugueSend<{ node_key?: FugueNodeKey; secret?: string }>(
    adminKey,
    "POST",
    "/v1/node-keys",
    { label: input.label, tenant_id: input.tenantId, scope: "tenant-runtime" },
  );
}

/** Revoke a node-enrollment key (POST /v1/node-keys/{id}/revoke). */
export async function revokeNodeKey(adminKey: string, id: string) {
  return fugueSend<{ node_key?: FugueNodeKey; cleanup?: FugueAPIComponents["schemas"]["NodeKeyCleanupResult"] }>(
    adminKey,
    "POST",
    `/v1/node-keys/${encodeURIComponent(id)}/revoke`,
  );
}

/**
 * List the tenant's runtime nodes (GET /v1/runtimes). The servers page shows the
 * owned subset (external-owned / managed-owned) — VPS the tenant has enrolled.
 */
export async function listRuntimes(adminKey: string) {
  return fugueGet<{ runtimes?: FugueRuntimeNode[] }>(adminKey, "/v1/runtimes");
}

/**
 * Build the one-liner a user runs on their VPS to enroll it against a freshly
 * minted node key. Mirrors the install script's FUGUE_NODE_KEY contract (see
 * the backend's /install/join-cluster.sh, which requires that env var).
 */
export function buildNodeJoinCommand(secret: string): string {
  // This command runs on a user's VPS, outside the cluster. The internal API
  // override is only for server-to-server requests, never installation URLs.
  const raw = process.env.FUGUE_API_URL?.trim();
  if (!raw) {
    throw new Error("Missing FUGUE_API_URL. Configure the public fugue backend URL.");
  }
  const base = raw.replace(/\/+$/, "");
  return `curl -fsSL ${base}/install/join-cluster.sh | sudo FUGUE_NODE_KEY='${secret}' bash`;
}

/** The principal the backend resolves for a key, from GET /v1/auth/context. */
export type AuthContext = {
  scopes: string[];
  platformAdmin: boolean;
  tenantId: string;
  actorType: string;
  actorId: string;
};

/**
 * Resolve what the given admin key can actually do. The backend echoes the
 * principal's own scopes here — the exact set POST /v1/api-keys checks a mint
 * request against ("cannot mint scopes you do not hold"). We use it so the
 * /keys modal only ever offers scopes the workspace admin key truly holds,
 * which can be a subset of WORKSPACE_ADMIN_SCOPES for workspaces provisioned
 * before the scope list grew.
 */
export async function getAuthContext(adminKey: string): Promise<AuthContext> {
  const data = await fugueGet<{
    principal?: {
      scopes?: unknown;
      platform_admin?: unknown;
      tenant_id?: unknown;
      actor_type?: unknown;
      actor_id?: unknown;
    };
  }>(adminKey, "/v1/auth/context");

  const principal = data.principal ?? {};
  const scopes = Array.isArray(principal.scopes)
    ? principal.scopes.filter(
        (scope): scope is string => typeof scope === "string" && scope.trim().length > 0,
      )
    : [];

  return {
    scopes,
    platformAdmin: principal.platform_admin === true,
    tenantId: typeof principal.tenant_id === "string" ? principal.tenant_id : "",
    actorType: typeof principal.actor_type === "string" ? principal.actor_type : "",
    actorId: typeof principal.actor_id === "string" ? principal.actor_id : "",
  };
}

/**
 * List the caller's own project slugs (tenant-scoped via the admin key). Used
 * to pick a collision-free auto-derived project name before an import. Falls
 * back to an empty set if the listing fails, so naming never hard-blocks a
 * deploy — the backend still enforces uniqueness as the final guard.
 */
export async function listProjectSlugs(adminKey: string): Promise<Set<string>> {
  try {
    const data = await fugueGet<{ projects?: ConsoleProject[] }>(
      adminKey,
      "/v1/projects",
    );
    const slugs = new Set<string>();
    for (const project of data.projects ?? []) {
      const slug = (project.slug || project.name || "").trim().toLowerCase();
      if (slug) slugs.add(slug);
    }
    return slugs;
  } catch {
    return new Set<string>();
  }
}

/* ------------------------------------------------------------------ *
 * Billing: read the tenant's managed-cap + price book, and update the  *
 * cap. Rates and accrual are owned by the backend; the web app only     *
 * sets the cap and displays what the backend returns.                   *
 * ------------------------------------------------------------------ */

type AccountCapacity = FugueAPIComponents["schemas"]["AccountStorageCapacity"];
type AccountOrder = FugueAPIComponents["schemas"]["AccountStorageChange"];
type AccountRequest = FugueAPIComponents["schemas"]["AccountStorageChangeRequest"];

// The server has already matched the signed-in owner to the tenant. Older
// workspace keys may predate storage.read. Never elevate a rejected request.
export async function workspaceCapacity(workspace: WorkspaceAccess): Promise<AccountCapacity | null> {
  const tenant = workspace.tenantId;
  const key = workspace.adminKeyScopes.includes("storage.read") ? workspace.adminKeySecret : readBootstrapKey();
  try {
    const capacity = await fugueGet<AccountCapacity>(key,
      `/v1/storage/capacity?tenant_id=${encodeURIComponent(tenant)}`);
    if (capacity.state === "unconfigured" && !capacity.runtime_id) return null;
    if (!capacity.runtime_id || !/^\d+$/.test(capacity.capacity_bytes)) {
      throw new FugueApiError(502, "Workspace storage could not be verified.");
    }
    return capacity;
  } catch (error) {
    if (error instanceof FugueApiError && error.status === 404) return null;
    throw error;
  }
}

export async function workspaceStorageOrder(tenant: string, id: string) {
  const order = await fugueGet<AccountOrder>(readBootstrapKey(),
    `/v1/storage/capacity/changes/${encodeURIComponent(id)}?tenant_id=${encodeURIComponent(tenant)}`);
  if (order.tenant_id !== tenant || order.id !== id) throw new FugueApiError(502, "Invalid storage receipt.");
  return order;
}

export async function changeWorkspaceStorage(body: AccountRequest, idempotencyKey?: string) {
  const order = await fugueSend<AccountOrder>(readBootstrapKey(), "POST", "/v1/storage/capacity/changes", body, {
    redirect: "error", idempotencyKey,
    ifMatch: body.plan_digest ? `"${body.plan_digest}"` : undefined,
  });
  if (order.tenant_id !== body.tenant_id || order.runtime_id !== body.runtime_id ||
      order.capacity_gibibytes !== body.capacity_gibibytes ||
      (body.preview ? order.state !== "preview" : (!order.id || order.plan_digest !== body.plan_digest))) {
    throw new FugueApiError(502, "Invalid storage receipt.");
  }
  return order;
}

/** Read the caller's tenant billing summary (managed cap, price book, balance). */
export async function getBillingSummary(
  adminKey: string,
  includeCurrentUsage = false,
): Promise<BillingSummary> {
  const data = await fugueGet<{ billing: BillingSummary }>(
    adminKey,
    `/v1/billing?include_current_usage=${includeCurrentUsage}`,
  );
  return data.billing;
}

export async function resumeBillingWorkload(adminKey: string, workloadID: string) {
  return fugueSend<void>(adminKey, "POST", `/v1/billing/paused-workloads/${encodeURIComponent(workloadID)}/resume`);
}



export async function setWorkspaceControlPlaneHold(tenantId: string, held: boolean) {
  const result = await fugueSend<{ tenant_id: string; held: boolean }>(
    readBootstrapKey(), "PUT", `/v1/tenants/${encodeURIComponent(tenantId)}/access-hold`,
    { held }, { signal: AbortSignal.timeout(5000) },
  );
  if (result.tenant_id !== tenantId || result.held !== held) throw new Error("Workspace access hold was not acknowledged.");
}

/**
 * Credit a tenant's prepaid balance via `POST /v1/billing/top-ups`. Used by the
 * Creem webhook after a checkout completes: it authenticates with the
 * platform-admin bootstrap key and names the tenant explicitly, because the
 * webhook has no per-tenant session. `amountCents` is the paid amount in whole
 * cents; the backend converts it to the balance's microcents internally.
 */
export async function topUpTenantBilling(
  tenantId: string,
  payload: { amountCents: number; note?: string; paymentReference: string },
): Promise<BillingSummary> {
  const data = await fugueSend<{ billing: BillingSummary }>(
    readBootstrapKey(),
    "POST",
    "/v1/billing/top-ups",
    {
      tenant_id: tenantId,
      amount_cents: payload.amountCents,
      payment_reference: payload.paymentReference,
      ...(payload.note ? { note: payload.note } : {}),
    },
  );
  return data.billing;
}

/* ------------------------------------------------------------------ *
 * Platform-admin billing (bootstrap key, cross-tenant).                *
 * These name the tenant explicitly and authenticate with the platform  *
 * bootstrap key, so they can read/adjust any tenant. Only ever called   *
 * from admin routes behind an is-admin guard — never a tenant session.  *
 * ------------------------------------------------------------------ */

/**
 * Read any tenant's billing summary as a platform admin. Mirrors
 * getBillingSummary but names the tenant and uses the bootstrap key. With
 * includeCurrentUsage the backend fills in live managed usage (current_usage).
 */
export async function getTenantBillingSummary(
  tenantId: string,
  includeCurrentUsage = false,
): Promise<BillingSummary> {
  const params = new URLSearchParams({ tenant_id: tenantId });
  if (includeCurrentUsage) params.set("include_current_usage", "true");
  const data = await fugueGet<{ billing: BillingSummary }>(
    readBootstrapKey(),
    `/v1/billing?${params.toString()}`,
  );
  return data.billing;
}

/** Fetch complete billing summaries for multiple tenants in one request. */
export async function listTenantBillingSummaries(
  tenantIds: string[],
  includeCurrentUsage = true,
): Promise<{ billings: BillingSummary[]; missingTenantIds: string[] }> {
  const ids = [...new Set(tenantIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return { billings: [], missingTenantIds: [] };
  const params = new URLSearchParams({ tenant_ids: ids.join(",") });
  params.set("include_current_usage", String(includeCurrentUsage));
  const data = await fugueGet<{ billings?: BillingSummary[]; missing_tenant_ids?: string[] }>(
    readBootstrapKey(),
    `/v1/billing/summaries?${params.toString()}`,
  );
  if (!Array.isArray(data.billings) || !Array.isArray(data.missing_tenant_ids)) {
    throw new Error("Fugue returned an incomplete billing snapshot");
  }
  if (data.billings.some((summary) => !Number.isSafeInteger(summary.app_count) || (summary.app_count ?? -1) < 0)) {
    throw new Error("Fugue returned a billing snapshot without complete application counts");
  }
  const expected = new Set(ids);
  const received = new Set<string>();
  for (const id of [...data.billings.map((summary) => summary.tenant_id), ...data.missing_tenant_ids]) {
    if (!expected.has(id) || received.has(id)) {
      throw new Error("Fugue returned an inconsistent billing snapshot");
    }
    received.add(id);
  }
  if (received.size !== expected.size) {
    throw new Error("Fugue returned an incomplete billing snapshot");
  }
  return { billings: data.billings, missingTenantIds: data.missing_tenant_ids };
}

/**
 * Replace a tenant's managed resource cap through the administrator-only API.
 * The caller must authorize the specific tenant and all three dimensions.
 */
export async function updateTenantBillingCap(
  tenantId: string,
  cap: BillingResourceSpec,
  preserveStorage = false,
): Promise<BillingSummary> {
  const managed_cap: BillingResourceSpec = {
    cpu_millicores: cap.cpu_millicores ?? 0,
    memory_mebibytes: cap.memory_mebibytes ?? 0,
  };
  if (cap.storage_gibibytes !== undefined) {
    managed_cap.storage_gibibytes = cap.storage_gibibytes;
  }
  const data = await fugueSend<{ billing: BillingSummary }>(
    readBootstrapKey(),
    "PATCH",
    "/v1/billing",
    { tenant_id: tenantId, managed_cap, ...(preserveStorage ? { preserve_storage: true } : {}) },
  );
  return data.billing;
}

/**
 * Set (overwrite, not add) a tenant's prepaid balance via
 * `PATCH /v1/billing/balance`. Platform-admin only on the backend. `balanceCents`
 * is the target balance in whole cents; the backend converts to microcents.
 */
export async function setTenantBillingBalance(
  tenantId: string,
  balanceCents: number,
  note?: string,
): Promise<BillingSummary> {
  const data = await fugueSend<{ billing: BillingSummary }>(
    readBootstrapKey(),
    "PATCH",
    "/v1/billing/balance",
    {
      tenant_id: tenantId,
      balance_cents: balanceCents,
      ...(note ? { note } : {}),
    },
  );
  return data.billing;
}

/* ------------------------------------------------------------------ *
 * Project + app creation via source import (new-project wizard).       *
 * Each import endpoint accepts an inline `project` object so a single   *
 * call both creates the project and deploys its first app. tenant_id    *
 * is resolved server-side from the tenant-scoped admin key.             *
 * ------------------------------------------------------------------ */

/** Shared optional fields across the three import sources. */
export type ImportCommonInput = {
  persistentStorage?: FugueAPIComponents["schemas"]["AppPersistentStorageSpec"];
  projectName: string;
  projectDescription?: string;
  appName?: string;
  runtimeId?: string;
  servicePort?: number;
  env?: Record<string, string>;
  networkMode?: string;
  startupCommand?: string;
  serviceEnv?: Record<string, Record<string, string>>;
  dryRun?: boolean;
};

export type ImportGitHubInput = ImportCommonInput & {
  repoUrl: string;
  branch?: string;
  repoVisibility?: "public" | "private";
  repoAuthToken?: string;
  buildStrategy?: string;
  dockerfilePath?: string;
  buildContextDir?: string;
  sourceDir?: string;
};

export type ImportImageInput = ImportCommonInput & {
  imageRef: string;
};

export type ImportResult = {
  app?: { id?: string | null; project_id?: string | null } | null;
  project?: ConsoleProject | null;
  apps?: ConsoleApp[];
  operations?: unknown[];
  operation?: unknown;
  /** Explicit link to the deployment operation recovered from import evidence. */
  queued_deploy_operation_id?: string;
  plan?: unknown;
  request_in_progress?: boolean;
};

function importCommonBody(input: ImportCommonInput) {
  return {
    project: {
      name: input.projectName.trim(),
      description: input.projectDescription?.trim() || `${input.projectName.trim()} project`,
    },
    ...(input.appName?.trim() ? { name: input.appName.trim() } : {}),
    ...(input.runtimeId?.trim() ? { runtime_id: input.runtimeId.trim() } : {}),
    ...(input.servicePort ? { service_port: input.servicePort } : {}),
    ...(input.persistentStorage ? { persistent_storage: input.persistentStorage } : {}),
    ...(input.env && Object.keys(input.env).length > 0 ? { env: input.env } : {}),
    ...(input.networkMode && input.networkMode !== "public"
      ? { network_mode: input.networkMode }
      : {}),
    ...(input.startupCommand?.trim() ? { startup_command: input.startupCommand.trim() } : {}),
    ...(input.serviceEnv && Object.keys(input.serviceEnv).length > 0 ? { service_env: input.serviceEnv } : {}),
    ...(input.dryRun ? { dry_run: true } : {}),
  };
}

export type InspectGitHubTemplateResult = {
  repository?: { repo_url?: string; branch?: string; commit_sha?: string };
  fugue_manifest?: { services?: Array<{ service: string; backing_service?: boolean; binding_targets?: string[] }> };
  compose_stack?: { services?: Array<{ service: string; backing_service?: boolean; binding_targets?: string[] }> };
};

export async function inspectGitHubTemplate(adminKey: string, input: { repoUrl: string; branch?: string; repoVisibility?: "public" | "private" }) {
  return fugueSend<InspectGitHubTemplateResult>(adminKey, "POST", "/v1/templates/inspect-github", {
    repo_url: input.repoUrl.trim(),
    ...(input.branch?.trim() ? { branch: input.branch.trim() } : {}),
    ...(input.repoVisibility ? { repo_visibility: input.repoVisibility } : {}),
  });
}

export async function importGitHubApp(adminKey: string, input: ImportGitHubInput) {
  const body = {
    ...importCommonBody(input),
    repo_url: input.repoUrl.trim(),
    ...(input.branch?.trim() ? { branch: input.branch.trim() } : {}),
    ...(input.repoVisibility ? { repo_visibility: input.repoVisibility } : {}),
    ...(input.repoAuthToken?.trim() ? { repo_auth_token: input.repoAuthToken.trim() } : {}),
    ...(input.buildStrategy?.trim() ? { build_strategy: input.buildStrategy.trim() } : {}),
    ...(input.dockerfilePath?.trim() ? { dockerfile_path: input.dockerfilePath.trim() } : {}),
    ...(input.buildContextDir?.trim() ? { build_context_dir: input.buildContextDir.trim() } : {}),
    ...(input.sourceDir?.trim() ? { source_dir: input.sourceDir.trim() } : {}),
  };
  return fugueSend<ImportResult>(adminKey, "POST", "/v1/apps/import-github", body);
}

export async function importImageApp(adminKey: string, input: ImportImageInput) {
  const body = {
    ...importCommonBody(input),
    image_ref: input.imageRef.trim(),
  };
  return fugueSend<ImportResult>(adminKey, "POST", "/v1/apps/import-image", body);
}

/**
 * Upload a source archive/file and create a project + app from it.
 * The backend expects multipart with a JSON `request` part and one `archive`
 * file. `requestJson` mirrors the importUploadRequest struct.
 */
export async function importUploadApp(
  adminKey: string,
  input: ImportCommonInput & {
    buildStrategy?: string;
    dockerfilePath?: string;
    buildContextDir?: string;
    sourceDir?: string;
  },
  file: { name: string; type: string; data: Blob },
) {
  const requestJson = {
    ...importCommonBody(input),
    ...(input.buildStrategy?.trim() ? { build_strategy: input.buildStrategy.trim() } : {}),
    ...(input.dockerfilePath?.trim() ? { dockerfile_path: input.dockerfilePath.trim() } : {}),
    ...(input.buildContextDir?.trim() ? { build_context_dir: input.buildContextDir.trim() } : {}),
    ...(input.sourceDir?.trim() ? { source_dir: input.sourceDir.trim() } : {}),
  };
  const form = new FormData();
  form.append("request", JSON.stringify(requestJson));
  form.append("archive", file.data, file.name);
  return fugueSendForm<ImportResult>(adminKey, "/v1/apps/import-upload", form);
}

/* ---- runtime targets (deploy destination picker) ---- */

export type RuntimeTarget = {
  id?: string;
  name?: string;
  machine_name?: string;
  type?: string;
  access_mode?: string;
  pool_mode?: string;
  status?: string;
};

export async function listRuntimeTargets(adminKey: string): Promise<RuntimeTarget[]> {
  const data = await fugueGet<{ runtimes?: RuntimeTarget[] }>(
    adminKey,
    "/v1/runtimes?sync_locations=false",
  );
  return Array.isArray(data.runtimes) ? data.runtimes : [];
}

export async function patchProject(
  adminKey: string,
  projectId: string,
  patch: { name?: string; description?: string },
) {
  return fugueSend<{ project?: ConsoleProject }>(
    adminKey,
    "PATCH",
    `/v1/projects/${encodeURIComponent(projectId)}`,
    patch,
  );
}

export async function deleteProject(
  adminKey: string,
  projectId: string,
  opts?: { cascade?: boolean },
) {
  // The console's "delete project" action promises to remove the project and
  // all of its services/resources. The backend's non-cascade DELETE refuses
  // (409 Conflict) when any live app or backing service still exists, so a
  // cascade delete is required to honor that promise. cascade=true returns
  // 200 when nothing needed queuing, or 202 when app deletions were enqueued.
  const query = opts?.cascade ? "?cascade=true" : "";
  return fugueSend<{ deleted?: boolean; delete_requested?: boolean }>(
    adminKey,
    "DELETE",
    `/v1/projects/${encodeURIComponent(projectId)}${query}`,
  );
}

// Object storage types come from the authoritative Fugue API contract.
export type ObjectStore = import("./openapi.generated").components["schemas"]["ObjectStore"];
export type ObjectStoreProvider = NonNullable<FugueAPIComponents["schemas"]["ObjectStoreCreateRequest"]["provider"]>;
export type ObjectStorageConfigStatus = FugueAPIComponents["schemas"]["ObjectStorageConfigStatus"];
export type ObjectStorageConfigWrite =
  | { provider: "cloudflare-r2"; credentials: FugueAPIComponents["schemas"]["ObjectStorageConfigRequest"] }
  | { provider: "backblaze-b2"; credentials: FugueAPIComponents["schemas"]["BackblazeB2ConfigRequest"] };

function objectStorageSettingsPath(provider: ObjectStoreProvider) {
  return provider === "backblaze-b2" ? "/v1/admin/object-storage/backblaze-b2" : "/v1/admin/object-storage";
}

function publicObjectStorageConfig(status: ObjectStorageConfigStatus): ObjectStorageConfigStatus {
  return { configured: status.configured, account_id: status.account_id, region: status.region, updated_at: status.updated_at };
}

export async function getObjectStorageConfig(provider: ObjectStoreProvider) {
  const status = await fugueGet<ObjectStorageConfigStatus>(readBootstrapKey(), objectStorageSettingsPath(provider), { signal: AbortSignal.timeout(8_000) });
  return publicObjectStorageConfig(status);
}

export async function configureObjectStorage(input: ObjectStorageConfigWrite) {
  const status = await fugueSend<ObjectStorageConfigStatus>(readBootstrapKey(), "PUT", objectStorageSettingsPath(input.provider), input.credentials, { signal: AbortSignal.timeout(55_000) });
  return publicObjectStorageConfig(status);
}
export type AdminStorageOverview = FugueAPIComponents["schemas"]["AdminStorageOverview"];
export async function getAdminStorageOverview(): Promise<AdminStorageOverview> {
  return fugueGet<AdminStorageOverview>(readBootstrapKey(), "/v1/admin/storage");
}
export type StorageMaintenanceJob = FugueAPIComponents["schemas"]["StorageMaintenanceJob"];
export async function getStorageMaintenanceJobs() {
  return fugueGet<{ jobs: StorageMaintenanceJob[] }>(readBootstrapKey(), "/v1/admin/storage/jobs");
}
export async function createStorageMaintenanceJob(body: { kind: StorageMaintenanceJob["kind"]; scope_id?: string; execute: boolean }) {
  return fugueSend<StorageMaintenanceJob>(readBootstrapKey(), "POST", "/v1/admin/storage/jobs", body);
}
export type ObjectStorageCredential = import("./openapi.generated").components["schemas"]["ObjectStorageCredential"];
export async function listObjectStores(key: string) {
  return fugueGet<{stores: ObjectStore[]}>(key, "/v1/object-stores");
}
export async function listObjectStoreCredentials(key: string, id: string) {
  return fugueGet<{credentials: ObjectStorageCredential[]}>(key, `/v1/object-stores/${encodeURIComponent(id)}/credentials`);
}
export async function mutateObjectStore(key: string, action: string, body: Record<string, unknown>) {
  const id = typeof body.id === "string" ? body.id : "";
  const base = `/v1/object-stores/${encodeURIComponent(id)}`;
  switch (action) {
    case "create": {
      // R2 is the API default; omit the field so pre-B2 replicas also accept it.
      const provider = body.provider;
      if (provider !== undefined && provider !== "cloudflare-r2" && provider !== "backblaze-b2") {
        throw new Error("400 Unsupported object storage provider");
      }
      return fugueSend(key, "POST", "/v1/object-stores", {
        project_id: body.project_id,
        name: body.name,
        quota_bytes: body.quota_bytes ?? 0,
        ...(provider === "backblaze-b2" ? { provider } : {}),
      });
    }
    case "update": return fugueSend(key, "PATCH", base, {enabled: body.enabled, quota_bytes: body.quota_bytes});
    case "measure": return fugueSend(key, "POST", `${base}/usage`);
    case "revoke": return fugueSend(key, "DELETE", `${base}/credentials/${encodeURIComponent(String(body.credential_id))}`);
    case "bind": {
      const appId = String(body.app_id);
      const conn = await fugueSend<import("./openapi.generated").components["schemas"]["ObjectStorageConnection"]>(key, "POST", `${base}/credentials`, {app_id: appId, name: body.name, permission: body.permission});
      await patchAppEnv(key, appId, {set: {S3_ENDPOINT: conn.endpoint, S3_BUCKET: conn.bucket, AWS_REGION: conn.region, AWS_ACCESS_KEY_ID: conn.access_key_id, AWS_SECRET_ACCESS_KEY: conn.secret_access_key}, delete: []});
      return {credential: conn.credential, bound: true};
    }
    default: throw new Error("400 Unknown storage action");
  }
}

export async function getObjectStorageChoices(key: string) {
  const [projects, apps] = await Promise.all([
    fugueGet<{projects: {id:string;name:string}[]}>(key, "/v1/projects"),
    fugueGet<{apps: {id:string;name:string;project_id:string}[]}>(key, "/v1/apps?view=summary&include_resource_usage=false&include_live_status=false"),
  ]);
  return {projects: projects.projects.map(p=>({id:p.id,name:p.name})), apps: apps.apps.map(a=>({id:a.id,name:a.name,project_id:a.project_id}))};
}
