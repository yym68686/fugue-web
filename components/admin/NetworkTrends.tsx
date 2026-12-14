"use client";

import { useState } from "react";
import type { MetricKey, NetworkNode } from "@/lib/admin/cluster-network";
import { formatMetric } from "@/lib/admin/cluster-network";
import { useI18n } from "@/lib/i18n/client";
import { ReadingValue } from "./ClusterNetwork";
import styles from "./ClusterNetwork.module.css";

type Series = [MetricKey, string][];
const charts: [string, Series][] = [
  ["Public RTT and variation", [["rtt_ms","RTT"], ["jitter_ms","RTTVar"]]],
  ["TCP retransmissions", [["retransmission_ratio","TCP"]]],
  ["Transfer rates", [["upload_bytes_sec","Upload"], ["delivery_bytes_sec","Delivery"]]],
  ["Upload stalls", [["stall_ratio","Stalls"]]],
  ["Request body read", [["read_p50_ms","P50"], ["read_p95_ms","P95"], ["read_p99_ms","P99"]]],
  ["Interface bandwidth", [["inbound_bps","Inbound"], ["outbound_bps","Outbound"]]],
];
const colors = ["var(--accent-fg)", "var(--ok)", "var(--warn)"];

function Trend({ series, title, lines }: { series: NonNullable<NetworkNode["series"]>; title: string; lines: Series }) {
  const { t, locale } = useI18n();
  const [cursor, setCursor] = useState<number>();
  const last = series.findLastIndex(point => lines.some(([key]) => point.metrics[key] != null));
  const index = cursor ?? last;
  const active = series[index];
  const peak = Math.max(0, ...series.flatMap(point => lines.map(([key]) => point.metrics[key]?.value ?? 0)));
  const x = (i: number) => 5 + i * 390 / Math.max(1, series.length - 1);
  const y = (v: number) => 81 - 72 * v / (peak || 1);
  const label = (i: number) => series[i] && new Date(series[i].key).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return <figure className={styles.trend}>
    <figcaption><b>{t(title)}</b><span>{label(index)}</span></figcaption>
    <div className={styles.legend}>
      {lines.map(([key, name], i) => <span key={key}><i style={{ background: colors[i] }} />{t(name)} <strong><ReadingValue name={key} reading={active?.metrics[key]} /></strong></span>)}
    </div>
    {last < 0 ? <div className={styles.blank}>{t("No valid samples")}</div> :
      <div className={styles.plot} onPointerLeave={() => setCursor(undefined)}>
        <svg aria-hidden="true" viewBox="0 0 400 90" preserveAspectRatio="none">
          {[9, 45, 81].map(h => <line key={h} x1="0" y1={h} x2="400" y2={h} stroke="var(--line)" />)}
          <line x1={x(index)} x2={x(index)} y1="4" y2="85" stroke="var(--muted)" strokeDasharray="3 4" />
          {lines.map(([key], i) => {
            const path = series.map((point,j) => {
              const v = point.metrics[key]?.value;
              if (v == null) return "";
              return `${series[j-1]?.metrics[key] ? "L" : "M"} ${x(j)} ${y(v)}`;
            }).join(" ");
            return <g key={key}>
              <path d={path} stroke={colors[i]} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" fill="none" />
              {series.map((point,j) => {
                const v = point.metrics[key]?.value;
                return v == null ? null : <circle key={j} cx={x(j)} cy={y(v)} r={j===index ? 3.6 : 1.7} fill={colors[i]} />;
              })}
            </g>;
          })}
        </svg>
        <input aria-label={t(title)} type="range" min="0" max={series.length-1} value={index}
          aria-valuetext={`${label(index)} ${lines.map(([k,n]) => t(n)+" "+formatMetric(k,active?.metrics[k])).join(", ")}`}
          onPointerMove={event => {
            const rect = event.currentTarget.getBoundingClientRect();
            setCursor(Math.max(0, Math.min(series.length-1, Math.round((event.clientX - rect.left) / rect.width * (series.length-1)))));
          }}
          onChange={event => setCursor(Number(event.target.value))} />
      </div>}
    <div className={styles.axis}><span>{label(0)}</span><span>{label(series.length-1)}</span></div>
  </figure>;
}

export function NetworkTrends({ node }: { node: NetworkNode }) {
  return <div className={styles.charts}>{charts.map(([title, lines]) =>
    <Trend key={title} title={title} lines={lines} series={node.series ?? []} />)}</div>;
}
