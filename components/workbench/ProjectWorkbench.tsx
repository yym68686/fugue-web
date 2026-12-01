"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { BackingService, ConsoleAppDetail, ProjectImageMeasurement } from "@/lib/fugue/console";
import {
  appRuntimeIndicator,
  type ObservedAppShape,
  type ObservedFailureNotice,
} from "@/lib/fugue/observed-status";
import AppFailureNotice from "./AppFailureNotice";
import { useObservedStatusNow } from "@/lib/fugue/use-observed-status-now";
import { useProjectLiveStatus } from "@/lib/fugue/use-project-live-status";
import { fmtBytes, fmtDate, fmtMillicores } from "@/lib/format";
import { readAppDiskUsage, readDiskUsage } from "@/lib/fugue/disk-usage";
import { readRuntimeCountryCode } from "@/lib/geo/country";
import CountryLabel from "@/components/geo/CountryLabel";
import DiskUsageMetric from "@/components/ui/DiskUsageMetric";
import { useT } from "@/lib/i18n/client";
import { translateRuntimeStatus } from "@/lib/i18n/status";
import Icon from "@/components/ui/Icon";
import Modal from "@/components/ui/Modal";
import ProjectSettings from "./ProjectSettings";
import {
  EnvTab,
  FilesTab,
  ImagesTab,
  LogsTab,
  ObservabilityTab,
  RouteTab,
} from "./tabs";
import { DbFailoverTab, DbOverviewTab, SettingsTab } from "./settings-tabs";

/** A workbench entry: either a deployed app or a backing (database) service. */
export type WorkbenchService =
  | { kind: "app"; id: string; name: string; app: ConsoleAppDetail; phase?: string; failureNotice: ObservedFailureNotice | null; imageMeasurement: ProjectImageMeasurement }
  | { kind: "db"; id: string; name: string; svc: BackingService; phase?: string; configuredImageRef?: string };

const APP_TABS = ["Route", "Environment variables", "Logs", "Files", "Images", "Observability", "Settings"] as const;
const DB_TABS = ["Overview", "Failover", "Settings"] as const;

const PROJECT_KEY = "__project__";

function phaseTone(phase?: string): string {
  const p = (phase ?? "").toLowerCase();
  if (["running", "ready", "deployed", "active"].includes(p)) return "ok";
  if (["deploying", "building", "queued", "updating", "pending"].includes(p)) return "run";
  if (["failed", "error"].includes(p)) return "err";
  if (["paused", "stopped", "disabled"].includes(p)) return "warn";
  return "idle";
}

function serviceIndicator(service: WorkbenchService, runtime: ObservedAppShape | undefined, now: number) {
  return service.kind === "app"
    ? appRuntimeIndicator(runtime ?? service.app, now)
    : { tone: phaseTone(service.phase), label: service.phase || "database" };
}

function AppIcon() {
  return <Icon name="Services" />;
}

function DbIcon() {
  return <Icon name="Storage" />;
}

