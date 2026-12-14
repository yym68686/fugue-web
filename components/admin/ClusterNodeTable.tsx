"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ClusterNode } from "@/lib/fugue/console";
import { fmtBytes, fmtMillicores, fmtPercent } from "@/lib/format";
import UsageCell from "@/components/ResourceUsage";
import NodeRegion from "@/components/admin/NodeRegion";
import { DetailDialog } from "@/components/ui/DetailDialog";
import { nodeWorkloadRows, type NodeResourcesResponse, type NodeWorkloadRow } from "@/lib/admin/node-resources";
import { compareMetricDescending, WORKLOAD_METRICS, type WorkloadMetric } from "@/lib/admin/workload-resources";
import { useI18n, useT } from "@/lib/i18n/client";
import { translateRuntimeStatus } from "@/lib/i18n/status";
import type { TranslateFn } from "@/lib/i18n/translate";
import { NetworkCells, NetworkControls, NetworkSummary, useNetworkReport } from "./ClusterNetwork";
import { NetworkDetail, PeerComparison } from "./NetworkDetail";
import type { WindowKey } from "@/lib/admin/cluster-network";
import styles from "./ClusterNetwork.module.css";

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

function nodeMetrics(node: Pick<ClusterNode, "cpu" | "memory" | "ephemeral_storage">, t: TranslateFn) {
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

function workloadLabel(w: NodeWorkloadRow, t: TranslateFn): string {
  if (w.kind === "backing_service") {
    return w.service_type ? t("Service · {type}", { type: w.service_type }) : t("Service");
  }
  if (w.kind === "app") return t("App");
  return t("System · {kind}", { kind: w.kind });
}

type WorkspaceEmails = Readonly<Record<string, string>>;

function WorkloadTable({ workloads, emails, completeInventory, pending, t }: {
  workloads: NodeWorkloadRow[];
  emails: WorkspaceEmails;
  completeInventory: boolean;
  pending: boolean;
  t: TranslateFn;
}) {
  const [sortKey, setSortKey] = useState<WorkloadMetric>("used_cpu_millicores");
  const rows = workloads.toSorted((a, b) => compareMetricDescending(a[sortKey], b[sortKey]));
  const label = t(completeInventory ? "Workloads on this node ({count})" : "Services on this node ({count})", {
    count: workloads.length,
  });

  if (!rows.length && !completeInventory) return null;

  return (
    <div className="node-detail-workloads" aria-busy={pending}>
      <div className="node-detail-k" style={{ marginBottom: 8 }}>{label}</div>
      {rows.length === 0 ? (
        <div className="faint">{t("No workloads scheduled here.")}</div>
      ) : (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
          <table className="tbl tbl-sub cluster-workloads-table">
            <thead>
              <tr>
                <th scope="col">{t("Workload")}</th>
                <th scope="col">{t("Type")}</th>
                <th scope="col">{t("User")}</th>
                <th scope="col" className="ta-r">{t("Pods")}</th>
                {WORKLOAD_METRICS.map(({ key, label }) => (
                  <th key={key} scope="col" className="ta-r" aria-sort={key === sortKey ? "descending" : undefined}>
                    <button type="button" className="cluster-workload-sort" onClick={() => setSortKey(key)}>
                      {t(label)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={JSON.stringify([w.namespace, w.kind, w.id])}>
                  <th scope="row" className="mono cluster-workload-name">
                    {w.name}
                    {w.kind !== "app" && w.kind !== "backing_service" && w.namespace && (
                      <span className="cluster-workload-namespace faint">{w.namespace}</span>
                    )}
                  </th>
                  <td>{workloadLabel(w, t)}</td>
                  <td className="mono">{(w.tenant_id && Object.hasOwn(emails, w.tenant_id) ? emails[w.tenant_id] : null) || "—"}</td>
                  <td className="ta-r mono">{w.pod_count}</td>
                  {WORKLOAD_METRICS.map(({ key, format }) => (
                    <td key={key} className="ta-r mono">
                      {w[key] == null ? <span className="faint" title={t("Unavailable")}>—</span> : (
                        <span title={w.partial?.[key] ? t("Partial measurement") : undefined}>
                          {w.partial?.[key] ? "≥ " : ""}
                          {format(Math.round(w[key] * 100) / 100)}
                        </span>
                      )}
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

function useNodeResources(name: string) {
  const [data, setData] = useState<NodeResourcesResponse>({ report: null, summary: null });
  const [status, setStatus] = useState({ pending: true, reportFailed: false, summaryFailed: false });
  const activeRequest = useRef<AbortController>(null);
  const load = useCallback(async (refreshSummary: boolean) => {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setStatus({ pending: true, reportFailed: false, summaryFailed: false });
    const query = new URLSearchParams({ node: name });
    if (refreshSummary) query.set("refresh_summary", "1");
    let result: NodeResourcesResponse | undefined;
    try {
      const response = await fetch(`/api/admin/cluster/node-resources?${query}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.ok) result = await response.json() as NodeResourcesResponse;
    } catch {
      // Keep any previous observations visible until a successful request.
    }
    if (activeRequest.current !== controller) return;
    activeRequest.current = null;
    if (result) {
      const { report, summary } = result;
      setData(previous => ({
        report: report ?? previous.report,
        summary: summary ?? previous.summary,
      }));
    }
    setStatus({
      pending: false,
      reportFailed: !result?.report,
      summaryFailed: refreshSummary && !result?.summary,
    });
  }, [name]);

  useEffect(() => {
    void load(false);
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [load]);

  return { ...data, ...status, refresh: () => void load(true) };
}

/** Node addresses and the workloads scheduled on it. */
const sections = ["Overview", "Network quality", "Protocol status", "Origin quality", "Workloads"] as const;
function NodeDetail({ node, emails, t, period, threshold }: { node: ClusterNode; emails: WorkspaceEmails; t: TranslateFn; period: WindowKey; threshold: string }) {
  const [section, setSection] = useState<typeof sections[number]>("Overview");
  const overview = section === "Overview";
  const resources = overview || section === "Workloads";
  const { locale } = useI18n();
  const { report, summary, pending, reportFailed, summaryFailed, refresh } = useNodeResources(node.name);
  const metrics = summary ?? node;
  const rows = nodeWorkloadRows((summary ?? node).workloads ?? [], report);
  const observed = report?.observed_at;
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
      <div className={styles.tabs} role="group" aria-label={t("Node details")}>
        {sections.map(item => <button key={item} type="button" aria-pressed={section === item} onClick={() => setSection(item)}>{t(item)}</button>)}
      </div>
      {!resources && <NetworkDetail node={node.name} initialPeriod={period} initialThreshold={threshold} section={section} />}
      {overview && <>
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

      </>}
      {resources && <>
      <div className="cluster-detail-resource-header">
        <div className="cluster-detail-usage">
          {nodeMetrics(metrics, t).map(({ label, ...metric }) => (
            <UsageCell key={label} label={label} t={t} {...metric} />
          ))}
        </div>
        <button type="button" className="btn sm" aria-disabled={pending} onClick={refresh}>
          {t(pending ? "Refreshing…" : "Refresh")}
        </button>
      </div>

      <div className="cluster-detail-resource-status faint" role="status">
        {observed && (
          <span>
            {t("Workload report time")}:{" "}
            <time dateTime={observed}>
              {new Date(observed).toLocaleString(locale, { dateStyle: "short", timeStyle: "medium" })}
            </time>
          </span>
        )}
        {summaryFailed && <span>{t("Unable to refresh node totals. Showing the previous readings.")}</span>}
        {reportFailed && (
          <span>{t(report
            ? "Unable to refresh workload usage. Showing the previous report."
            : "Unable to load all node workloads. Refresh to retry.")}</span>
        )}
      </div>
      <WorkloadTable workloads={rows} emails={emails} completeInventory={!!report} pending={pending} t={t} />
      </>}
    </div>
  );
}

export default function ClusterNodeTable({ nodes, emails }: { nodes: ClusterNode[]; emails: WorkspaceEmails }) {
  const t = useT();
  const [selectedName, setSelectedName] = useState<string>();
  const [period, setPeriod] = useState<WindowKey>("15m");
  const [threshold, setThreshold] = useState("5000");
  const [view, setView] = useState<"Overview" | "Network view" | "All columns">("Overview");
  const all = view === "All columns";
  const [compare, setCompare] = useState(false);
  const state = useNetworkReport(period, threshold);
  const readings = new Map(state.data?.nodes.map(n => [n.name, n.metrics]));
  const selected = nodes.find((node) => node.name === selectedName);

  return (
    <>
    <div className={styles.header}>
      <h2>{t("Network quality")}</h2>
      <NetworkControls state={state} period={period} changePeriod={setPeriod} threshold={threshold} changeThreshold={setThreshold} />
    </div>
    <NetworkSummary report={state.data} />
    <div className="panel">
    <div className="panel-h">
      <h3>{t("Cluster nodes")}</h3>
      <div className={styles.controls}>
        <div className={styles.segment}>
          {(["Overview", "Network view", "All columns"] as const).map(mode =>
            <button type="button" key={mode} aria-pressed={view === mode} onClick={() => setView(mode)}>{t(mode)}</button>)}
        </div>
        <button type="button" className="btn sm" onClick={() => setCompare(true)} aria-haspopup="dialog">{t("Compare peer networks")}</button>
      </div>
    </div>
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t("Cluster nodes")}>
      <table className={`tbl tbl-cluster ${all ? "" : styles.compact}`}>
        <thead>
          <tr>
            <th scope="col">{t("Node")}</th>
            <th scope="col">{t("Country / region")}</th>
            {all && <>
              <th scope="col" className="ta-r">{t("Service count")}</th>
              <th scope="col">{t("Role")}</th>
            </>}
            <th scope="col">{t("Status")}</th>
            {view !== "Network view" && <>
              <th scope="col">CPU</th>
              <th scope="col">{t("Memory")}</th>
              <th scope="col">{t("Disk")}</th>
            </>}
            <th scope="col" className="ta-r">{t("In / out")}</th>
            <th scope="col" className="ta-r">RTT P50</th>
            <th scope="col" className="ta-r">{t("TCP retransmissions")}</th>
            <th scope="col" className="ta-r">{t("Upload stalls")}</th>
          </tr>
        </thead>
        <tbody>
          {nodes.map((node) => (
            <tr key={node.name} className="record-row" onClick={(event) => {
              event.currentTarget.querySelector<HTMLButtonElement>(".cluster-node-trigger")?.focus({ preventScroll: true });
              setSelectedName(node.name);
            }}>
              <td>
                <button type="button" aria-haspopup="dialog" className="node-nm admin-record-trigger cluster-node-trigger" title={node.name}>
                  {node.name}
                </button>
              </td>
              <td className="cluster-region"><NodeRegion region={node.region} t={t} /></td>
              {all && <>
                <td className="ta-r">{node.workloads?.length ?? 0}</td>
                <td><NodeRoles node={node} t={t} /></td>
              </>}
              <td>
                <span className={`chip ${statusChipClass(node.status)}`}>{translateRuntimeStatus(t, node.status)}</span>
              </td>
              {view !== "Network view" && nodeMetrics(node, t).map(({ label, usagePct, requestPct }) => (
                <td key={label}>
                  {all ? <UsageCell t={t} usagePct={usagePct} requestPct={requestPct} detail="" /> : fmtPercent(usagePct)}
                </td>
              ))}
              <NetworkCells metrics={readings.get(node.name)} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </div>
    {compare && <DetailDialog title={t("Compare peer networks")} onDismiss={() => setCompare(false)} wide>
      <PeerComparison report={state.data} />
    </DetailDialog>}
    {selected && (
      <DetailDialog title={selected.name} onDismiss={() => setSelectedName(undefined)} wide className="cluster-node-dialog">
        <NodeDetail key={selected.name} node={selected} emails={emails} t={t} period={period} threshold={threshold} />
      </DetailDialog>
    )}
    </>
  );
}
