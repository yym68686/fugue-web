"use client";

import { Fragment, useMemo, useState } from "react";

import { useI18n, useT } from "@/lib/i18n/client";
import Icon from "@/components/ui/Icon";
import CopyValue from "@/components/ui/CopyValue";
import type { TranslateFn } from "@/lib/i18n/translate";
import { translateRuntimeStatus } from "@/lib/i18n/status";
import { appRuntimeIndicator, isObservedReady, observedFailureSummary } from "@/lib/fugue/observed-status";
import { useObservedStatusNow } from "@/lib/fugue/use-observed-status-now";

import { SourceSyncStatus } from "@/components/workbench/SourceSyncStatus";

import type { ServiceRow } from "@/app/admin/services/page";

function rowIsObservedReady(row: ServiceRow, now: number): boolean {
  return isObservedReady({
    spec: row.spec ?? { replicas: row.desiredReplicas ?? undefined },
    route: row.routeUrl ? { public_url: row.routeUrl } : null,
    status: row.storedStatus,
    observed_status: row.observedStatus,
  }, now);
}

function rowRuntimeIndicator(row: ServiceRow, now: number) {
  return appRuntimeIndicator({
    spec: row.spec ?? { replicas: row.desiredReplicas ?? undefined },
    route: row.routeUrl ? { public_url: row.routeUrl } : null,
    status: row.storedStatus,
    observed_status: row.observedStatus,
  }, now);
}

/** Human label for a deploy method / source type. */
function deployLabel(method: string | null, t: TranslateFn): string {
  if (!method) return "—";
  const m = method.toLowerCase();
  const map: Record<string, string> = {
    git: t("Git"),
    image: t("Container image"),
    upload: t("Upload"),
    dockerfile: t("Dockerfile"),
    buildpacks: t("Buildpacks"),
    buildpack: t("Buildpacks"),
    compose: t("Compose"),
    nixpacks: t("Nixpacks"),
  };
  return map[m] ?? method;
}

type StatusFilter = "all" | "running" | "issues";

function ColumnFilter({
  label,
  value,
  allLabel,
  options,
  ariaLabel,
  optionLabel = (option: string) => option,
  onChange,
}: {
  label: string;
  value: string;
  allLabel: string;
  options: string[];
  ariaLabel: string;
  optionLabel?: (value: string) => string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="service-filter-control">
      <span>{label}</span>
      <select className="input" aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{allLabel}</option>
        {options.map((option) => <option key={option} value={option}>{optionLabel(option)}</option>)}
      </select>
    </label>
  );
}

function ServicesRuntimeSummary({
  rows,
  tenantCount,
  now,
  issuesSelected,
  onIssues,
}: {
  rows: ServiceRow[];
  tenantCount: number;
  now: number;
  issuesSelected: boolean;
  onIssues: () => void;
}) {
  const t = useT();
  const running = rows.filter((row) => rowIsObservedReady(row, now)).length;
  const issues = Math.max(0, rows.length - running);

  return (
    <div className="services-stats" aria-label={t("Service overview")}>
      <div className="services-stat services-stat-total">
        <span className="services-stat-label">{t("Total services")}</span>
        <strong>{rows.length}</strong>
      </div>
      <div className="services-stat services-stat-running">
        <span className="services-stat-label"><span className="dot ok" />{t("Running")}</span>
        <strong>{running}</strong>
      </div>
      {issues > 0 ? <button type="button" className="services-stat services-stat-issues" aria-pressed={issuesSelected} onClick={onIssues}>
        <span className="services-stat-label"><span className={`dot ${issues ? "err" : "ok"}`} />{t("Issues")}</span>
        <strong>{issues}</strong>
      </button> : <div className="services-stat"><span className="services-stat-label">{t("Issues")}</span><strong>0</strong></div>}
      <div className="services-stat">
        <span className="services-stat-label">{t("Tenants")}</span>
        <strong>{tenantCount}</strong>
      </div>
    </div>
  );
}

