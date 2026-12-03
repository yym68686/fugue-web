"use client";

import { useState } from "react";
import type { ClusterNode, ClusterNodeWorkload } from "@/lib/fugue/console";
import { fmtBytes, fmtMillicores } from "@/lib/format";
import UsageCell from "@/components/ResourceUsage";
import CountryLabel from "@/components/geo/CountryLabel";
import { DetailDialog } from "@/components/ui/DetailDialog";
import { countryCodeFromRegion } from "@/lib/geo/country";
import { useT } from "@/lib/i18n/client";
import { translateRuntimeStatus } from "@/lib/i18n/status";
import type { TranslateFn } from "@/lib/i18n/translate";

const STATUS_CHIP: Record<string, string> = {
  ready: "ok",
  active: "ok",
  drain: "warn",
  draining: "warn",
  down: "err",
  notready: "err",
  unknown: "warn",
};

function statusChipClass(status: string): string {
  return STATUS_CHIP[status.toLowerCase().replace(/\s+/g, "")] ?? "idle";
}

type RoleChip = { label: string; tone: "run" | "warn" | "ok" | "idle" };

/**
 * Derive display role chips for a node. Prefers the authoritative policy flags
 * (effective_edge / effective_dns / effective_control_plane_role), which the
 * backend only fills in for platform admins, and falls back to the raw
 * node-role labels so we never show an empty roles cell.
 */
function roleChips(node: ClusterNode, t: TranslateFn): RoleChip[] {
  const chips: RoleChip[] = [];
  const policy = node.policy;

  if (
    policy?.effective_control_plane_role === "candidate" ||
    policy?.effective_control_plane_role === "member"
  ) {
    chips.push({ label: t("Control plane"), tone: "run" });
  }
  if (policy?.effective_edge) {
    chips.push({ label: t("Edge"), tone: "warn" });
  }
  if (policy?.effective_dns) {
    chips.push({ label: t("DNS"), tone: "ok" });
  }
  if (policy?.effective_app_runtime) {
    chips.push({ label: t("App runtime"), tone: "idle" });
  }

  if (chips.length > 0) return chips;

  // Fallback: raw k8s roles. Map well-known names to a friendlier label/tone.
  const raw = node.roles ?? [];
  for (const role of raw) {
    const norm = role.toLowerCase();
    if (norm.includes("control-plane") || norm.includes("master")) {
      chips.push({ label: t("Control plane"), tone: "run" });
    } else if (norm.includes("edge")) {
      chips.push({ label: t("Edge"), tone: "warn" });
    } else if (norm.includes("dns")) {
      chips.push({ label: t("DNS"), tone: "ok" });
    } else if (norm === "app-runtime" || norm === "app_runtime") {
      chips.push({ label: t("App runtime"), tone: "idle" });
    } else {
      chips.push({ label: role, tone: "idle" });
    }
  }
  if (chips.length === 0) chips.push({ label: t("Worker"), tone: "idle" });
  return chips;
}

function NodeRoles({ node, t }: { node: ClusterNode; t: TranslateFn }) {
  return (
    <span className="cluster-role-chips">
      {roleChips(node, t).map(({ label, tone }, index) => (
        <span key={index} className={`chip cluster-role-chip ${tone}`}>{label}</span>
      ))}
    </span>
  );
}

function nodeMetrics(node: ClusterNode, t: TranslateFn) {
  const { cpu, memory, ephemeral_storage: disk } = node;
  return [
    {
      label: "CPU", usagePct: cpu?.usage_percent, requestPct: cpu?.request_percent,
      detail: cpu?.capacity_millicores ? `${fmtMillicores(cpu.used_millicores)} / ${fmtMillicores(cpu.capacity_millicores)}` : "",
    },
    {
      label: t("Memory"), usagePct: memory?.usage_percent, requestPct: memory?.request_percent,
      detail: memory?.capacity_bytes ? `${fmtBytes(memory.used_bytes)} / ${fmtBytes(memory.capacity_bytes)}` : "",
    },
    {
      label: t("Disk"), usagePct: disk?.usage_percent, requestPct: undefined,
      detail: disk?.capacity_bytes ? `${fmtBytes(disk.used_bytes)} / ${fmtBytes(disk.capacity_bytes)}` : "",
    },
  ];
}

function workloadLabel(w: ClusterNodeWorkload, t: TranslateFn): string {
  if (w.kind === "backing_service") {
    return w.service_type ? t("Service · {type}", { type: w.service_type }) : t("Service");
  }
  return t("App");
}