export default function ProjectWorkbench({
  services,
  projectId,
  projectName,
  projectDescription,
  initialServiceId,
  initialTab,
  initialObservedNow,
}: {
  services: WorkbenchService[];
  projectId: string;
  projectName: string;
  projectDescription: string;
  initialServiceId?: string;
  initialTab?: string;
  initialObservedNow: number;
}) {
  const t = useT();
  const router = useRouter();
  const observedNow = useObservedStatusNow(initialObservedNow);
  const liveApps = useProjectLiveStatus(projectId, services.some((service) => service.kind === "app"));
  const tabListId = useId();

  function liveRuntime(id: string): ObservedAppShape | undefined {
    if (!liveApps) return undefined;
    return liveApps.get(id) ?? { status: { phase: "unknown" } };
  }

  // selectedId: null = overview grid; PROJECT_KEY = project settings; else a service id.
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (initialServiceId === PROJECT_KEY) return PROJECT_KEY;
    if (initialServiceId && services.some((s) => s.id === initialServiceId)) {
      return initialServiceId;
    }
    return null;
  });

  const selected = useMemo(
    () => (selectedId && selectedId !== PROJECT_KEY
      ? services.find((s) => s.id === selectedId) ?? null
      : null),
    [services, selectedId],
  );

  const tabs = selected?.kind === "db" ? DB_TABS : APP_TABS;
  const [tab, setTab] = useState<string>(
    initialTab && (tabs as readonly string[]).includes(initialTab) ? initialTab : tabs[0],
  );

  // Keep URL in sync without a navigation.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (selectedId === null) {
      params.delete("service");
      params.delete("tab");
    } else if (selectedId === PROJECT_KEY) {
      params.set("service", PROJECT_KEY);
      params.delete("tab");
    } else {
      params.set("service", selectedId);
      params.set("tab", tab);
    }
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, [selectedId, tab]);

  useEffect(() => {
    const overview = document.getElementById(`project-overview-${projectId}`);
    if (!(overview instanceof HTMLDetailsElement)) return;
    if (selectedId === null) overview.open = true;
    else if (window.matchMedia("(max-width: 768px)").matches) overview.open = false;
  }, [projectId, selectedId]);

  function openService(id: string, initialTabName?: string) {
    const svc = services.find((s) => s.id === id);
    if (!svc) return;
    const nextTabs = svc.kind === "db" ? DB_TABS : APP_TABS;
    setSelectedId(id);
    setTab(
      initialTabName && (nextTabs as readonly string[]).includes(initialTabName)
        ? initialTabName
        : nextTabs[0],
    );
  }

  // ---- Level 2: project settings ----
  if (selectedId === PROJECT_KEY) {
    return (
      <div className="wb-main workbench-detail">
        <div className="svc-detail-head">
          <button type="button" className="back" onClick={() => setSelectedId(null)}>
            <Icon name="ChevronLeft" />
            {t("Back")}
          </button>
          <h2>{t("Project settings")}</h2>
        </div>
        <ProjectSettings
          projectId={projectId}
          name={projectName}
          description={projectDescription}
        />
      </div>
    );
  }

  // ---- Level 2: a single service ----
  if (selected) {
    const runtime = liveRuntime(selected.id);
    const indicator = serviceIndicator(selected, runtime, observedNow);
    return (
      <div className="wb-main workbench-detail">
        <div className="svc-detail-head">
          <button type="button" className="back" onClick={() => setSelectedId(null)}>
            <Icon name="ChevronLeft" />
            {t("Back")}
          </button>
          <h2>{selected.name}</h2>
          <span className={`chip ${indicator.tone}`}>
            {translateRuntimeStatus(t, indicator.label)}
          </span>
          <span className="kind">{selected.kind === "db" ? t("Database") : t("App")}</span>
        </div>

        <div className="tabs workbench-tabs" role="tablist" aria-label={t("Services")} onKeyDown={(event) => {
          const current = tabs.findIndex((name) => name === tab);
          const target = event.key === "ArrowRight" ? (current + 1) % tabs.length
            : event.key === "ArrowLeft" ? (current + tabs.length - 1) % tabs.length
            : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
          if (target < 0) return;
          event.preventDefault();
          setTab(tabs[target]);
          event.currentTarget.querySelectorAll("button")[target]?.focus();
        }}>
          {tabs.map((t_, index) => (
            <button
              key={t_}
              type="button"
              role="tab"
              id={`${tabListId}-${index}`}
              aria-selected={t_ === tab}
              aria-controls={`${tabListId}-panel`}
              tabIndex={t_ === tab ? 0 : -1}
              className={`tab ${t_ === tab ? "active" : ""}`}
              onClick={() => setTab(t_)}
            >
              {t(t_)}
            </button>
          ))}
        </div>

        {/* App-level, so it sits once below the tabs rather than in the title row
            or inside a single tab. */}
        {selected.kind === "app" && selected.failureNotice && (
          <AppFailureNotice appName={selected.name} notice={selected.failureNotice} />
        )}

        <div id={`${tabListId}-panel`} role="tabpanel" tabIndex={0} aria-labelledby={`${tabListId}-${tabs.findIndex((name) => name === tab)}`}>
          {selected.kind === "app" && renderAppTab(tab, selected.app, () => router.push("/projects"), observedNow, runtime)}
          {selected.kind === "db" && renderDbTab(tab, selected.svc)}
        </div>
      </div>
    );
  }

  // ---- Level 1: overview cards ----
  return (
    <div>
      <div className="wb-sec">
        <h2 className="eyebrow">{t("Services")}</h2>
        <span className="wb-sec-n">{services.length}</span>
        <button
          type="button"
          className="btn ghost wb-sec-act"
          onClick={() => setSelectedId(PROJECT_KEY)}
        >
          <Icon name="Settings" />
          {t("Project settings")}
        </button>
      </div>

      {services.length === 0 ? (
        <div className="empty">{t("This project has no services yet")}</div>
      ) : (
        <div className="svc-grid">
          {services.map((s) => (
            <ServiceCard key={s.id} svc={s} runtime={liveRuntime(s.id)} onOpen={openService} observedNow={observedNow} />
          ))}
        </div>
      )}
    </div>
  );
}

