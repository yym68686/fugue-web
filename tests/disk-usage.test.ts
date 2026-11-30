import assert from "node:assert/strict";
import test from "node:test";
import { formatDiskMeasurement, readAppDiskUsage, readDiskImageUsage, readDiskUsage, sumDiskUsage, totalDiskUsage } from "@/lib/fugue/disk-usage";
import { rollupTenantDiskUsage } from "@/lib/admin/tenant-disk-usage";

test("tenant disk usage excludes a shared unassigned image bucket from each tenant total", () => {
  const imageProject = {
    project_id: "unassigned", version_count: 2, current_version_count: 2, stale_version_count: 0,
    total_size_bytes: 900, measurement_status: "complete" as const,
  };
  const tenants = rollupTenantDiskUsage(["a", "b", "empty"], {
    apps: [
      { id: "first", tenant_id: "a", name: "First", spec: {}, current_resource_usage: { ephemeral_storage_bytes: 512 } },
      { id: "second", tenant_id: "b", name: "Second", spec: {}, current_resource_usage: { ephemeral_storage_bytes: 256 } },
    ],
    services: [],
    images: { projects: [imageProject], measurement_status: "complete" },
  });
  for (const [id, disk] of tenants) {
    const images = readDiskImageUsage(disk.image.total_size_bytes, disk.image.measurement_status);
    assert.equal(formatDiskMeasurement(totalDiskUsage(disk.usage, images)),
      { a: "≥ 512 B", b: "≥ 256 B", empty: "0 B" }[id]);
  }
});

test("disk usage sums raw bytes across both storage categories before formatting", () => {
  const app = readAppDiskUsage({ spec: {}, current_resource_usage: { ephemeral_storage_bytes: 512 * 1024 } });
  const db = readDiskUsage({
    persistent_storage_used_bytes: 4 * 1024 ** 2,
    persistent_storage_capacity_bytes: 1024 ** 3,
    ephemeral_storage_bytes: 256 * 1024,
  });
  const worker = readDiskUsage({ ephemeral_storage_bytes: 256 * 1024 }, false);
  const total = sumDiskUsage([app, db, worker]);
  assert.equal(formatDiskMeasurement(totalDiskUsage(app)), "512 KiB");
  assert.equal(formatDiskMeasurement(totalDiskUsage(db)), "4.3 MiB");
  assert.equal(formatDiskMeasurement(totalDiskUsage(total)), "5.0 MiB");
  assert.equal(totalDiskUsage(total).bytes, 5 * 1024 ** 2);
  assert.equal(formatDiskMeasurement(total.persistent), "4.0 MiB");
  assert.equal(formatDiskMeasurement(total.ephemeral), "1.0 MiB");
  assert.equal(formatDiskMeasurement(total.capacity), "1.0 GiB");
});

test("known zero and missing observations are distinct; capacity does not count as used bytes", () => {
  assert.equal(formatDiskMeasurement(totalDiskUsage(readAppDiskUsage({ spec: {} }))), "—");
  assert.equal(formatDiskMeasurement(totalDiskUsage(readDiskUsage({ ephemeral_storage_bytes: 0 }, false))), "0 B");
  assert.equal(formatDiskMeasurement(totalDiskUsage(readDiskUsage(undefined))), "—");
  const db = readDiskUsage({ persistent_storage_capacity_bytes: 1024 ** 3, ephemeral_storage_bytes: 3072 });
  assert.equal(formatDiskMeasurement(totalDiskUsage(db)), "≥ 3.0 KiB");
  assert.equal(formatDiskMeasurement(db.persistent), "—");
});

test("project totals add image bytes once and preserve incomplete image evidence", () => {
  const storage = readDiskUsage({ persistent_storage_used_bytes: 8192, ephemeral_storage_bytes: 2048 });
  assert.equal(formatDiskMeasurement(totalDiskUsage(storage, readDiskImageUsage(1024, "complete"))), "11.0 KiB");
  assert.equal(formatDiskMeasurement(totalDiskUsage(storage, readDiskImageUsage(1024, "partial"))), "≥ 11.0 KiB");
  assert.equal(formatDiskMeasurement(totalDiskUsage(storage, readDiskImageUsage(1024, "unavailable"))), "≥ 10.0 KiB");
  assert.equal(formatDiskMeasurement(totalDiskUsage(storage, readDiskImageUsage(0, "complete"))), "10.0 KiB");
  assert.equal(formatDiskMeasurement(readDiskImageUsage(0, "partial")), "—");
  assert.equal(formatDiskMeasurement(totalDiskUsage(storage)), "10.0 KiB");
});

test("incomplete disk totals across services and the aggregate snapshot remain lower bounds", () => {
  const complete = readDiskUsage({ persistent_storage_used_bytes: 4096, ephemeral_storage_bytes: 812 });
  const partial = readAppDiskUsage({ spec: { persistent_storage: {} }, current_resource_usage: { ephemeral_storage_bytes: 2 } });
  const total = sumDiskUsage([complete, partial]);
  assert.equal(totalDiskUsage(total).bytes, 4910);
  assert.equal(formatDiskMeasurement(totalDiskUsage(total)), "≥ 4.7 KiB");
  assert.equal(formatDiskMeasurement(total.persistent), "≥ 4.0 KiB");
  assert.equal(formatDiskMeasurement(total.ephemeral), "814 B");
  assert.equal(formatDiskMeasurement(totalDiskUsage(readDiskUsage({ persistent_storage_used_bytes: 4096 }))), "≥ 4.0 KiB");
  assert.equal(formatDiskMeasurement(totalDiskUsage(sumDiskUsage([]))), "—");
});
