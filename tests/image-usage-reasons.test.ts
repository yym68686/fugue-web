import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeAppImageInventoryResponse,
  normalizeProjectImageUsageResponse,
  projectAppImageMeasurements,
  projectImageMeasurement,
  rollupProjectResources,
} from "@/lib/fugue/console";

test("app image inventory preserves aggregate and per-version reasons", () => {
  const inventory = normalizeAppImageInventoryResponse({
    registry_configured: false,
    measurement_status: "partial",
    measurement_reasons: ["size_conflict", "unknown_reason", "size_conflict"],
    versions: [
      {
        image_ref: "registry.example/fugue-apps/example:build-a",
        size_bytes: 128,
        size_measurement_status: "partial",
        size_measurement_reasons: [
          "missing_blob_size_evidence",
          "unknown_reason",
          "missing_blob_size_evidence",
        ],
      },
    ],
  });

  assert.deepEqual(inventory.measurement_reasons, ["size_conflict"]);
  assert.deepEqual(inventory.versions[0]?.size_measurement_reasons, [
    "missing_blob_size_evidence",
  ]);
});

test("complete image measurements discard contradictory reason fields", () => {
  const inventory = normalizeAppImageInventoryResponse({
    measurement_status: "complete",
    measurement_reasons: ["digest_conflict"],
    versions: [
      {
        image_ref: "registry.example/fugue-apps/example:build-a",
        size_bytes: 128,
        size_measurement_status: "complete",
        size_measurement_reasons: ["missing_blob"],
      },
    ],
  });

  assert.equal(inventory.measurement_reasons, undefined);
  assert.equal(inventory.versions[0]?.size_measurement_reasons, undefined);
});

test("project image usage preserves only stable measurement reasons", () => {
  const response = normalizeProjectImageUsageResponse({
    measurement_status: "partial",
    measurement_reasons: ["digest_conflict", "unknown_reason", "digest_conflict"],
    projects: [
      {
        project_id: "project-a",
        version_count: 1,
        current_version_count: 1,
        stale_version_count: 0,
        total_size_bytes: 128,
        measurement_status: "partial",
        measurement_reasons: ["missing_blob", "unknown_reason", "missing_blob"],
      },
    ],
  });

  assert.deepEqual(response.measurement_reasons, ["digest_conflict"]);
  assert.deepEqual(response.projects[0]?.measurement_reasons, ["missing_blob"]);
  assert.deepEqual(projectImageMeasurement(response, "project-a").measurement_reasons, [
    "missing_blob",
  ]);
});

test("service image usage is keyed by app ID within a project and keeps its own evidence", () => {
  const response = normalizeProjectImageUsageResponse({
    measurement_status: "partial",
    measurement_note: "inventory note",
    projects: [
      {
        project_id: "project-a",
        measurement_status: "partial",
        total_size_bytes: 180,
        apps: [
          { app_id: "app-1", app_name: "same-name", total_size_bytes: 128, measurement_status: "complete", measurement_reasons: ["missing_blob"] },
          { app_id: "app-2", app_name: "same-name", total_size_bytes: 90, measurement_status: "partial", measurement_reasons: ["missing_blob", "unexpected"] },
          { app_id: "app-zero", total_size_bytes: 0, measurement_status: "complete" },
          { app_id: "app-unavailable", total_size_bytes: 12, measurement_status: "unavailable" },
          { app_id: "app-invalid", total_size_bytes: -1, measurement_status: "complete" },
          { app_name: "missing-id", total_size_bytes: 7, measurement_status: "complete" },
        ],
      },
      { project_id: "project-b", apps: [{ app_id: "different-tenant-app", total_size_bytes: 8192, measurement_status: "complete" }] },
    ],
  });

  const apps = projectAppImageMeasurements(response, "project-a");
  assert.equal(apps.size, 5);
  assert.deepEqual(apps.get("app-1"), {
    total_size_bytes: 128, measurement_status: "complete", measurement_reasons: undefined, measurement_note: "inventory note",
  });
  assert.deepEqual(apps.get("app-2"), {
    total_size_bytes: 90, measurement_status: "partial", measurement_reasons: ["missing_blob"], measurement_note: "inventory note",
  });
  assert.equal(apps.get("app-zero")?.total_size_bytes, 0);
  for (const id of ["app-invalid", "app-unavailable"]) {
    assert.equal(apps.get(id)?.total_size_bytes, undefined);
    assert.equal(apps.get(id)?.measurement_status, "unavailable");
  }
  assert.equal(apps.has("different-tenant-app"), false);
  assert.equal(apps.has("same-name"), false);
  assert.equal(projectImageMeasurement(response, "project-a").total_size_bytes, 180);
});

test("a total without per-app rows is not attributed to any service", () => {
  const response = normalizeProjectImageUsageResponse({
    measurement_status: "complete",
    projects: [{ project_id: "legacy", total_size_bytes: 100 }],
  });
  assert.equal(projectAppImageMeasurements(response, "legacy").size, 0);
  assert.equal(projectAppImageMeasurements(response, "absent").size, 0);
  assert.equal(projectImageMeasurement(response, "legacy").total_size_bytes, 100);
});

test("project resource rollups carry project-specific measurement reasons", () => {
  const response = normalizeProjectImageUsageResponse({
    measurement_status: "partial",
    measurement_reasons: ["digest_conflict"],
    projects: [
      {
        project_id: "project-a",
        version_count: 1,
        current_version_count: 1,
        stale_version_count: 0,
        total_size_bytes: 128,
        measurement_status: "partial",
        measurement_reasons: ["missing_blob_size_evidence"],
      },
    ],
  });

  const rollup = rollupProjectResources([], response).get("project-a");
  assert.deepEqual(rollup?.image_measurement_reasons, ["missing_blob_size_evidence"]);
});
