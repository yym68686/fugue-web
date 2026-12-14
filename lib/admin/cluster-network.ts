import type { components } from "@/lib/fugue/openapi.generated";
import { fmtBytes } from "@/lib/format";

export type NetworkReport = components["schemas"]["ClusterNetworkQuality"];
export type NetworkNode = components["schemas"]["ClusterNetworkNode"];
export type Metrics = components["schemas"]["ClusterNetworkMetrics"];
export type Reading = components["schemas"]["ClusterNetworkMetric"];
export type MetricKey = keyof Metrics;
export const windows = ["15m", "1h", "6h", "24h", "7d"] as const;
export type WindowKey = typeof windows[number];

export function networkQuery(params: URLSearchParams) {
  const period = params.get("window") ?? "15m";
  const node = params.get("node");
  const threshold = params.get("stall_ms") ?? "5000";
  if (!windows.some(key => key === period) || !/^[1-9]\d{3,4}$/.test(threshold) || Number(threshold) >= 30000) return null;
  const out = new URLSearchParams({ window: period, stall_ms: threshold });
  if (node !== null) {
    if (node.length > 253 || !node.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part))) return null;
    out.set("node", node);
  }
  return out;
}

export function formatMetric(key: MetricKey, reading?: Reading) {
  if (!reading || !Number.isFinite(Date.parse(reading.observed_at)) || !(reading.samples > 0) || !Number.isFinite(reading.value) || reading.value < 0) return "—";
  const value = reading.value;
  const number = (n: number, decimals = 2) => Number(n.toFixed(decimals)).toString();
  if (key.endsWith("_ratio") || key === "share") return value > 0 && value < 0.0001 ? "<0.01%" : `${number(value * 100)}%`;
  if (key.endsWith("_ms")) return value >= 1000 ? `${number(value / 1000)} s` : `${number(value)} ms`;
  if (key.endsWith("_bytes_sec")) return value ? `${fmtBytes(value)}/s` : "0 B/s";
  if (key.endsWith("_bytes")) return value ? fmtBytes(value) : "0 B";
  if (key.endsWith("_bps")) {
    if (value >= 1e9) return `${number(value / 1e9)} Gbps`;
    if (value >= 1e6) return `${number(value / 1e6)} Mbps`;
    if (value >= 1000) return `${number(value / 1000)} Kbps`;
    return `${number(value)} bps`;
  }
  return number(value, 0);
}
