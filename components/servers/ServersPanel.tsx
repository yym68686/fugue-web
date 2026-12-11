"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import NodeRegion from "@/components/admin/NodeRegion";
import ResourceUsage from "@/components/ResourceUsage";
import { DetailDialog } from "@/components/ui/DetailDialog";
import Icon from "@/components/ui/Icon";
import Modal from "@/components/ui/Modal";
import { nodeHealth, type ServersSnapshot, type ServerView } from "@/lib/servers/model";
import { useI18n } from "@/lib/i18n/client";
import { countryCodeFromRegion, localizedCountryName } from "@/lib/geo/country";
import type { TranslateFn } from "@/lib/i18n/translate";
import ConnectNodeButton from "./ConnectNodeButton";
import ServerDetails from "./ServerDetails";
import ServerKeys from "./ServerKeys";

const ownershipOptions = {
  all: "All accessible servers",
  owned: "Your servers",
  shared: "Shared and internal servers",
} as const;

type Ownership = keyof typeof ownershipOptions;

const kindLabels = {
  owned: { label: "Your server", tone: "run" },
  shared: { label: "Shared with you", tone: "idle" },
  public: { label: "Public server", tone: "ok" },
  internal: { label: "Internal capacity", tone: "idle" },
} as const;

export function serverName({ runtime }: ServerView) {
  return runtime.name || runtime.machine_name || runtime.id;
}

export function serverRegion({ runtime, node }: ServerView) {
  return runtime.country || node?.region || runtime.location || undefined;
}

function serverStatus(server: ServerView, now: number, t: TranslateFn) {
  if (server.runtime.status.toLowerCase() === "offline") return { label: t("Offline"), tone: "err" };
  const health = nodeHealth(server.node, now);
  if (health === "ready") return { label: t("Ready"), tone: "ok" };
  if (health === "unready") return { label: t("Not ready"), tone: "err" };
  return { label: t("Health unknown"), tone: "warn" };
}

