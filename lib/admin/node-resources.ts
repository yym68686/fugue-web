import type { ClusterNode, ClusterNodeWorkload } from "@/lib/fugue/console";
import type { components } from "@/lib/fugue/openapi.generated";
import type { WorkloadMetric } from "@/lib/admin/workload-resources";

type ServiceResources = components["schemas"]["ClusterServiceResources"];
export type NodeResourceRow = Pick<ServiceResources,
  "kind" | "id" | "name" | "namespace" | "pod_count" | "container_count" |
  "cpu_measured_containers" | "memory_measured_containers" |
  "cpu_request_millicores" | "memory_request_bytes" | "cpu_usage_millicores" | "memory_usage_bytes"
>;

export type NodeResourceReport = {
  observed_at: string;
  services: NodeResourceRow[];
};

export type NodeResourceSummary = Pick<ClusterNode,
  "cpu" | "memory" | "ephemeral_storage" | "observed_at" | "workloads"
>;

export type NodeResourcesResponse = {
  report: NodeResourceReport | null;
  summary: NodeResourceSummary | null;
};

export function projectNodeResourceReport(
  report: components["schemas"]["ClusterResourceReport"],
): NodeResourceReport {
  return {
    observed_at: report.observed_at,
    services: report.services.map(({
      kind, id, name, namespace, pod_count, container_count, cpu_measured_containers, memory_measured_containers,
      cpu_request_millicores, memory_request_bytes, cpu_usage_millicores, memory_usage_bytes,
    }) => ({
      kind, id, name, namespace, pod_count, container_count, cpu_measured_containers, memory_measured_containers,
      cpu_request_millicores, memory_request_bytes, cpu_usage_millicores, memory_usage_bytes,
    })),
  };
}

export type NodeWorkloadRow = ClusterNodeWorkload & {
  partial?: Partial<Record<WorkloadMetric, boolean>>;
};

export function nodeWorkloadRows(
  placements: ClusterNodeWorkload[],
  report: NodeResourceReport | null,
): NodeWorkloadRow[] {
  if (!report) return placements;
  const byIdentity = new Map(placements.map(row => [JSON.stringify([row.kind, row.id]), row]));
  return report.services.map(row => {
    const placement = byIdentity.get(JSON.stringify([row.kind, row.id]));
    return {
      kind: row.kind,
      id: row.id,
      name: row.name,
      namespace: row.namespace,
      pod_count: row.pod_count,
      tenant_id: placement?.tenant_id,
      service_type: placement?.service_type,
      requested_cpu_millicores: row.cpu_request_millicores,
      requested_memory_bytes: row.memory_request_bytes,
      used_cpu_millicores: row.cpu_usage_millicores ?? undefined,
      used_memory_bytes: row.memory_usage_bytes ?? undefined,
      partial: {
        used_cpu_millicores: row.cpu_measured_containers < row.container_count,
        used_memory_bytes: row.memory_measured_containers < row.container_count,
      },
    };
  });
}
