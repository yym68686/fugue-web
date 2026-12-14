"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { ServiceRow } from "@/app/admin/services/page";
import NodeRegion from "@/components/admin/NodeRegion";
import CopyValue from "@/components/ui/CopyValue";
import Icon from "@/components/ui/Icon";
import { DetailButton, DetailDialog } from "@/components/ui/DetailDialog";
import { SourceSyncStatus } from "@/components/workbench/SourceSyncStatus";
import { compareMetricDescending, WORKLOAD_METRICS, type WorkloadMetric } from "@/lib/admin/workload-resources";
import { appRuntimeIndicator, observedFailureSummary } from "@/lib/fugue/observed-status";
import { useObservedStatusNow } from "@/lib/fugue/use-observed-status-now";
import { useT } from "@/lib/i18n/client";
import { translateRuntimeStatus } from "@/lib/i18n/status";
import type { TranslateFn } from "@/lib/i18n/translate";

const SOURCE_LABELS = new Map([
  ["git", "Git"], ["github", "GitHub"], ["github-public", "GitHub"], ["github-private", "GitHub"], ["github-repo", "GitHub"],
  ["image", "Container image"], ["docker-image", "Container image"], ["upload", "Upload"],
  ["dockerfile", "Dockerfile"], ["buildpacks", "Buildpacks"], ["buildpack", "Buildpacks"],
  ["compose", "Compose"], ["nixpacks", "Nixpacks"],
]);

const DB_STATUS_TONES: Readonly<Record<string, string>> = {
  active: "ok", error: "err", failed: "err", suspending: "run", resuming: "run", suspended: "idle",
};
const INACTIVE = new Set(["disabled", "stopped", "paused", "pausing", "paused_for_billing", "pausing_for_access", "paused_for_access", "suspended", "suspending", "deleting"]);
const KIND_LABELS = { app: "App", backing_service: "Database" } as const;
const EMPTY = { status: "", user: "", node: "", kind: "", stack: "" };
type Filters = typeof EMPTY;

function indicator(row: ServiceRow, now: number) {
  if (row.kind === "backing_service") {
    const label = row.phase?.trim().toLowerCase() || "unknown";
    return { label, tone: Object.hasOwn(DB_STATUS_TONES, label) ? DB_STATUS_TONES[label] : "warn" };
  }
  return appRuntimeIndicator({ spec: row.spec, status: row.storedStatus, observed_status: row.observedStatus }, now);
}

function keyOf(row: ServiceRow) {
  return `${row.kind}:${row.id}`;
}

function sourceLabel(type: string | undefined, t: TranslateFn) {
  return type ? t(SOURCE_LABELS.get(type.toLowerCase()) ?? type) : "—";
}

