"use client";

import { useState } from "react";
import { useI18n, useT } from "@/lib/i18n/client";
import type { NetworkReport, NetworkNode, MetricKey, WindowKey } from "@/lib/admin/cluster-network";
import { NetworkControls, ReadingValue, useNetworkReport } from "./ClusterNetwork";
import { NetworkTrends } from "./NetworkTrends";
import styles from "./ClusterNetwork.module.css";

type Rows = [MetricKey, string][];
const publicMetrics: Rows = [
  ["rtt_ms", "Public RTT P50"], ["jitter_ms", "RTT variation P50"], ["retransmission_ratio", "TCP retransmissions"],
  ["delivery_bytes_sec", "Delivery P50"], ["upload_bytes_sec", "Upload P50"], ["stall_ratio", "Upload stalls"],
  ["public_queue_bytes", "Unsent public data"], ["rto_count", "RTO on active sockets"], ["tcp_connections", "Front TCP connections"],
  ["read_p50_ms","Read P50"], ["read_p95_ms","Read P95"], ["read_p99_ms","Read P99"],
  ["gap_p95_ms","Longest read gap P95"], ["write_p95_ms","Longest write P95"], ["incomplete_ratio","Incomplete uploads"],
  ["cancel_ratio","Downstream interruptions"], ["slow_uploads","Slow uploads"], ["slow_downloads","Slow responses"],
];
const originMetrics: Rows = [
  ["internal_rtt_ms","Front to Worker RTT"], ["internal_queue_bytes","Unsent to Worker"], ["dispatch_p95_ms","Dispatch P95"],
  ["file_p95_ms","Disk write P95"], ["rejected_ratio","Capacity rejections"], ["connect_failure_ratio","Connect failures"],
  ["dns_p95_ms","Origin DNS P95"], ["connect_p95_ms","Origin connect P95"], ["origin_write_p95_ms","Origin write P95"],
  ["origin_wait_p95_ms","Origin response wait P95"], ["origin_ttfb_p95_ms","Origin TTFB P95"], ["failure_ratio","HTTP 5xx"],
];
const interfaceMetrics: Rows = [
  ["inbound_bps","Inbound"], ["outbound_bps","Outbound"], ["utilization_ratio","Bandwidth utilization"],
  ["today_rx_bytes","Received today · UTC"], ["today_tx_bytes","Sent today · UTC"], ["month_bytes","This month · UTC"],
  ["errors","Interface errors"], ["drops","Dropped packets"], ["mesh_rtt_ms","Edge to cluster service RTT P50"],
];

function MetricsList({ node, rows }: { node: NetworkNode; rows: Rows }) {
  const t = useT();
  return <dl className={styles.facts}>
    {rows.filter(([key]) => key !== "utilization_ratio" || node.metrics[key] != null).map(([key,label]) => <div key={key}><dt>{t(label)}</dt><dd><ReadingValue name={key} reading={node.metrics[key]} caption /></dd></div>)}
  </dl>;
}

export function PeerComparison({ report }: { report?: NetworkReport }) {
  const t = useT();
  const rows = (report?.nodes ?? []).flatMap(node => (node.peers ?? []).map(peer => ({ ...peer, name: node.name })))
    .sort((a,b) => a.network.localeCompare(b.network) || b.connections-a.connections);
  return <div className={styles.detail}>
    <p className={styles.meta}>{t("Peer ASNs may represent proxy exits. Coverage uses distinct observed connections on each node.")}</p>
    {!rows.length ? <div className="empty">{t("No classified peer samples")}</div> :
      <div className="table-scroll" role="region" tabIndex={0} aria-label={t("Peer networks")}>
        <table className="tbl tbl-sub"><thead><tr>
          {["Peer network", "Region", "Node", "Connections", "Coverage", "RTT P50", "TCP retransmissions", "Delivery P50"].map(k => <th key={k} scope="col">{t(k)}</th>)}
        </tr></thead><tbody>{rows.map(row => <tr key={JSON.stringify([row.network,row.region,row.name])}>
          <th scope="row">{row.network}</th><td>{row.region || "—"}</td><td>{row.name}</td>
          <td>{row.connections} / {row.total}</td><td>{row.total ? `${(100 * row.connections / row.total).toFixed(1)}%` : "—"}</td>
          {(["rtt_ms","retransmission_ratio","delivery_bytes_sec"] as const).map(k => <td key={k}><ReadingValue name={k} reading={row.metrics[k]} /></td>)}
        </tr>)}</tbody></table>
      </div>}
  </div>;
}

