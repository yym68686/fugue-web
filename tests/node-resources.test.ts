import assert from "node:assert/strict";
import test from "node:test";
import { nodeWorkloadRows, projectNodeResourceReport } from "@/lib/admin/node-resources";
import type { ClusterNodeWorkload } from "@/lib/fugue/console";
import type { components } from "@/lib/fugue/openapi.generated";

test("the full report supplies all rows and live metrics; placements only enrich managed rows", () => {
  const placement: ClusterNodeWorkload = {
    kind: "backing_service", id: "shared-name", name: "Managed database",
    tenant_id: "test-tenant", service_type: "postgres", pod_count: 2, used_cpu_millicores: 450,
  };
  const services: components["schemas"]["ClusterServiceResources"][] = [{
    kind: "backing_service", id: "shared-name", name: "Managed database", namespace: "tenant",
    pod_count: 1, measured_pods: 0, container_count: 1, cpu_measured_containers: 0,
    memory_measured_containers: 1, usage_status: "partial", cpu_request_millicores: 100, memory_request_bytes: 1000,
    cpu_usage_millicores: null, memory_usage_bytes: 0, cpu_recommended_millicores: 50,
    cpu_capacity_millicores: 500, memory_recommended_bytes: 800, recommendation_reason: "synthetic",
  }, {
    kind: "DaemonSet", id: "shared-name", name: "System worker", namespace: "system",
    pod_count: 1, measured_pods: 0, container_count: 2, cpu_measured_containers: 1,
    memory_measured_containers: 2, usage_status: "partial", cpu_request_millicores: 200, memory_request_bytes: 2000,
    cpu_usage_millicores: 240.13, memory_usage_bytes: 1800, cpu_recommended_millicores: null,
    cpu_capacity_millicores: null, memory_recommended_bytes: null, recommendation_reason: "unsupported",
  }];
  const report = projectNodeResourceReport({
    node: "node", observed_at: "2026-11-26T08:00:00Z", window_hours: 1, min_samples: 12,
    total_services: 2, total_pods: 2, cpu_request_millicores: 300, memory_request_bytes: 3000, services,
  });
  const rows = nodeWorkloadRows([placement, { ...placement, id: "no-longer-scheduled" }], report);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].tenant_id, "test-tenant");
  assert.equal(rows[0].service_type, "postgres");
  assert.equal(rows[0].pod_count, 1);
  assert.equal(rows[0].used_cpu_millicores, undefined);
  assert.equal(rows[0].used_memory_bytes, 0);
  assert.equal(rows[1].tenant_id, undefined);
  assert.equal(rows[1].namespace, "system");
  assert.equal(rows[1].used_cpu_millicores, 240.13);
  assert.equal(rows[1].partial?.used_cpu_millicores, true);
  assert.equal(rows[1].partial?.used_memory_bytes, false);
  assert.ok(!Object.hasOwn(report.services[0], "cpu_recommended_millicores"));
});

test("an unavailable report does not erase known placements, while an observed empty report is authoritative", () => {
  const placement: ClusterNodeWorkload = { kind: "app", id: "app", name: "App", pod_count: 1 };
  assert.deepEqual(nodeWorkloadRows([placement], null), [placement]);
  assert.deepEqual(nodeWorkloadRows([placement], { observed_at: "2026-11-26T08:00:00Z", services: [] }), []);
});
