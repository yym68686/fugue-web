"use client";

import { useMemo, useRef, useState } from "react";
import UserRowActions from "@/components/admin/UserRowActions";
import { DetailButton, DetailDialog } from "@/components/ui/DetailDialog";
import DiskUsageMetric from "@/components/ui/DiskUsageMetric";
import Icon from "@/components/ui/Icon";
import type { AppUserStatus } from "@/lib/app-users/store";
import { compareMetricDescending } from "@/lib/admin/workload-resources";
import type { BillingResourceSpec, ProjectImageMeasurement } from "@/lib/fugue/console";
import { formatDiskMeasurement, readDiskImageUsage, totalDiskUsage, type DiskUsage } from "@/lib/fugue/disk-usage";
import { fmtBytes, fmtMillicores } from "@/lib/format";
import { useI18n } from "@/lib/i18n/client";
import type { TranslateFn } from "@/lib/i18n/translate";

export type AdminUserRow = {
  email: string;
  name: string | null;
  status: AppUserStatus;
  isAdmin: boolean;
  lastLoginAt: string | null;
  tenantId?: string;
  cap?: BillingResourceSpec;
  balance?: number;
  toppedUpCents?: number;
  serviceCount?: number;
  cpu?: number;
  memory?: number;
  disk?: { usage: DiskUsage; image: ProjectImageMeasurement };
};

const STATUS = {
  active: ["Active", "ok"], blocked: ["Blocked", "err"], deleted: ["Deleted", "idle"],
} as const;
const COLUMNS = [
  ["balance", "Balance"], ["serviceCount", "Services"], ["cpu", "CPU used"], ["memory", "Memory used"], ["disk", "Disk usage"],
] as const;
type Metric = typeof COLUMNS[number][0];
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function accountDisk(disk: AdminUserRow["disk"]) {
  if (!disk) return;
  return totalDiskUsage(disk.usage, readDiskImageUsage(disk.image.total_size_bytes, disk.image.measurement_status));
}

function metricValue(row: AdminUserRow, key: Metric) {
  if (key !== "disk") return row[key];
  const value = accountDisk(row.disk);
  return value && (!value.incomplete || value.bytes) ? value.bytes ?? undefined : undefined;
}

function metricLabel(row: AdminUserRow, key: Metric) {
  if (key === "disk") {
    const value = accountDisk(row.disk);
    return value ? formatDiskMeasurement(value) : "—";
  }
  const value = row[key];
  if (value == null) return "—";
  if (key === "cpu") return fmtMillicores(value);
  if (key === "memory") return fmtBytes(value);
  if (key === "balance") {
    const amount = usd.format(value / 100_000_000);
    return value <= 0 ? <span className="user-balance-empty">{amount}</span> : amount;
  }
  return String(value);
}

function Role({ row, t }: { row: AdminUserRow; t: TranslateFn }) {
  return <span className={`chip cluster-role-chip ${row.isAdmin ? "run" : "idle"}`}>{t(row.isAdmin ? "Admin" : "Member")}</span>;
}

function Status({ row, t }: { row: AdminUserRow; t: TranslateFn }) {
  const [label, tone] = STATUS[row.status];
  return <span className={`chip cluster-role-chip ${tone}`}>{t(label)}</span>;
}