const WORKLOAD_METRICS = [
  { key: "requested_cpu_millicores", label: "CPU requested", format: fmtMillicores },
  { key: "used_cpu_millicores", label: "CPU used", format: fmtMillicores },
  { key: "requested_memory_bytes", label: "Memory requested", format: fmtBytes },
  { key: "used_memory_bytes", label: "Memory used", format: fmtBytes },
] as const;

type WorkloadMetric = (typeof WORKLOAD_METRICS)[number]["key"];

function WorkloadTable({ workloads, t }: { workloads: ClusterNodeWorkload[]; t: TranslateFn }) {
  const [sortKey, setSortKey] = useState<WorkloadMetric>();
  const rows = sortKey ? workloads.toSorted((a, b) => {
    const first = a[sortKey];
    const second = b[sortKey];
    if (first == null) return second == null ? 0 : 1;
    if (second == null) return -1;
    return second - first;
  }) : workloads;
  const label = t("Services on this node ({count})", { count: workloads.length });

  return (
    <div className="node-detail-workloads">
      <div className="node-detail-k" style={{ marginBottom: 8 }}>{label}</div>
      {rows.length === 0 ? (
        <div className="faint">{t("No services scheduled here.")}</div>
      ) : (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
          <table className="tbl tbl-sub cluster-workloads-table">
            <thead>
              <tr>
                <th scope="col">{t("Workload")}</th>
                <th scope="col">{t("Type")}</th>
                <th scope="col">{t("Tenant")}</th>
                <th scope="col" className="ta-r">{t("Pods")}</th>
                {WORKLOAD_METRICS.map(({ key, label }) => (
                  <th key={key} scope="col" className="ta-r" aria-sort={key === sortKey ? "descending" : undefined}>
                    <button type="button" className="cluster-workload-sort" onClick={() => setSortKey(key)}>
                      {t(label)}
                      <span aria-hidden="true" className="cluster-workload-sort-icon">↓</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={`${w.kind}:${w.id}`}>
                  <th scope="row" className="mono cluster-workload-name">{w.name}</th>
                  <td>{workloadLabel(w, t)}</td>
                  <td className="mono faint">{w.tenant_id || "—"}</td>
                  <td className="ta-r mono">{w.pod_count}</td>
                  {WORKLOAD_METRICS.map(({ key, format }) => (
                    <td key={key} className="ta-r mono">
                      {w[key] == null ? <span className="faint" title={t("Unavailable")}>—</span> : format(w[key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const REGION_LABELS = new Map([
  ["africa", "Africa"],
  ["asia", "Asia"],
  ["asia pacific", "Asia Pacific"],
  ["asia-pacific", "Asia Pacific"],
  ["apac", "Asia Pacific"],
  ["europe", "Europe"],
  ["latin america", "Latin America"],
  ["middle east", "Middle East"],
  ["north america", "North America"],
  ["oceania", "Oceania"],
  ["south america", "South America"],
]);

function NodeRegion({ region, t }: { region?: string; t: TranslateFn }) {
  const label = region?.trim();
  if (!label) return t("Unknown region");
  const countryCode = countryCodeFromRegion(label);
  if (countryCode) return <CountryLabel countryCode={countryCode} />;
  const regionLabel = REGION_LABELS.get(label.toLowerCase());
  return regionLabel ? t(regionLabel) : label;
}

/** Node addresses and the workloads scheduled on it. */
function NodeDetail({ node, t }: { node: ClusterNode; t: TranslateFn }) {
  const observation = node.edge_observation;
  const dnsIntent = observation?.dns_admission_intent;
  const intentStates: Record<string, string> = {
    not_configured: "DNS intent not configured",
    allowed: "No planned DNS suspension",
    suspended: "DNS participation suspended",
    unavailable: "DNS intent unavailable",
    identity_conflict: "DNS intent identity conflict",
  };
  const intentReasons: Record<string, string> = {
    quota_exhausted: "Traffic quota exhausted",
    maintenance: "Planned maintenance",
    network_unavailable: "Network unavailable",
  };
  const edgeReasons: Record<string, string> = {
    observations_missing: "No Edge observations",
    observation_from_future: "Edge observation clock mismatch",
    heartbeat_stale: "Edge heartbeat expired",
    draining: "Edge is draining",
    admission_rejected: "Edge admission disabled",
    node_unhealthy: "Edge reports unhealthy",
    route_state_missing: "Edge route state missing",
    tls_state_missing: "Edge TLS state missing",
    inventory_checks_passed: "Edge inventory checks passed",
  };
  return (
    <div className="node-detail">
      <NodeRoles node={node} t={t} />
      <div className="node-detail-grid">
        <div className="node-detail-item">
          <span className="node-detail-k">{t("Country / region")}</span>
          <span className="node-detail-v"><NodeRegion region={node.region} t={t} /></span>
        </div>
        {(node.policy?.effective_edge || observation) && (
          <div className="node-detail-item">
            <span className="node-detail-k">{t("Edge eligibility")}</span>
            <span className="node-detail-v">
              {t(observation ? edgeReasons[observation.reason] ?? "Edge observations unavailable" : "Edge observations unavailable")}
            </span>
            {observation?.observed_at && (
              <time className="faint" dateTime={observation.observed_at}>
                {t("Last observed")}: {observation.observed_at}
              </time>
            )}
            <span className="faint">{t("Route proof")}: {t("Not evaluated")}</span>
          </div>
        )}
        {dnsIntent && (
          <div className="node-detail-item">
            <span className="node-detail-k">{t("Global DNS intent")}</span>
            <span className="node-detail-v" title={dnsIntent.producer_release_id}>
              {t(intentStates[dnsIntent.state] ?? "DNS intent unavailable")}
            </span>
            {dnsIntent.reason && <span className="faint">{t(intentReasons[dnsIntent.reason])}</span>}
            {dnsIntent.expected_recovery_date && (
              <time className="faint" dateTime={dnsIntent.expected_recovery_date}>
                {t("Estimated recovery")}: {dnsIntent.expected_recovery_date}
              </time>
            )}
          </div>
        )}
        <div className="node-detail-item">
          <span className="node-detail-k">{t("Public IP")}</span>
          <span className="node-detail-v mono">{node.public_ip || "—"}</span>
        </div>
        <div className="node-detail-item">
          <span className="node-detail-k">{t("Internal IP")}</span>
          <span className="node-detail-v mono">{node.internal_ip || "—"}</span>
        </div>
        {node.external_ip && node.external_ip !== node.public_ip && (
          <div className="node-detail-item">
            <span className="node-detail-k">{t("External IP")}</span>
            <span className="node-detail-v mono">{node.external_ip}</span>
          </div>
        )}
        {node.kubelet_version && (
          <div className="node-detail-item">
            <span className="node-detail-k">{t("Kubelet")}</span>
            <span className="node-detail-v mono">{node.kubelet_version}</span>
          </div>
        )}
        {node.os_image && (
          <div className="node-detail-item">
            <span className="node-detail-k">{t("OS")}</span>
            <span className="node-detail-v">{node.os_image}</span>
          </div>
        )}
      </div>

      <div className="cluster-detail-usage">
        {nodeMetrics(node, t).map(({ label, ...metric }) => (
          <UsageCell key={label} label={label} t={t} {...metric} />
        ))}
      </div>

      <WorkloadTable workloads={node.workloads ?? []} t={t} />
    </div>
  );
}

export default function ClusterNodeTable({ nodes }: { nodes: ClusterNode[] }) {
  const t = useT();
  const [selectedName, setSelectedName] = useState<string>();
  const selected = nodes.find((node) => node.name === selectedName);

  return (
    <>
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t("Cluster nodes")}>
      <table className="tbl tbl-cluster">
        <thead>
          <tr>
            <th scope="col">{t("Node")}</th>
            <th scope="col">{t("Country / region")}</th>
            <th scope="col" className="ta-r">{t("Service count")}</th>
            <th scope="col">{t("Role")}</th>
            <th scope="col">{t("Status")}</th>
            <th scope="col">CPU</th>
            <th scope="col">{t("Memory")}</th>
            <th scope="col">{t("Disk")}</th>
          </tr>
        </thead>
        <tbody>
          {nodes.map((node) => (
            <tr key={node.name} className="record-row" onClick={(event) => {
              event.currentTarget.querySelector<HTMLButtonElement>(".cluster-node-trigger")?.focus({ preventScroll: true });
              setSelectedName(node.name);
            }}>
              <td>
                <button type="button" aria-haspopup="dialog" className="node-nm cluster-node-trigger" title={node.name}>
                  {node.name}
                </button>
              </td>
              <td className="cluster-region"><NodeRegion region={node.region} t={t} /></td>
              <td className="ta-r">{node.workloads?.length ?? 0}</td>
              <td><NodeRoles node={node} t={t} /></td>
              <td>
                <span className={`chip ${statusChipClass(node.status)}`}>{translateRuntimeStatus(t, node.status)}</span>
              </td>
              {nodeMetrics(node, t).map(({ label, usagePct, requestPct }) => (
                <td key={label}>
                  <UsageCell t={t} usagePct={usagePct} requestPct={requestPct} detail="" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {selected && (
      <DetailDialog title={selected.name} onDismiss={() => setSelectedName(undefined)} wide className="cluster-node-dialog">
        <NodeDetail node={selected} t={t} />
      </DetailDialog>
    )}
    </>
  );
}