function Status({ state, t }: { state: ReturnType<typeof indicator>; t: TranslateFn }) {
  return <span className={`chip cluster-role-chip ${state.tone}`}>{translateRuntimeStatus(t, state.label)}</span>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

function ServiceDetail({ row, state, now, t }: {
  row: ServiceRow; state: ReturnType<typeof indicator>; now: number; t: TranslateFn;
}) {
  const failure = row.kind === "app"
    ? observedFailureSummary({ status: row.storedStatus, observed_status: row.observedStatus })
    : row.runtimeMessage;
  const ready = row.kind === "app" ? row.observedStatus?.ready_replicas : row.ready;
  const desired = row.kind === "app" ? (row.observedStatus?.desired_replicas ?? row.spec?.replicas) : row.desired;

  return (
    <div className="service-detail">
      <div className="cluster-role-chips">
        <span className="chip cluster-role-chip idle">{t(KIND_LABELS[row.kind])}</span>
        <Status state={state} t={t} />
      </div>
      {failure && <div className={`wb-alert ${state.tone === "err" ? "err" : ""}`}>
        <strong>{t(row.kind === "app" ? "Last failure" : "Runtime status")}</strong>
        <div>{failure}</div>
      </div>}
      <dl className="service-detail-fields">
        <Field label={t("User")}><span className="mono">{row.ownerEmail || "—"}</span></Field>
        <Field label={t("Replicas")}><span className="mono">{ready ?? "—"} / {desired ?? "—"}</span></Field>
        {row.kind === "app" && row.spec?.replicas != null && row.spec.replicas !== desired &&
          <Field label={t("Configured replicas")}><span className="mono">{row.spec.replicas}</span></Field>}
        <Field label={t("Nodes")}>
          {row.placements.length ? <ul className="service-detail-nodes">
            {row.placements.map((node) => (
              <li key={node.name}><span className="mono">{node.name}</span><NodeRegion region={node.region} t={t} /></li>
            ))}
          </ul> : "—"}
        </Field>
        {row.kind === "app" ? <>
          <Field label={t("Deploy method")}>{sourceLabel(row.sourceType, t)}</Field>
          {row.source && <Field label={t("Source")}><span className="mono">{row.source}</span></Field>}
          {row.routeUrl && <Field label={t("URL")}>
            <a className="service-detail-link mono" href={row.routeUrl} target="_blank" rel="noreferrer">{row.routeUrl}</a>
          </Field>}
          {!!row.stack.length && <Field label={t("Tech stack")}><span className="cluster-role-chips">
            {row.stack.map((stack) => <span className="chip cluster-role-chip idle" key={stack}>{stack}</span>)}
          </span></Field>}
        </> : <Field label={t("Database engine")}>{row.engine || "—"}</Field>}
        <Field label={t("Service ID")}><CopyValue value={row.id} label={t("Service ID")} /></Field>
      </dl>
      {row.kind === "app" && <SourceSyncStatus app={{
        origin_source: row.originSource,
        build_source: row.buildSource,
        spec: row.spec,
        status: row.sync ? { source_sync: row.sync } : undefined,
        stored_status: row.storedStatus,
      }} now={now} />}
    </div>
  );
}

function FilterField({ label, value, choices, onChange }: {
  label: string; value: string; choices: [string, string][]; onChange: (value: string) => void;
}) {
  return <label className="service-filter-control">
    <span>{label}</span>
    <select className="input" value={value} onChange={event => onChange(event.target.value)}>
      {choices.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </label>;
}

export default function ServicesTable({ rows, errors, inventoryAvailable, initialObservedNow }: {
  rows: ServiceRow[]; errors: string[]; inventoryAvailable: boolean; initialObservedNow: number;
}) {
  const t = useT();
  const now = useObservedStatusNow(initialObservedNow);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [sort, setSort] = useState<WorkloadMetric>();
  const [selectedKey, setSelectedKey] = useState<string>();
  const summary = useMemo(() => {
    const sorted = rows.toSorted((a, b) => a.name.localeCompare(b.name) || keyOf(a).localeCompare(keyOf(b)));
    const states = new Map(sorted.map(row => [keyOf(row), indicator(row, now)]));
    const health = (row: ServiceRow) => states.get(keyOf(row))!;
    return {
      rows: sorted, states,
      running: sorted.filter(row => health(row).tone === "ok").length,
      issues: sorted.filter(row => isIssue(health(row))).length,
    };
  }, [rows, now]);

  const options = useMemo(() => {
    const unique = (values: (string | undefined)[]) => [...new Set(values.filter((value): value is string => !!value))].sort();
    return {
      users: unique(rows.map(row => row.ownerEmail)),
      nodes: unique(rows.flatMap(row => row.placements.map(node => node.name))),
      stacks: unique(rows.flatMap(row => row.kind === "app" ? row.stack : [])),
    };
  }, [rows]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = summary.rows.filter(row => {
      const state = summary.states.get(keyOf(row))!;
      return (!filters.status || (filters.status === "running" ? state.tone === "ok" : isIssue(state))) &&
        (!filters.user || row.ownerEmail === filters.user) &&
        (!filters.kind || row.kind === filters.kind) &&
        (!filters.node || row.placements.some(node => node.name === filters.node)) &&
        (!filters.stack || (row.kind === "app" && row.stack.includes(filters.stack))) &&
        (!needle || [row.name, row.ownerEmail, ...row.placements.map(node => node.name),
          ...(row.kind === "app" ? [row.source, row.sourceType, ...row.stack] : [row.engine]),
        ].some(value => value?.toLowerCase().includes(needle)));
    });
    if (sort) filtered.sort((a, b) => compareMetricDescending(a.resources[sort], b.resources[sort]));
    return filtered;
  }, [summary, query, filters, sort]);

  const selected = rows.find(row => keyOf(row) === selectedKey);
  const activeCount = Object.values(filters).filter(Boolean).length;
  const updateFilter = (key: keyof Filters) => (value: string) => setFilters(current => ({ ...current, [key]: value }));
  const asChoices = (placeholder: string, values: string[]): [string, string][] => [["", t(placeholder)], ...values.map((value): [string, string] => [value, value])];
  const title = t("Deployed services");

  return (
    <>
      <div className="phead">
        <div>
          <h1>{t("All services")}</h1>
          {inventoryAvailable && <div className="meta">
            <span><span aria-hidden="true" className={`dot ${summary.issues ? "warn" : rows.length ? "ok" : "idle"}`} />
              {t("{running}/{total} running", { running: summary.running, total: rows.length })}
            </span>
            <span>{t("{count} need attention", { count: summary.issues })}</span>
          </div>}
        </div>
      </div>
      {errors.map(error => <p key={error} className="wb-alert err" role="alert">{error}</p>)}
      {inventoryAvailable && <section className="panel services-panel" aria-labelledby="service-list-title">
        <div className="panel-h">
          <h2 id="service-list-title">{title}</h2>
          <span className="tail eyebrow" role="status">{t("{count} services", { count: visible.length })}</span>
        </div>
        {rows.length > 0 ? <>
          <div className="services-controls">
            <label className="services-search">
              <span className="services-search-icon" aria-hidden="true"><Icon name="Search" /></span>
              <span className="sr-only">{t("Search services")}</span>
              <input className="input" type="search" placeholder={t("Search services")} value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <DetailButton title={t("Filters")} label={activeCount ? t("Filters ({count})", { count: activeCount }) : t("Filters")} className="btn">
              <div className="services-filter-list">
                <FilterField label={t("Status")} value={filters.status} onChange={updateFilter("status")}
                  choices={[["", t("All statuses")], ["running", t("Running")], ["issues", t("Need attention")]]} />
                <FilterField label={t("Type")} value={filters.kind} onChange={updateFilter("kind")}
                  choices={[["", t("All types")], ["app", t("App")], ["backing_service", t("Database")]]} />
                <FilterField label={t("User")} value={filters.user} onChange={updateFilter("user")} choices={asChoices("All users", options.users)} />
                <FilterField label={t("Node")} value={filters.node} onChange={updateFilter("node")} choices={asChoices("All nodes", options.nodes)} />
                <FilterField label={t("Tech stack")} value={filters.stack} onChange={updateFilter("stack")} choices={asChoices("All stacks", options.stacks)} />
              </div>
            </DetailButton>
            {(activeCount > 0 || query) && <button type="button" className="btn" onClick={() => { setQuery(""); setFilters(EMPTY); }}>
              {t("Clear filters")}
            </button>}
          </div>
          <div className="table-scroll" role="region" aria-label={t("Services table")} tabIndex={0}>
            <table className="tbl tbl-services">
              <thead><tr>
                <th scope="col">{t("Service")}</th>
                <th scope="col">{t("Type")}</th>
                <th scope="col">{t("Status")}</th>
                <th scope="col">{t("User")}</th>
                <th scope="col">{t("Country / region")}</th>
                <th scope="col">{t("Node")}</th>
                {WORKLOAD_METRICS.map(metric => <th key={metric.key} scope="col" className="ta-r" aria-sort={sort === metric.key ? "descending" : undefined}>
                  <button className="cluster-workload-sort" type="button" onClick={() => setSort(metric.key)}>
                    {t(metric.label)}<span aria-hidden="true" className="cluster-workload-sort-icon">↓</span>
                  </button>
                </th>)}
              </tr></thead>
              <tbody>{visible.map(row => {
                const key = keyOf(row);
                const lead = row.placements[0];
                const regions = new Set(row.placements.map(node => node.region));
                return (
                  <tr className="record-row" key={key} onClick={event => {
                    if (window.getSelection()?.isCollapsed === false) return;
                    event.currentTarget.querySelector<HTMLButtonElement>(".service-trigger")?.focus({ preventScroll: true });
                    setSelectedKey(key);
                  }}>
                    <th scope="row">
                      <button type="button" className="admin-record-trigger service-trigger" aria-haspopup="dialog" title={row.name} onClick={event => {
                        event.stopPropagation();
                        event.currentTarget.focus({ preventScroll: true });
                        setSelectedKey(key);
                      }}>{row.name}</button>
                    </th>
                    <td><span className="chip cluster-role-chip idle">{t(KIND_LABELS[row.kind])}</span></td>
                    <td><Status state={summary.states.get(key)!} t={t} /></td>
                    <td><span className="service-cell-text" title={row.ownerEmail}>{row.ownerEmail || "—"}</span></td>
                    <td className="service-region">{!lead ? "—" : regions.size > 1 ? t("Multiple regions") : <NodeRegion region={lead.region} t={t} />}</td>
                    <td><span className="service-cell-text" title={row.placements.map(node => node.name).join(", ") || undefined}>
                      {!lead ? "—" : row.placements.length > 1 ? t("{count} nodes", { count: row.placements.length }) : lead.name}
                    </span></td>
                    {WORKLOAD_METRICS.map(({ key, format }) => {
                      const value = row.resources[key];
                      const configured = row.configuredRequests.some(metric => metric === key);
                      const label = t("Configured request");
                      return <td className="ta-r" key={key}>
                        {value == null ? <span className="faint" title={t("Unavailable")}>—</span> : configured
                          ? <span title={label}>{format(value)}<sup className="faint" aria-hidden="true">*</sup><span className="sr-only"> ({label})</span></span>
                          : format(value)}
                      </td>;
                    })}
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          {visible.length === 0 && <p className="empty">{t("No services match the filter.")}</p>}
        </> : errors.length === 0 && <p className="empty">{t("No services deployed yet.")}</p>}
      </section>}
      {selected && <DetailDialog title={selected.name} wide onDismiss={() => setSelectedKey(undefined)}>
        <ServiceDetail row={selected} state={summary.states.get(keyOf(selected))!} now={now} t={t} />
      </DetailDialog>}
    </>
  );
}

function isIssue(state: ReturnType<typeof indicator>) {
  return (state.tone === "err" || state.tone === "warn") && !INACTIVE.has(state.label.toLowerCase());
}
