import assert from "node:assert/strict";
import test from "node:test";
import { formatDiskMeasurement, readAppDiskUsage, readDiskUsage, sumDiskUsage, totalDiskUsage } from "@/lib/fugue/disk-usage";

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