function ServerFilters({ ownership, onApply, onDismiss }: {
  ownership: Ownership;
  onApply: (ownership: Ownership) => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(ownership);
  return (
    <Modal title={t("Filter servers")} onDismiss={onDismiss} dismissOnBackdrop>
      <form onSubmit={(event) => {
        event.preventDefault();
        onApply(draft);
      }}>
        <div className="modal-h"><h3>{t("Filter servers")}</h3></div>
        <div className="modal-b field">
          <label htmlFor="server-ownership">{t("Server ownership")}</label>
          <select id="server-ownership" className="input" value={draft}
            onChange={(event) => setDraft(event.currentTarget.value as Ownership)}>
            {Object.entries(ownershipOptions).map(([value, label]) => (
              <option key={value} value={value}>{t(label)}</option>
            ))}
          </select>
        </div>
        <div className="modal-f">
          <button type="button" className="btn" onClick={onDismiss}>{t("Cancel")}</button>
          <button type="submit" className="btn primary">{t("Apply filters")}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function ServersPanel({ snapshot }: { snapshot: ServersSnapshot }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [query, setQuery] = useState("");
  const [ownership, setOwnership] = useState<Ownership>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [now, setNow] = useState(() => Date.parse(snapshot.observedAt));
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [snapshot.observedAt]);

  const needle = query.trim().toLocaleLowerCase(locale);
  const servers = snapshot.servers.filter((server) => {
    const { runtime, node } = server;
    if (ownership !== "all" && (ownership === "owned") !== runtime.owned) return false;
    if (!needle) return true;
    const region = serverRegion(server);
    return [
      runtime.name, runtime.machine_name, runtime.cluster_node_name, runtime.tenant_id,
      runtime.country, runtime.location, node?.region, node?.public_ip, node?.roles?.join(" "),
      localizedCountryName(countryCodeFromRegion(region ?? ""), locale),
    ].some((value) => value?.toLocaleLowerCase(locale).includes(needle));
  });
  const selected = snapshot.servers.find((server) => server.runtime.id === selectedId);
  const inventoryUnavailable = snapshot.errors.includes("Server inventory is unavailable. Refresh to retry.");
  const filtered = Boolean(needle) || ownership !== "all";

  return (
    <>
      <header className="phead servers-header">
        <div>
          <h1>{t("Server nodes")}</h1>
          {!inventoryUnavailable && (
            <p className="meta servers-count" aria-live="polite">
              {t("{count} servers", { count: servers.length })}
            </p>
          )}
        </div>
        <div className="actions servers-controls">
          <label className="services-search">
            <span className="services-search-icon"><Icon name="Search" /></span>
            <input ref={search} className="input" type="search" value={query} aria-label={t("Search servers")}
              placeholder={t("Search servers")} onChange={(event) => setQuery(event.currentTarget.value)} />
          </label>
          <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>
            {ownership === "all" ? t("Filters") : t("Filters ({count})", { count: 1 })}
          </button>
          <button type="button" className="btn" disabled={refreshing}
            aria-label={t(refreshing ? "Refreshing…" : "Refresh")}
            title={t(refreshing ? "Refreshing…" : "Refresh")}
            onClick={() => startRefresh(() => router.refresh())}>
            <Icon name="Refresh" />
          </button>
          <ConnectNodeButton />
        </div>
      </header>
      {filtersOpen && <ServerFilters ownership={ownership} onApply={(value) => {
        setOwnership(value);
        setFiltersOpen(false);
      }} onDismiss={() => setFiltersOpen(false)} />}
      {snapshot.errors.map((error) => (
        <p className="wb-alert err" role="alert" key={error}>{t(error)}</p>
      ))}
      {!inventoryUnavailable && (
        servers.length ? (
          <div className="panel table-scroll servers-inventory" tabIndex={0} role="region" aria-label={t("Server inventory")}>
            <table className="tbl tbl-cluster">
              <thead>
                <tr>
                  <th scope="col">{t("Node")}</th>
                  <th scope="col">{t("Country / region")}</th>
                  <th scope="col" className="ta-r">{t("Workloads")}</th>
                  <th scope="col">{t("Server ownership")}</th>
                  <th scope="col">{t("Status")}</th>
                  <th scope="col">{t("CPU")}</th>
                  <th scope="col">{t("Memory")}</th>
                  <th scope="col">{t("Disk")}</th>
                </tr>
              </thead>
              <tbody>
                {servers.map((server) => {
                  const { runtime, node } = server;
                  const name = serverName(server);
                  const status = serverStatus(server, now, t);
                  const kind = kindLabels[runtime.kind];
                  const freshNode = nodeHealth(node, now) === "unknown" ? null : node;
                  const resources = [freshNode?.cpu, freshNode?.memory, freshNode?.ephemeral_storage];
                  return (
                    <tr key={runtime.id} className="record-row" onClick={(event) => {
                      event.currentTarget.querySelector("button")?.focus({ preventScroll: true });
                      setSelectedId(runtime.id);
                    }}>
                      <td>
                        <button type="button" className="admin-record-trigger mono" title={name} aria-haspopup="dialog">
                          {name}
                        </button>
                      </td>
                      <td className="cluster-region"><NodeRegion region={serverRegion(server)} t={t} /></td>
                      <td className="ta-r mono">{node?.workloads?.length ?? "—"}</td>
                      <td><span className={`chip cluster-role-chip ${kind.tone}`}>{t(kind.label)}</span></td>
                      <td><span className={`chip cluster-role-chip ${status.tone}`}>{status.label}</span></td>
                      {resources.map((resource, index) => (
                        <td key={index}>
                          <ResourceUsage t={t} usagePct={resource?.usage_percent} requestPct={index < 2 ? resource?.request_percent : undefined} detail="" />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="panel empty servers-inventory">
            {t(filtered ? "No matching servers." : "No servers available.")}
            {filtered && (
              <button type="button" className="btn sm" onClick={() => {
                setQuery("");
                setOwnership("all");
                search.current?.focus({ preventScroll: true });
              }}>{t("Clear filters")}</button>
            )}
          </div>
        )
      )}
      <ServerKeys keys={snapshot.keys} />
      {selected && (
        <DetailDialog title={serverName(selected)} onDismiss={() => setSelectedId(undefined)} wide className="server-detail-dialog">
          <ServerDetails key={selected.runtime.id} server={selected} region={serverRegion(selected)} now={now} />
        </DetailDialog>
      )}
    </>
  );
}
