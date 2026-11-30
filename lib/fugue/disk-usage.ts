import type { ImageMeasurementStatus } from "@/lib/format";

type StorageEvidence = {
  ephemeral_storage_bytes?: number | null;
  persistent_storage_used_bytes?: number | null;
  persistent_storage_capacity_bytes?: number | null;
};

type Measurement = {
  bytes: number | null;
  incomplete: boolean;
};

export type DiskUsage = {
  persistent: Measurement;
  ephemeral: Measurement;
  capacity: Measurement;
};

export function readDiskImageUsage(
  bytes: number | null | undefined,
  status: ImageMeasurementStatus | undefined,
): Measurement {
  if (status === "complete") return measured(bytes);
  if (status === "partial" && bytes != null && bytes > 0) return { bytes, incomplete: true };
  return measured(undefined);
}

function measured(bytes?: number | null): Measurement {
  return { bytes: bytes ?? null, incomplete: bytes == null };
}

export function readDiskUsage(
  usage: StorageEvidence | null | undefined,
  expectsPersistent = true,
): DiskUsage {
  const hasPersistent = expectsPersistent || usage?.persistent_storage_used_bytes != null ||
    usage?.persistent_storage_capacity_bytes != null;
  return {
    persistent: measured(hasPersistent ? usage?.persistent_storage_used_bytes : 0),
    ephemeral: measured(usage?.ephemeral_storage_bytes),
    capacity: measured(hasPersistent ? usage?.persistent_storage_capacity_bytes : 0),
  };
}

export function readAppDiskUsage(app: {
  current_resource_usage?: StorageEvidence | null;
  spec?: { persistent_storage?: unknown } | null;
}): DiskUsage {
  return readDiskUsage(
    app.current_resource_usage,
    app.spec == null || app.spec.persistent_storage != null,
  );
}

function sum(measurements: readonly Measurement[]): Measurement {
  let bytes: number | null = null;
  let incomplete = false;
  for (const measurement of measurements) {
    if (measurement.bytes != null) bytes = (bytes ?? 0) + measurement.bytes;
    incomplete ||= measurement.incomplete;
  }
  return { bytes, incomplete };
}

export function sumDiskUsage(usages: readonly DiskUsage[]): DiskUsage {
  if (usages.length === 0) return readDiskUsage(undefined);
  return {
    persistent: sum(usages.map((usage) => usage.persistent)),
    ephemeral: sum(usages.map((usage) => usage.ephemeral)),
    capacity: sum(usages.map((usage) => usage.capacity)),
  };
}

export function totalDiskUsage(usage: DiskUsage, image?: Measurement): Measurement {
  return sum(image ? [usage.persistent, usage.ephemeral, image] : [usage.persistent, usage.ephemeral]);
}

export function formatDiskMeasurement({ bytes, incomplete }: Measurement): string {
  if (bytes == null || (incomplete && bytes === 0)) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  const scale = 10 ** digits;
  const display = incomplete ? Math.floor(value * scale) / scale : value;
  return `${incomplete ? "≥ " : ""}${display.toFixed(digits)} ${units[unit]}`;
}
