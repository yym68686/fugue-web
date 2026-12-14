"use client";

import { useEffect, useState } from "react";
import Refresh from "reicon-react/icons/Refresh";
import { useI18n, useT } from "@/lib/i18n/client";
import { formatMetric, windows, type Metrics, type MetricKey, type NetworkReport, type Reading, type WindowKey } from "@/lib/admin/cluster-network";
import styles from "./ClusterNetwork.module.css";

export function useNetworkReport(period: WindowKey, threshold: string, node?: string) {
  const query = new URLSearchParams({ window: period, stall_ms: threshold });
  if (node) query.set("node", node);
  const key = query.toString();
  const [snapshot, setSnapshot] = useState<{ key: string; data?: NetworkReport; failed?: boolean; pending: boolean }>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(previous => ({ key, data: previous?.key === key ? previous.data : undefined, pending: true }));
    async function load() {
      try {
        const res = await fetch(`/api/admin/cluster/network?${key}`, { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw new Error("network");
        const data: NetworkReport = await res.json();
        if (!controller.signal.aborted) setSnapshot({ key, data, pending: false });
      } catch {
        if (!controller.signal.aborted) setSnapshot(previous => ({ key, data: previous?.data, failed: true, pending: false }));
      }
    }
    void load();
    return () => controller.abort();
  }, [key, version]);
  return {
    data: snapshot?.key === key ? snapshot.data : undefined,
    pending: snapshot?.key !== key || snapshot.pending,
    failed: snapshot?.key === key && snapshot.failed,
    refresh: () => setVersion(current => current + 1),
  };
}

export function ReadingValue({ name, reading, caption = false, nodes }: { name: MetricKey; reading?: Reading; caption?: boolean; nodes?: number }) {
  const { t, locale } = useI18n();
  const value = formatMetric(name, reading);
  if (value === "—" || !reading) return <span className="faint" title={t("No valid samples")}>—</span>;
  const when = new Date(reading.observed_at);
  const showDate = when.toDateString() !== new Date().toDateString();
  const samples = nodes == null
    ? t("{count} samples", { count: reading.samples })
    : t("{count} / {total} nodes", { count: reading.samples, total: nodes });
  const info = `${samples} · ${when.toLocaleString(locale)}`;
  return <>
    <span className={styles.value} title={info}>{value}</span>
    {caption && <small className={styles.caption} title={info}>{samples} · <time dateTime={reading.observed_at}>{when.toLocaleString(locale, { ...(showDate ? { month: "short", day: "numeric" } as const : {}), hour: "2-digit", minute: "2-digit" })}</time></small>}
  </>;
}

const kpis = [
  ["rtt_ms", "Public RTT P50"], ["retransmission_ratio", "TCP retransmissions"],
  ["stall_ratio", "Upload stalls"], ["outbound_bps", "Outbound bandwidth"],
] as const;

export function NetworkSummary({ report }: { report?: NetworkReport }) {
  const t = useT();
  return <div className={`kpi-row kpi-row-four ${styles.summary}`}>
    {kpis.map(([key, label]) => <div key={key} className="kpi">
      <div className="k">{t(label)}</div>
      <div className="v"><ReadingValue name={key} reading={report?.summary[key]} nodes={key === "outbound_bps" ? report?.nodes.length : undefined} caption /></div>
    </div>)}
  </div>;
}

export function NetworkCells({ metrics }: { metrics?: Metrics }) {
  return <>
    <td className="ta-r mono"><ReadingValue name="inbound_bps" reading={metrics?.inbound_bps} /> / <ReadingValue name="outbound_bps" reading={metrics?.outbound_bps} /></td>
    {kpis.slice(0,3).map(([key]) => <td key={key} className="ta-r mono"><ReadingValue name={key} reading={metrics?.[key]} /></td>)}
  </>;
}

export function NetworkControls({ state, period, changePeriod, threshold, changeThreshold }: {
  state: ReturnType<typeof useNetworkReport>;
  period: WindowKey; changePeriod: (value: WindowKey) => void;
  threshold: string; changeThreshold: (value: string) => void;
}) {
  const { t, locale } = useI18n();
  const { data, failed, pending, refresh } = state;
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [data]);
  const minutes = data ? Math.floor((now - Date.parse(data.generated_at)) / 60_000) : 0;
  const unavailable = data?.unavailable ?? [];
  const sources: Record<string,string> = { mesh: "Edge to cluster service RTT P50", tcp: "Public TCP", peers: "Peer networks", requests: "Requests", interfaces: "Interfaces", bandwidth_history: "Bandwidth history" };
  const missing = unavailable.filter(key => !key.endsWith("_limited"));
  return <div className={styles.tools}>
    <div className={styles.controls}>
      <div className={styles.segment} role="group" aria-label={t("Observation window")}>
        {windows.map(key => <button key={key} type="button" aria-pressed={period === key} onClick={() => changePeriod(key)}>{key}</button>)}
      </div>
      <label className={styles.threshold}>{t("Stall threshold")}
        <select value={threshold} onChange={event => changeThreshold(event.target.value)}>
          {[1, 2, 5, 10, 15].map(seconds => <option key={seconds} value={seconds * 1000}>&gt; {seconds} s</option>)}
        </select>
      </label>
      <button type="button" className="btn sm" aria-label={t("Refresh network")} title={t("Refresh network")} onClick={refresh} disabled={pending}><Refresh size={15} /></button>
    </div>
    <div className={styles.meta} aria-live="polite">
      {pending ? t("Loading network…") : failed ? t(data ? "Refresh failed. Previous network readings shown." : "Network observations unavailable.") :
        data && <time dateTime={data.generated_at} title={new Date(data.generated_at).toLocaleString(locale)}>
          {t("Updated at {time}", { time: new Date(data.generated_at).toLocaleTimeString(locale) })}
          {minutes >= 1 && ` · ${t("{count}m ago", { count: minutes })}`}
        </time>}
      {missing.length > 0 && <span>{t("Unavailable · {sources}", { sources: missing.map(key => t(sources[key] ?? key)).join(", ") })}</span>}
      {unavailable.includes("requests_limited") && <span>{t("Window exceeds default request retention")}</span>}
      {unavailable.includes("tcp_limited") && <span>{t("TCP history limited to recent samples")}</span>}
    </div>
  </div>;
}
