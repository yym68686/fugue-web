import assert from "node:assert/strict";
import test from "node:test";
import { compareMetricDescending, indexWorkloadPlacements, summarizeWorkload } from "@/lib/admin/workload-resources";

test("service inventory aggregates only the matching kind and ID across nodes", () => {
  const nodes = indexWorkloadPlacements([
    { name: "us", status: "Ready", region: "US", workloads: [
      { kind: "app", id: "app-1", name: "app", pod_count: 1, requested_cpu_millicores: 100, used_cpu_millicores: 0, used_memory_bytes: 42 },
      { kind: "backing_service", id: "app-1", name: "db", owner_app_id: "app-1", pod_count: 1, requested_cpu_millicores: 800 },
    ] },
    { name: "de", status: "Ready", region: "DE", workloads: [
      { kind: "app", id: "app-1", name: "app", pod_count: 1, requested_cpu_millicores: 300, used_cpu_millicores: 20 },
    ] },
  ]);
  const app = summarizeWorkload(nodes.get("app:app-1"));
  assert.deepEqual(app.placements, [{ name: "de", region: "DE" }, { name: "us", region: "US" }]);
  assert.deepEqual(app.resources, { requested_cpu_millicores: 400, used_cpu_millicores: 20 });
  assert.deepEqual(summarizeWorkload(nodes.get("backing_service:app-1")).resources, { requested_cpu_millicores: 800 });
  assert.deepEqual(summarizeWorkload(), { placements: [], resources: {} });
});

test("descending metrics sort zero above missing evidence", () => {
  const rows = [{ value: undefined }, { value: 0 }, { value: 444 }, { value: 123 }];
  assert.deepEqual(rows.toSorted((a, b) => compareMetricDescending(a.value, b.value)).map(row => row.value), [444, 123, 0, undefined]);
});