export default function ServicesTable({
  rows,
  tenantCount,
  initialObservedNow,
}: {
  rows: ServiceRow[];
  tenantCount: number;
  initialObservedNow: number;
}) {
  const { t, locale } = useI18n();
  const now = useObservedStatusNow(initialObservedNow);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [nodeFilter, setNodeFilter] = useState("");
  const [stackFilter, setStackFilter] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const filterOptions = useMemo(() => ({
    owners: [...new Set(rows.map((r) => r.ownerEmail).filter((x): x is string => Boolean(x)))].sort(),
    nodes: [...new Set(rows.map((r) => r.nodeName).filter((x): x is string => Boolean(x)))].sort(),
    stacks: [...new Set(rows.flatMap((r) => r.stack))].sort(),
  }), [rows]);

  const activeFilterCount = [statusFilter !== "all" ? statusFilter : "", ownerFilter, nodeFilter, stackFilter].filter(Boolean).length;
  const clearFilters = () => {
    setQuery("");
    setStatusFilter("all");
    setOwnerFilter("");
    setNodeFilter("");
    setStackFilter("");
  };

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === "running" && !rowIsObservedReady(r, now)) return false;
      if (statusFilter === "issues" && rowIsObservedReady(r, now)) return false;
      if (ownerFilter && r.ownerEmail !== ownerFilter) return false;
      if (nodeFilter && r.nodeName !== nodeFilter) return false;
      if (stackFilter && !r.stack.includes(stackFilter)) return false;
      if (!q) return true;
      const hay = [
        r.name,
        r.ownerEmail ?? "",
        r.nodeName ?? "",
        r.repo ?? "",
        r.deployMethod ?? "",
        ...r.stack,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, query, statusFilter, ownerFilter, nodeFilter, stackFilter, now]);

  return (
    <>
      <ServicesRuntimeSummary rows={rows} tenantCount={tenantCount} now={now} issuesSelected={statusFilter === "issues"} onIssues={() => {
        clearFilters();
        setStatusFilter(statusFilter === "issues" ? "all" : "issues");
      }} />
      {rows.length > 0 ? <section className="panel services-panel">
      <div className="services-controls">
        <div className="services-list-title">
          <strong>{t("Deployed services")}</strong>
        </div>
        <label className="services-search">
          <span className="services-search-icon"><Icon name="Search" /></span>
          <span className="sr-only">{t("Search services")}</span>
          <input
            className="input"
            type="search"
            placeholder={t("Search by name, owner, node or stack")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && <button type="button" className="services-search-clear" onClick={() => setQuery("")} aria-label={t("Clear search")}>×</button>}
        </label>
        {(activeFilterCount > 0 || query) && (
          <button type="button" className="services-clear-filters" onClick={clearFilters}>
            {t("Clear filters")}
          </button>
        )}
      </div>
      <details className="services-filters">
        <summary>{locale === "zh-CN" ? "筛选" : "Filters"}{activeFilterCount ? ` (${activeFilterCount})` : ""}</summary>
        <div className="services-filter-grid">
          <ColumnFilter label={t("Owner")} value={ownerFilter} allLabel={t("All owners")} options={filterOptions.owners} ariaLabel={t("Filter by owner")} onChange={setOwnerFilter} />
          <ColumnFilter label={t("Status")} value={statusFilter === "all" ? "" : statusFilter} allLabel={t("All statuses")} options={["running", "issues"]} optionLabel={(value) => t(value === "running" ? "Running" : "Issues")} ariaLabel={t("Filter by status")} onChange={(value) => setStatusFilter((value || "all") as StatusFilter)} />
          <ColumnFilter label={t("Tech stack")} value={stackFilter} allLabel={t("All stacks")} options={filterOptions.stacks} ariaLabel={t("Filter by tech stack")} onChange={setStackFilter} />
          <ColumnFilter label={t("Node")} value={nodeFilter} allLabel={t("All nodes")} options={filterOptions.nodes} ariaLabel={t("Filter by node")} onChange={setNodeFilter} />
        </div>
      </details>

      <div className="table-scroll" role="region" aria-label={t("Services table")} tabIndex={0}>
        <table role="table" className="tbl tbl-services">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" style={{ width: 28 }}></th>
            <th role="columnheader"><span className="table-head-label">{t("Service")}</span></th>
            <th role="columnheader">{t("Owner")}</th>
            <th role="columnheader">{t("Status")}</th>
            <th role="columnheader">{t("Tech stack")}</th>
            <th role="columnheader"><span className="table-head-label">{t("Deploy method")}</span></th>
            <th role="columnheader">{t("Node")}</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {filtered.map((r) => {
            const isOpen = expanded.has(r.id);
            const indicator = rowRuntimeIndicator(r, now);
            return (
              <Fragment key={r.id}>
                <tr
                  role="row"
                  className={`row-toggle${isOpen ? " open" : ""}`}
                  onClick={() => toggle(r.id)}
                >
                  <td role="cell">
                    <button
                      type="button"
                      className="caret-btn"
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? t("Collapse") : t("Expand")}: ${r.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggle(r.id);
                      }}
                    >
                      <Icon name={isOpen ? "ChevronDown" : "ChevronRight"} />
                    </button>
                  </td>
                  <td role="cell">
                    <div className="node-nm">{r.name}</div>
                    {r.routeUrl && (
                      <div className="node-sub mono">
                        {r.routeUrl.replace(/^https?:\/\//, "")}
                      </div>
                    )}
                  </td>
                  <td role="cell">
                    {r.ownerEmail ? (
                      <span className="mono">{r.ownerEmail}</span>
                    ) : (
                      <span className="faint mono">{r.tenantId || "—"}</span>
                    )}
                  </td>
                  <td role="cell">
                    <span className={`chip ${indicator.tone}`}>{translateRuntimeStatus(t, indicator.label)}</span>
                    {r.replicas != null && (
                      <span className="faint" style={{ marginLeft: 6 }}>
                        ×{r.replicas}
                      </span>
                    )}
                  </td>
                  <td role="cell">
                    {r.stack.length > 0 ? (
                      <div className="role-chips">
                        {r.stack.slice(0, 3).map((s, i) => (
                          <span key={i} className="chip idle">
                            {s}
                          </span>
                        ))}
                        {r.stack.length > 3 && (
                          <span className="faint">+{r.stack.length - 3}</span>
                        )}
                      </div>
                    ) : (
                      <span className="faint">—</span>
                    )}
                  </td>
                  <td role="cell">{deployLabel(r.deployMethod, t)}</td>
                  <td role="cell">
                    {r.nodeName ? (
                      <span className="mono">{r.nodeName}</span>
                    ) : (
                      <span className="faint">—</span>
                    )}
                  </td>
                </tr>
                {isOpen && (
                  <tr className="row-detail" role="row">
                    <td colSpan={7} role="cell">
                      <div className="node-detail">
                        <div className="node-detail-grid">
                          <div className="node-detail-item">
                            <span className="node-detail-k">{t("Source")}</span>
                            <span className="node-detail-v mono">{r.repo || "—"}</span>
                          </div>
                          {observedFailureSummary({ status: r.storedStatus, observed_status: r.observedStatus }) && (
                            <div className="node-detail-item">
                              <span className="node-detail-k">{t("Last failure")}</span>
                              <span className="node-detail-v">
                                {observedFailureSummary({ status: r.storedStatus, observed_status: r.observedStatus })}
                              </span>
                            </div>
                          )}
                          <SourceSyncStatus app={{origin_source: r.originSource, build_source: r.buildSource, spec: r.spec, status: r.sourceSync ? {source_sync: r.sourceSync} : undefined, stored_status: r.storedStatus}} now={now} />
                          <div className="node-detail-item">
                            <span className="node-detail-k">{t("Deploy method")}</span>
                            <span className="node-detail-v">
                              {deployLabel(r.deployMethod, t)}
                            </span>
                          </div>
                          {r.routeUrl && (
                            <div className="node-detail-item">
                              <span className="node-detail-k">{t("URL")}</span>
                              <a
                                className="node-detail-v mono"
                                href={r.routeUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {r.routeUrl}
                              </a>
                            </div>
                          )}
                          <div className="node-detail-item">
                            <span className="node-detail-k">{t("Node")}</span>
                            <span className="node-detail-v mono">{r.nodeName || "—"}</span>
                          </div>
                          <div className="node-detail-item">
                            <span className="node-detail-k">{t("Tenant")}</span>
                            {r.tenantId ? <CopyValue value={r.tenantId} label={t("Tenant")} /> : "—"}
                          </div>
                          <div className="node-detail-item">
                            <span className="node-detail-k">{t("Owner")}</span>
                            <span className="node-detail-v mono">{r.ownerEmail || "—"}</span>
                          </div>
                          <div className="node-detail-item">
                            <span className="node-detail-k">{t("Service ID")}</span>
                            <CopyValue value={r.id} label={t("Service ID")} />
                          </div>
                        </div>
                        {r.stack.length > 0 && (
                          <div className="node-detail-workloads">
                            <div className="node-detail-k" style={{ marginBottom: 8 }}>
                              {t("Tech stack")}
                            </div>
                            <div className="role-chips">
                              {r.stack.map((s, i) => (
                                <span key={i} className="chip idle">
                                  {s}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {filtered.length === 0 && (
            <tr role="row">
              <td colSpan={7} role="cell" className="faint" style={{ textAlign: "center", padding: 24 }}>
                {t("No services match the filter.")}
              </td>
            </tr>
          )}
        </tbody>
        </table>
      </div>
      </section> : <div className="empty">{t("No services deployed yet.")}</div>}
    </>
  );
}
