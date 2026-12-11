import { useId, useState } from "react";
import NodeRegion from "@/components/admin/NodeRegion";
import { WORKLOAD_METRICS, compareMetricDescending, type WorkloadMetric } from "@/lib/admin/workload-resources";
import { fmtBytes, fmtDate, fmtMillicores } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { translateRuntimeStatus } from "@/lib/i18n/status";
import { nodeHealth, type NodeView, type ServerView } from "@/lib/servers/model";
import RuntimeAccessEditor, { PublicPrice } from "./RuntimeAccessEditor";

function formatMeasurement(value: number | undefined, format: (value: number) => string) {
  return value == null || !Number.isFinite(value) ? "—" : format(value);
}

function ResourceTable({ node }: { node: NodeView }) {
  const t = useT();
  const cpu = node.cpu;
  const memory = node.memory;
  const disk = node.ephemeral_storage;
  const rows = [
    ["CPU", fmtMillicores, [cpu?.capacity_millicores, cpu?.used_millicores, cpu?.requested_millicores, cpu?.schedulable_free_millicores]],
    ["Memory", fmtBytes, [memory?.capacity_bytes, memory?.used_bytes, memory?.requested_bytes, memory?.schedulable_free_bytes]],
    ["Disk", fmtBytes, [disk?.capacity_bytes, disk?.used_bytes, disk?.requested_bytes, disk?.schedulable_free_bytes]],
  ] as const;
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t("Resource")}>
      <table className="tbl tbl-sub server-detail-table">
        <thead><tr>
          {["Resource", "Capacity", "Used", "Requested", "Schedulable free"].map((label) => (
            <th key={label} scope="col">{t(label)}</th>
          ))}
        </tr></thead>
        <tbody>{rows.map(([label, format, metrics]) => (
          <tr key={label}>
            <th scope="row">{t(label)}</th>
            {metrics.map((metric, index) => <td className="mono" key={index}>{formatMeasurement(metric, format)}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function ServerWorkloads({ workloads }: { workloads: NodeView["workloads"] }) {
  const t = useT();
  const [sort, setSort] = useState<WorkloadMetric>("used_cpu_millicores");
  if (!workloads) return <p className="wb-alert">{t("Workload inventory is unavailable.")}</p>;
  if (!workloads.length) return <p className="empty">{t("No workloads on this server.")}</p>;
  const rows = workloads.toSorted((a, b) => compareMetricDescending(a[sort], b[sort]));
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t("Workloads on this server")}>
      <table className="tbl tbl-sub cluster-workloads-table server-detail-table">
        <thead><tr>
          <th scope="col">{t("Workload")}</th>
          <th scope="col">{t("Type")}</th>
          <th scope="col" className="ta-r">{t("Pods")}</th>
          {WORKLOAD_METRICS.map(({ key, label }) => (
            <th key={key} scope="col" className="ta-r" aria-sort={sort === key ? "descending" : undefined}>
              <button type="button" className="cluster-workload-sort" onClick={() => setSort(key)}>{t(label)}</button>
            </th>
          ))}
        </tr></thead>
        <tbody>{rows.map((workload) => (
          <tr key={JSON.stringify([workload.namespace, workload.kind, workload.id])}>
            <th scope="row" className="mono">{workload.name}</th>
            <td>{workload.kind === "app" ? t("App") : workload.kind === "backing_service" ? (
              workload.service_type ? t("Service · {type}", { type: workload.service_type }) : t("Service")
            ) : workload.kind}</td>
            <td className="ta-r mono" title={workload.pods?.map((pod) => `${pod.name} (${pod.phase || "—"})`).join(", ")}>
              {workload.pod_count}
            </td>
            {WORKLOAD_METRICS.map(({ key, format }) => (
              <td key={key} className="ta-r mono" title={workload[key] == null ? t("Not measured") : undefined}>
                {formatMeasurement(workload[key], format)}
              </td>
            ))}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function ServerOverview({ server, region, now }: { server: ServerView; region?: string; now: number }) {
  const t = useT();
  const { runtime, node } = server;
  const facts = [
    ["Owner workspace", runtime.owned ? t("Your workspace") : runtime.tenant_id],
    ["Country / region", <NodeRegion key="region" region={region} t={t} />],
    ["Location", [...new Set([runtime.location, node?.region, node?.zone])].filter((value) => value && value !== region).join(" · ")],
    ["Runtime status", translateRuntimeStatus(t, runtime.status)],
    ["Public IP", node?.public_ip || node?.external_ip || runtime.endpoint],
    ["Internal IP", node?.internal_ip],
    ["Runtime", runtime.id],
    ["Node", runtime.cluster_node_name],
    ["OS", node?.os_image],
    ["Kubelet", node?.kubelet_version],
    ["Roles", node?.roles?.length ? <span className="cluster-role-chips" key="roles">
      {node.roles.map((role) => (
        <span key={role} className="chip cluster-role-chip idle">
          {t(role === "control-plane" || role === "master" ? "Control plane" : role === "app-runtime" || role === "app_runtime" ? "App runtime" : role === "edge" ? "Edge" : role === "dns" ? "DNS" : role)}
        </span>
      ))}
    </span> : null],
    ["Joined", fmtDate(runtime.created_at)],
    ["Last heartbeat", fmtDate(runtime.last_heartbeat_at || runtime.last_seen_at)],
    ["Last observation", fmtDate(node?.observed_at)],
  ] as const;
  return (
    <div className="server-overview">
      {!node && <p className="wb-alert">{t(
        runtime.cluster_scope === "internal" && !server.capabilities.scope
          ? "Individual internal-node measurements are restricted to platform admins."
          : "Node health and resource measurements are unavailable.",
      )}</p>}
      {node && nodeHealth(node, now) === "unknown" && (
        <p className="wb-alert">{t("Measurements may be stale. Refresh before making placement decisions.")}</p>
      )}
      {node && <ResourceTable node={node} />}
      <dl className="server-facts">
        {facts.filter(([, value]) => value && value !== "—").map(([label, value]) => (
          <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>
        ))}
        {runtime.sharing === "public" && !runtime.owned && (
          <div><dt>{t("Public pricing")}</dt><dd><PublicPrice offer={runtime.public_offer} /></dd></div>
        )}
      </dl>
      {node && (
        <section>
          <h4>{t("Node conditions")}</h4>
          {node.conditions && Object.keys(node.conditions).length ? (
            <ul className="server-conditions">
              {Object.entries(node.conditions).map(([name, condition]) => (
                <li key={name}>
                  <strong>{t(name)} · {t(condition.status || "Unknown")}</strong>
                  {(condition.reason || condition.message) && (
                    <span>{[condition.reason, condition.message].filter(Boolean).join(" · ")}</span>
                  )}
                  {condition.last_transition_at && <small>{fmtDate(condition.last_transition_at)}</small>}
                </li>
              ))}
            </ul>
          ) : <p className="faint">{t("Node conditions are unavailable.")}</p>}
        </section>
      )}
    </div>
  );
}

export default function ServerDetails({ server, region, now }: { server: ServerView; region?: string; now: number }) {
  const t = useT();
  const id = useId();
  const tabs = server.runtime.owned ? ["Overview", "Workloads", "Server access"] : ["Overview", "Workloads"];
  const [active, setActive] = useState(0);
  const [accessOpened, setAccessOpened] = useState(false);
  function select(index: number) {
    setActive(index);
    if (index === 2) setAccessOpened(true);
  }
  return (
    <>
      <div className="tabs workbench-tabs server-detail-tabs" role="tablist" aria-label={t("Server inventory")} onKeyDown={(event) => {
        const target = event.key === "ArrowRight" ? (active + 1) % tabs.length
          : event.key === "ArrowLeft" ? (active + tabs.length - 1) % tabs.length
          : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
        if (target < 0) return;
        event.preventDefault();
        select(target);
        event.currentTarget.querySelectorAll("button")[target]?.focus();
      }}>
        {tabs.map((label, index) => (
          <button key={label} type="button" role="tab" id={`${id}-tab-${index}`}
            aria-controls={`${id}-panel-${index}`} aria-selected={index === active}
            tabIndex={index === active ? 0 : -1} className={index === active ? "tab active" : "tab"}
            onClick={() => select(index)}>{t(label)}</button>
        ))}
      </div>
      {tabs.map((label, index) => (
        <div key={label} className="server-detail-tabpanel" role="tabpanel" id={`${id}-panel-${index}`}
          aria-labelledby={`${id}-tab-${index}`} tabIndex={0} hidden={active !== index}>
          {index === 0 && <ServerOverview server={server} region={region} now={now} />}
          {index === 1 && <ServerWorkloads workloads={server.node?.workloads} />}
          {index === 2 && accessOpened && <RuntimeAccessEditor server={server} />}
        </div>
      ))}
    </>
  );
}