const sizeBands = ["< 128 KiB","128 KiB – 1 MiB","1 – 4 MiB","4 – 8 MiB","≥ 8 MiB"];

function SizeTable({ node, threshold }: { node: NetworkNode; threshold: string }) {
  const t = useT();
  const seconds = Number(threshold)/1000;
  return <>
    <h3>{t("Uploads by body size")}</h3>
    <div className="table-scroll" role="region" tabIndex={0} aria-label={t("Uploads by body size")}>
      <table className="tbl tbl-sub">
        <thead><tr>{["Body size","Samples","Read P50","Read P95","Longest read gap P95","Upload stalls","< 1 s",seconds === 1 ? "1 s" : `1 – ${seconds} s`,`> ${seconds} s, < 30 s`,"≥ 30 s"].map(k => <th key={k} scope="col">{t(k)}</th>)}</tr></thead>
        <tbody>{sizeBands.map((label,i) => {
          const band = node.sizes?.find(b => b.key === String(i));
          return <tr key={label}>
            <th scope="row">{label}</th><td>{band?.metrics.stall_ratio?.samples ?? "—"}</td>
            {(["read_p50_ms","read_p95_ms","gap_p95_ms","stall_ratio"] as const).map(k => <td key={k}><ReadingValue name={k} reading={band?.metrics[k]} /></td>)}
            {[0,1,2,3].map(index => <td key={index}>{band?.stalls?.[index] ?? "—"}</td>)}
          </tr>;
        })}</tbody>
      </table>
    </div>
  </>;
}

const protocolRows: Rows = [
  ["share","Request share"], ["handshake_ratio","Probe handshake success"], ["connection_failure_ratio","Probe failures"],
  ["rtt_ms","Probe RTT"], ["upload_bytes_sec","Upload P50"], ["stall_ratio","Upload stalls"], ["failure_ratio","HTTP 5xx"], ["active_connections","Active connections"],
  ["listener_active_requests","Active ingress requests"], ["listener_responses","Responses since listener start"],
  ["listener_forward_errors","Forward errors since listener start"],
];

function ProtocolTable({ node }: { node: NetworkNode }) {
  const { t, locale } = useI18n();
  const protocols = ["h2","h3"].map(k => node.protocols?.find(p => p.protocol === k));
  const statuses = [["configured","Configured"], ["ready","Ready listener pod"], ["listening","Listener confirmed"], ["reachable","Public address handshake"], ["alt_svc","Advertises HTTP/3 via Alt-Svc"]] as const;
  return <>
    <p className={styles.meta}>{t("Handshake and RTT reflect a single control plane probe. Worker protocol counts may omit traffic forwarded by a separate QUIC listener.")}</p>
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t("Protocol status")}>
      <table className="tbl tbl-sub"><thead><tr><th scope="col">{t("Observation")}</th><th scope="col">HTTP/2</th><th scope="col">HTTP/3</th></tr></thead>
        <tbody>
          <tr><th scope="row">{t("Probe host")}</th>{protocols.map((p,i) => <td key={i}>{p?.probe_host ?? "—"}</td>)}</tr>
          {statuses.map(([key,label]) => <tr key={key}><th scope="row">{t(label)}</th>{protocols.map((p,i) => <td key={i}>
            {p?.[key] == null ? "—" : <span className={`chip ${p[key] ? "ok" : key === "reachable" ? "err" : "idle"}`}>{t(p[key] ? "Yes" : "No")}</span>}
          </td>)}</tr>)}
          <tr><th scope="row">{t("Observed requests")}</th>{protocols.map((p,i) => <td key={i}>{p?.requests ?? "—"}</td>)}</tr>
          {protocolRows.map(([key,label]) => <tr key={key}><th scope="row">{t(label)}</th>{protocols.map((p,i) => <td key={i}>
            <ReadingValue name={key} reading={p?.metrics[key]} caption />
          </td>)}</tr>)}
          <tr><th scope="row">{t("Last observed")}</th>{protocols.map((p,i) => <td key={i}>{p?.observed_at ? new Date(p.observed_at).toLocaleString(locale) : "—"}</td>)}</tr>
        </tbody>
      </table>
    </div>
  </>;
}