export default function UsersTable({ rows, errors, available }: { rows: AdminUserRow[]; errors: string[]; available: boolean }) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<Metric>();
  const [selectedEmail, setSelectedEmail] = useState<string>();
  const searchRef = useRef<HTMLInputElement>(null);
  const needle = query.trim().toLowerCase();
  const selected = rows.find(row => row.email === selectedEmail);
  const visible = useMemo(() => {
    const subset = rows.filter(row =>
      (!needle || row.email.toLowerCase().includes(needle) || row.name?.toLowerCase().includes(needle)) &&
      (!status || row.status === status) &&
      (!role || row.isAdmin === (role === "admin")),
    );
    return sort ? subset.sort((a, b) => compareMetricDescending(metricValue(a, sort), metricValue(b, sort))) : subset;
  }, [rows, needle, role, status, sort]);
  const activeFilters = Number(Boolean(role)) + Number(Boolean(status));
  const filtered = Boolean(needle || activeFilters);

  return <>
    <header className="phead users-header">
      <div>
        <h1>{t("User management")}</h1>
        {available && <div className="meta users-counts">
          <span role="status">{filtered
            ? t("Matches: {count} / {total}", { count: visible.length, total: rows.length })
            : t("{count} users", { count: rows.length })}</span>
          <span>{t("{count} active", { count: rows.filter(row => row.status === "active").length })}</span>
          <span>{t("{count} admins", { count: rows.filter(row => row.isAdmin).length })}</span>
        </div>}
      </div>
      {available && rows.length > 0 && (
        <div className="actions users-controls">
          <label className="services-search">
            <span className="services-search-icon" aria-hidden="true"><Icon name="Search" /></span>
            <span className="sr-only">{t("Search users")}</span>
            <input ref={searchRef} className="input" type="search" placeholder={t("Search users")} value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <DetailButton title={t("Filters")} label={activeFilters ? t("Filters ({count})", { count: activeFilters }) : t("Filters")} className="btn">
            <div className="services-filter-list">
              <label className="service-filter-control"><span>{t("Role")}</span>
                <select className="input" value={role} onChange={event => setRole(event.target.value)}>
                  <option value="">{t("All roles")}</option><option value="admin">{t("Admin")}</option><option value="member">{t("Member")}</option>
                </select>
              </label>
              <label className="service-filter-control"><span>{t("Status")}</span>
                <select className="input" value={status} onChange={event => setStatus(event.target.value)}>
                  <option value="">{t("All statuses")}</option>
                  {Object.entries(STATUS).map(([key, [label]]) => <option key={key} value={key}>{t(label)}</option>)}
                </select>
              </label>
            </div>
          </DetailButton>
          {filtered && <button type="button" className="btn users-clear" title={t("Clear filters")} onClick={() => {
            setQuery(""); setRole(""); setStatus("");
            searchRef.current?.focus({ preventScroll: true });
          }}>
            <Icon name="Close" />
            <span className="users-clear-label">{t("Clear filters")}</span>
          </button>}
        </div>
      )}
    </header>
    {errors.map(error => <p key={error} role="alert" className="wb-alert err">{error}</p>)}
    {available && (
      <div className="panel">
        {rows.length > 0 && (
          <div className="table-scroll" role="region" aria-label={t("All users")} tabIndex={0}>
            <table className="tbl admin-users-table">
              <thead><tr>
                {["User", "Role", "Status"].map(label => <th key={label} scope="col">{t(label)}</th>)}
                {COLUMNS.map(([key, label]) => <th key={key} scope="col" className="ta-r" aria-sort={sort === key ? "descending" : undefined}>
                  <button type="button" className="cluster-workload-sort" onClick={() => setSort(key)}>
                    {t(label)}<span className="cluster-workload-sort-icon" aria-hidden="true">↓</span>
                  </button>
                </th>)}
              </tr></thead>
              <tbody>{visible.map(row => <tr className="record-row" key={row.email} onClick={event => {
                if (window.getSelection()?.isCollapsed === false) return;
                event.currentTarget.querySelector("button")?.focus({ preventScroll: true });
                setSelectedEmail(row.email);
              }}>
                <th scope="row"><button type="button" className="admin-record-trigger" title={row.email} aria-haspopup="dialog" onClick={event => {
                  event.stopPropagation();
                  event.currentTarget.focus({ preventScroll: true });
                  setSelectedEmail(row.email);
                }}>{row.email}</button></th>
                <td><Role row={row} t={t} /></td>
                <td><Status row={row} t={t} /></td>
                {COLUMNS.map(([key]) => <td key={key} className="mono ta-r">{metricLabel(row, key)}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
        )}
        {!visible.length && <p className="empty">{t(rows.length ? "No users match the filter." : "No users")}</p>}
      </div>
    )}
    {selected && <DetailDialog title={selected.email} onDismiss={() => setSelectedEmail(undefined)}>
      <div className="service-detail">
        <div className="cluster-role-chips"><Role row={selected} t={t} /><Status row={selected} t={t} /></div>
        <dl className="service-detail-fields">
          {selected.name && <div><dt>{t("Name")}</dt><dd>{selected.name}</dd></div>}
          <div><dt>{t("Last sign-in")}</dt><dd>{selected.lastLoginAt
            ? <time dateTime={selected.lastLoginAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(selected.lastLoginAt))} UTC</time>
            : t("Never signed in")}</dd></div>
          {COLUMNS.map(([key, label]) => <div key={key}><dt>{t(label)}</dt><dd className="mono">
            {key === "disk" && selected.disk ? <DiskUsageMetric {...selected.disk} imageLabel={t("Application images")} labelClassName="sr-only" valueClassName="mono" /> : metricLabel(selected, key)}
          </dd></div>)}
          <div><dt>{t("Topped up")}</dt><dd className="mono">{selected.toppedUpCents == null ? "—" : usd.format(selected.toppedUpCents / 100)}</dd></div>
        </dl>
        {selected.status !== "deleted" && (!selected.isAdmin || selected.tenantId) &&
          <UserRowActions email={selected.email} name={selected.name ?? ""} status={selected.status} isAdmin={selected.isAdmin}
            tenantId={selected.tenantId ?? null} balanceMicrocents={selected.balance ?? null}
            capCpuMillicores={selected.cap?.cpu_millicores ?? null} capMemoryMebibytes={selected.cap?.memory_mebibytes ?? null}
            capStorageGibibytes={selected.cap?.storage_gibibytes ?? null} />}
      </div>
    </DetailDialog>}
  </>;
}