function ServiceCard({
  svc,
  runtime,
  onOpen,
  observedNow,
}: {
  svc: WorkbenchService;
  runtime?: ObservedAppShape;
  onOpen: (id: string, tab?: string) => void;
  observedNow: number;
}) {
  const t = useT();
  const isDb = svc.kind === "db";
  const indicator = serviceIndicator(svc, runtime, observedNow);
  const [failureOpen, setFailureOpen] = useState(false);
  const countryCode =
    svc.kind === "app"
      ? readRuntimeCountryCode(
          svc.app.status?.current_runtime_id,
          svc.app.spec?.runtime_id,
        )
      : readRuntimeCountryCode(svc.svc.database_runtime_id, svc.svc.location_label);
  const usage =
    svc.kind === "app" ? svc.app.current_resource_usage : svc.svc.current_resource_usage;
  const diskUsage = svc.kind === "app" ? readAppDiskUsage(svc.app) : readDiskUsage(usage);
  const cardFailure = svc.kind === "app" && svc.failureNotice?.supersededBy !== "database-resize"
    ? svc.failureNotice
    : null;
  const failureLabel = t("Last failure");

  return (
    <div className="svc-card intent-row">
      <div className="svc-card-body">
        <button type="button" className="svc-card-top svc-card-open" onClick={() => onOpen(svc.id)}>
          {isDb ? <DbIcon /> : <AppIcon />}
          <span className="svc-card-nm" title={svc.name}>
            {svc.name}
          </span>
        </button>
        <div className="svc-card-phase">
          <span aria-hidden="true" className={`dot ${indicator.tone}${!isDb && indicator.tone === "ok" ? " live" : ""}`} />
          {isDb ? t("Database") : t("App")}
          {" · "}{translateRuntimeStatus(t, indicator.label)}
          {countryCode && (
            <>
              <span className="svc-card-sep">·</span>
              <CountryLabel countryCode={countryCode} className="svc-card-loc" />
            </>
          )}
        </div>
        <div className="svc-card-metrics">
          <div className="svc-card-metric">
            <span className="k">CPU</span>
            <span className="v">{usage ? fmtMillicores(usage.cpu_millicores ?? 0) : "—"}</span>
          </div>
          <div className="svc-card-metric">
            <span className="k">{t("Memory")}</span>
            <span className="v">{usage ? fmtBytes(usage.memory_bytes ?? 0) : "—"}</span>
          </div>
          <div className="svc-card-metric">
            <DiskUsageMetric
              usage={diskUsage}
              image={svc.kind === "app" ? svc.imageMeasurement : {
                measurement_status: "unavailable",
                database: { configuredRef: svc.configuredImageRef },
              }}
              labelClassName="k"
              valueClassName="v"
            />
          </div>
        </div>
      </div>
      <div className="svc-card-foot">
        <button type="button" className="btn primary" onClick={() => onOpen(svc.id)}>
          {t("Manage")}
        </button>
        {svc.kind === "app" && (
          <button type="button" className="btn" onClick={() => onOpen(svc.id, "Logs")}>
            {t("Logs")}
          </button>
        )}
        {cardFailure && (
          <button
            type="button"
            className={cardFailure.supersededBy ? "btn" : "btn svc-card-failure-button"}
            aria-haspopup="dialog"
            onClick={() => setFailureOpen(true)}
          >
            {failureLabel}
          </button>
        )}
      </div>
      {cardFailure && failureOpen && (
        <Modal title={failureLabel} onDismiss={() => setFailureOpen(false)}>
          <div className="modal-h">
            <h3>{failureLabel}</h3>
          </div>
          <div className="modal-b">
            <p>
              <strong>{svc.name}</strong>
              {cardFailure.type && ` · ${cardFailure.type}`}
              {cardFailure.occurredAt && ` · ${fmtDate(cardFailure.occurredAt)}`}
            </p>
            {cardFailure.supersededBy === "release" && <p>{t("An earlier operation failed. A later release has since deployed successfully.")}</p>}
            <p className="mono svc-card-failure-message">{cardFailure.summary}</p>
            {cardFailure.id && <p className="wb-failure-id mono">{cardFailure.id}</p>}
          </div>
          <div className="modal-f">
            <button type="button" className="btn" onClick={() => setFailureOpen(false)} autoFocus>
              {t("Close")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function renderAppTab(tab: string, app: ConsoleAppDetail, onDeleted: () => void, observedNow: number, runtime?: ObservedAppShape) {
  switch (tab) {
    case "Route":
      return <RouteTab app={app} runtime={runtime} observedNow={observedNow} />;
    case "Environment variables":
      return <EnvTab app={app} />;
    case "Logs":
      return <LogsTab app={app} />;
    case "Files":
      return <FilesTab app={app} />;
    case "Images":
      return <ImagesTab app={app} />;
    case "Observability":
      return <ObservabilityTab app={app} />;
    case "Settings":
      return <SettingsTab app={app} onDeleted={onDeleted} observedNow={observedNow} />;
    default:
      return null;
  }
}

function renderDbTab(tab: string, svc: BackingService) {
  switch (tab) {
    case "Overview":
      return <DbOverviewTab svc={svc} />;
    case "Failover":
      return <DbFailoverTab svc={svc} />;
    case "Settings":
      return <DbOverviewTab svc={svc} />;
    default:
      return null;
  }
}