const causes = {
  dispatch:"Dispatch queue", disk:"Disk writes", origin_wait:"Origin response wait", origin_connect:"Origin connection",
  origin_write:"Origin request write", response_write:"Response write", read_gap:"Upload pause", internal:"Internal forwarding",
  shared_flow:"Possible flow control", unknown:"Unconfirmed",
};

function SlowRequests({ node, threshold }: { node: NetworkNode; threshold: string }) {
  const t = useT();
  const [key, setKey] = useState<string>();
  const groups = node.slow ?? [];
  const selected = groups.find(g => g.cause === key) ?? groups[0];
  const total = groups.reduce((sum,g) => sum + g.count,0);
  return <>
    <h3>{t("Slow requests over {seconds} s", { seconds: Number(threshold)/1000 })}</h3>
    {selected ? <>
      <div className={styles.causes}>
        {groups.map(group => <button type="button" key={group.cause} aria-pressed={group === selected} onClick={() => setKey(group.cause)}>
          {t(causes[group.cause])} <span>{group.count} · {(100*group.count/total).toFixed(1)}%</span>
        </button>)}
      </div>
      <p className={styles.meta}>{t(selected.cause==="unknown" ? "Low confidence · No measured stage explains half of the duration." : "Moderate confidence · The longest measured stage took at least 1 s and half of the request duration.")} {selected.cause==="read_gap" && t("A pause alone cannot distinguish congestion from connection flow control.")}</p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label={t("Slow request samples")}>
        <table className="tbl tbl-sub"><thead><tr>
          {["Hashed ID","Total","Read","Gap","Write","Queue","Disk","Origin connect","Origin write","Origin wait"].map(k => <th key={k} scope="col">{t(k)}</th>)}
        </tr></thead><tbody>{selected.examples.map((e,i) => <tr key={i}>
          <th scope="row" className="mono">{e.id}</th>
          {[e.duration_ms,e.read_ms,e.gap_ms,e.write_ms,e.dispatch_ms,e.file_ms,e.connect_ms,e.origin_write_ms,e.origin_wait_ms].map((v,j) => <td key={j}>{v == null ? "—" : `${v} ms`}</td>)}
        </tr>)}</tbody></table>
      </div>
    </> : <p className={styles.meta}>{t("No slow request samples")}</p>}
  </>;
}

export function NetworkDetail({ node, section, initialPeriod, initialThreshold }: {
  node: string; section: string; initialPeriod: WindowKey; initialThreshold: string;
}) {
  const {t,locale} = useI18n();
  const [period, setPeriod] = useState(initialPeriod);
  const [threshold, setThreshold] = useState(initialThreshold);
  const state = useNetworkReport(period,threshold,node);
  const detail = state.data?.nodes[0];
  return <div className={styles.detail}>
    <NetworkControls state={state} period={period} threshold={threshold} changePeriod={setPeriod} changeThreshold={setThreshold} />
    {detail?.requests_since && <p className={styles.meta}>{t("First request in window · {time}", { time: new Date(detail.requests_since).toLocaleString(locale) })}</p>}
    {detail && (section === "Protocol status" ? <ProtocolTable node={detail} /> :
      section === "Origin quality" ? <>
        <p className={styles.meta}>{t("Origin response wait includes service processing.")}</p>
        <MetricsList node={detail} rows={originMetrics} />
        <SlowRequests node={detail} threshold={threshold} />
      </> : <>
        <NetworkTrends node={detail} />
        <h3>{t("Public traffic")}</h3>
        <MetricsList node={detail} rows={publicMetrics} />
        {detail.metrics.cancel_ratio && <p className={styles.meta}>{t("The Edge records an interruption if the client disconnects or a proxy times out. This can happen after response headers are sent.")}</p>}
        <SizeTable node={detail} threshold={threshold} />
        <h3>{t("Interfaces")} {detail.interface && <span className={styles.meta}>{detail.interface}</span>}</h3>
        <MetricsList node={detail} rows={interfaceMetrics} />
        <SlowRequests node={detail} threshold={threshold} />
      </>)}
  </div>;
}
