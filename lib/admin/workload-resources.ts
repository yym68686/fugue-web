import { fmtBytes, fmtMillicores } from "@/lib/format";
import type { ClusterNode } from "@/lib/fugue/console";
import type { components } from "@/lib/fugue/openapi.generated";

export const WORKLOAD_METRICS = [
  { key: "requested_cpu_millicores", label: "CPU requested", format: fmtMillicores },
  { key: "used_cpu_millicores", label: "CPU used", format: fmtMillicores },
  { key: "requested_memory_bytes", label: "Memory requested", format: fmtBytes },
  { key: "used_memory_bytes", label: "Memory used", format: fmtBytes },
] as const;

export type WorkloadMetric = (typeof WORKLOAD_METRICS)[number]["key"];
export type WorkloadResources = Partial<Record<WorkloadMetric, number>>;
export type RequestedMetric = Extract<WorkloadMetric, `requested_${string}`>;

type RequestSpec = components["schemas"]["ResourceSpec"];
type Usage = Pick<components["schemas"]["ResourceUsage"], "cpu_millicores" | "memory_bytes">;

function measured(value: number | null | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Workload-wide usage comes from the inventory API; the cluster API may report placements only. */
export function resolveServiceResources(
  observed: WorkloadResources,
  usage: Usage | null | undefined,
  requests: RequestSpec | undefined,
  desiredReplicas: number | undefined,
) {
  const resources = { ...observed };
  for (const [key, value] of [
    ["used_cpu_millicores", usage?.cpu_millicores],
    ["used_memory_bytes", usage?.memory_bytes],
  ] as const) {
    const live = measured(value);
    if (live !== undefined && resources[key] === undefined) resources[key] = live;
  }

  const configuredRequests: RequestedMetric[] = [];
  if (desiredReplicas !== undefined && Number.isSafeInteger(desiredReplicas) && desiredReplicas >= 0) {
    for (const [key, value, unit] of [
      ["requested_cpu_millicores", requests?.cpu_millicores, 1],
      ["requested_memory_bytes", requests?.memory_mebibytes, 1024 ** 2],
    ] as const) {
      if (resources[key] !== undefined) continue;
      const perReplica = measured(value);
      if (perReplica === undefined) continue;
      const total = perReplica * unit * desiredReplicas;
      if (!Number.isSafeInteger(total)) continue;
      resources[key] = total;
      configuredRequests.push(key);
    }
  }
  return { resources, configuredRequests };
}

export function compareMetricDescending(first: number | undefined, second: number | undefined): number {
  if (first == null) return second == null ? 0 : 1;
  if (second == null) return -1;
  return second - first;
}

export type WorkloadPlacement = { name: string; region?: string };
type WorkloadOnNode = { node: WorkloadPlacement; metrics: WorkloadResources };

export function indexWorkloadPlacements(nodes: readonly ClusterNode[]) {
  const index = new Map<string, WorkloadOnNode[]>();
  for (const { name, region, workloads } of nodes) {
    for (const workload of workloads ?? []) {
      const key = `${workload.kind}:${workload.id}`;
      const placement = { node: { name, region }, metrics: workload };
      const entries = index.get(key);
      if (entries) entries.push(placement);
      else index.set(key, [placement]);
    }
  }
  return index;
}

export function summarizeWorkload(entries: readonly WorkloadOnNode[] = []) {
  const placements = [...new Map(entries.map(({ node }) => [node.name, node])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const resources: WorkloadResources = {};
  for (const { key } of WORKLOAD_METRICS) {
    if (!entries.length) break;
    let sum = 0;
    let complete = true;
    for (const { metrics } of entries) {
      const value = metrics[key];
      if (value == null || !Number.isFinite(value) || value < 0) {
        complete = false;
        break;
      }
      sum += value;
    }
    if (complete) resources[key] = sum;
  }
  return { placements, resources };
}
