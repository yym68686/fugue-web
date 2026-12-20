"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { BackingService, ConsoleAppDetail } from "@/lib/fugue/console";
import { readRuntimeCountryCode } from "@/lib/geo/country";
import CountryLabel from "@/components/geo/CountryLabel";
import { useT } from "@/lib/i18n/client";
import { ActionButton, callConsole, ConfirmDialog } from "./shared";

import AppMigrationPanel from "@/components/servers/AppMigrationPanel";
import { SourceSyncStatus } from './SourceSyncStatus';
import AppMailPanel from './AppMailPanel';
import StorageCapacityPanel from './StorageCapacityPanel';
import ServiceBackups from './ServiceBackups';
import GitHubAppPanel from './GitHubAppPanel';

const APP = (id: string) => `/apps/${encodeURIComponent(id)}`;

/* =========================== Settings tab (app) =========================== */

export function SettingsTab({
  app,
  onDeleted,
  observedNow,
}: {
  app: ConsoleAppDetail;
  onDeleted: () => void;
  observedNow: number;
}) {
  const t = useT();
  const router = useRouter();
  const spec = app.spec ?? {};
  const member = app.storage_summary?.capacity_scope === 'account' || spec.persistent_storage?.capacity_scope === 'account';
  const tracksGitHub = app.origin_source?.type?.startsWith('github') === true;
  useEffect(() => {
    if (!tracksGitHub) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') router.refresh(); }, 60_000);
    return () => clearInterval(timer);
  }, [tracksGitHub, router]);
  const [startupCommand, setStartupCommand] = useState(spec.command ?? "");
  const [imageMirrorLimit, setImageMirrorLimit] = useState(
    spec.image_mirror_limit != null ? String(spec.image_mirror_limit) : "",
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  // A zero durable replica count is not proof that the service is paused: an
  // observer failure also projects current_replicas to zero. Use the shared
  // observed phase so an unknown runtime cannot turn the action into "Start".
  const phase = (app.observed_status?.phase ?? app.status?.phase)?.toLowerCase() ?? "";
  const paused = phase === "paused" || phase === "stopped" || phase === "disabled";

  return (
    <>
      <AppMigrationPanel key={app.id} appId={app.id} currentRuntimeId={app.status?.current_runtime_id || spec.runtime_id} />
      <AppMailPanel key={`mail-${app.id}`} appId={app.id} />
      {(app.origin_source?.type?.includes('image') || app.origin_source?.image_ref || app.build_source?.image_ref) && <GitHubAppPanel key={`github-${app.id}`} appId={app.id} />}
      <NodeLossSettings key={`node-loss-${app.id}-${JSON.stringify(spec.node_loss)}`} app={app} />
      <div className="panel">
        <div className="panel-h">
          <h3>{t("Runtime settings")}</h3>
        </div>
        <div className="form">
          <div className="form-row">
            <label>{t("Startup command")}</label>
            <input
              className="input mono"
              value={startupCommand}
              onChange={(e) => setStartupCommand(e.target.value)}
              placeholder={t("(default)")}
            />
          </div>
          {!member && <div className="form-row">
            <label>{t("Image retention count")}</label>
            <input
              className="input mono"
              type="number"
              min={1}
              value={imageMirrorLimit}
              onChange={(e) => setImageMirrorLimit(e.target.value)}
              placeholder="5"
              style={{ maxWidth: 120 }}
            />
          </div>}
          <div className="form-row">
            <label>{t("Runtime")}</label>
            <span className="mono">{spec.runtime_id || "—"}</span>
          </div>
          {(() => {
            const cc = readRuntimeCountryCode(
              app.status?.current_runtime_id,
              spec.runtime_id,
            );
            return cc ? (
              <div className="form-row">
                <label>{t("Location")}</label>
                <CountryLabel countryCode={cc} />
              </div>
            ) : null;
          })()}
          <div className="form-row">
            <label>{t("Network mode")}</label>
            <span className="mono">{spec.network_mode || "default"}</span>
          </div>
          <div className="form-row">
            <label>{t("Replicas")}</label>
            <span className="mono">{spec.replicas ?? app.status?.current_replicas ?? "—"}</span>
          </div>
        </div>
        <div className="form-foot">
          <ActionButton
            className="btn primary"
            onAction={() => {
              const patch: Record<string, unknown> = { startup_command: startupCommand };
              const n = Number(imageMirrorLimit);
              if (!member && imageMirrorLimit && Number.isFinite(n)) patch.image_mirror_limit = n;
              return callConsole(APP(app.id), { method: "PATCH", body: patch });
            }}
            onDone={() => router.refresh()}
          >
            {t("Save settings")}
          </ActionButton>
        </div>
      </div>

      {!member && <div className="panel">
        <div className="panel-h">
          <h3>{t("Source")}</h3>
        </div>
        <div className="form">
          <div className="form-row">
            <label>{t("Origin")}</label>
            <span className="mono">{app.origin_source?.repo_url || app.origin_source?.type || "—"}</span>
          </div>
          <div className="form-row">
            <label>{t("Branch")}</label>
            <span className="mono">{app.origin_source?.repo_branch || "—"}</span>
          </div>
          <div className="form-row">
            <label>{t("Commit")}</label>
            <span className="mono">{app.build_source?.commit_sha?.slice(0, 12) || "—"}</span>
          </div>
        </div>
        <div className="form"><SourceSyncStatus app={app} now={observedNow} /></div>
        <div className="form-foot">
          <button type="button" className="btn ghost" onClick={() => router.refresh()}>{t('Refresh')}</button>
          <ActionButton
            className="btn"
            confirm={t("Rebuild from source and deploy?")}
            onAction={() => callConsole(`${APP(app.id)}/rebuild`, { body: {} })}
            onDone={() => router.refresh()}
          >
            {t("Rebuild")}
          </ActionButton>
        </div>
      </div>}

      {spec.persistent_storage && <StorageCapacityPanel key={`storage-${app.id}`} app={app} />}
      <ServiceBackups key={app.id} app={app} />

      <section className="panel danger-zone" aria-labelledby="service-actions-title">
        <div className="panel-h">
          <h3 id="service-actions-title">{t("Service actions")}</h3>
        </div>
        <div className="danger-row">
          <div className="danger-txt">
            <div className="nm">{t("Restart service")}</div>
            <div className="sub">{t("Rolling restart, keeping the replica count unchanged.")}</div>
          </div>
          <ActionButton
            className="btn"
            confirm={`${app.name} — ${t("Restart this service?")}`}
            onAction={() => callConsole(`${APP(app.id)}/restart`)}
            onDone={() => router.refresh()}
          >
            {t("Restart")}
          </ActionButton>
        </div>
        <div className="danger-row">
          <div className="danger-txt">
            <div className="nm">{paused ? t("Start service") : t("Pause service")}</div>
            <div className="sub">
              {paused
                ? t("Restore replicas to 1 and serve traffic again.")
                : t("Scale to 0, stopping external traffic but keeping the configuration.")}
            </div>
          </div>
          {paused ? (
            <ActionButton
              className="btn"
              onAction={() => callConsole(`${APP(app.id)}/scale`, { body: { replicas: 1 } })}
              onDone={() => router.refresh()}
            >
              {t("Start")}
            </ActionButton>
          ) : (
            <ActionButton
              className="btn"
              confirm={`${app.name} — ${t("Pause this service? External traffic will stop.")}`}
              onAction={() => callConsole(`${APP(app.id)}/disable`)}
              onDone={() => router.refresh()}
            >
              {t("Pause")}
            </ActionButton>
          )}
        </div>
        <div className="danger-row">
          <div className="danger-txt">
            <div className="nm">{t("Delete service")}</div>
            <div className="sub">{t("Permanently delete this service and its resources. This cannot be undone.")}</div>
          </div>
          <button type="button" className="btn danger" onClick={() => setConfirmDelete(true)}>
            {t("Delete")}
          </button>
        </div>
      </section>

      {confirmDelete && (
        <ConfirmDialog
          title={t("Delete service")}
          danger
          confirmLabel={t("Permanently delete")}
          body={
            <>
              {t("Delete service")} <span className="mono">{app.name}</span>
              {t("? This action cannot be undone and will remove all related resources.")}
            </>
          }
          onCancel={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await callConsole(`${APP(app.id)}?force=true`, { method: "DELETE" });
            onDeleted();
          }}
        />
      )}
    </>
  );
}

function NodeLossSettings({ app }: { app: ConsoleAppDetail }) {
  const t = useT();
  const router = useRouter();
  const configured = app.spec?.node_loss;
  const [mode, setMode] = useState(configured?.mode ?? "legacy");
  const [seconds, setSeconds] = useState(String(configured?.toleration_seconds ?? 300));
  const changed = mode !== (configured?.mode ?? "legacy") ||
    (mode === "replace" && Number(seconds) !== (configured?.toleration_seconds ?? 300));
  return (
    <div className="panel">
      <div className="panel-h"><h3>{t("Node loss policy")}</h3></div>
      <div className="form">
        <div className="form-row">
          <label>{t("Configured policy")}</label>
          <span>{configured?.mode === "wait" ? t("Wait for the original node") : configured?.mode === "replace" ? t("Allow replacement") : t("Legacy Kubernetes behavior")}</span>
        </div>
        <div className="form-row">
          <label>{t("On node loss")}</label>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="wait">{t("Wait for the original node")}</option>
            <option value="replace">{t("Allow replacement")}</option>
            <option value="legacy">{t("Legacy Kubernetes behavior")}</option>
          </select>
        </div>
        {mode === "replace" && <div className="form-row">
          <label>{t("Replacement delay (seconds)")}</label>
          <input className="input mono" type="number" min={0} max={86400} step={1} value={seconds} onChange={(e) => setSeconds(e.target.value)} />
        </div>}
        <p className="muted">{t("Wait keeps the original Pod during a node outage. Replacement permits eviction within existing placement and replica limits; it cannot guarantee that the old process has stopped.")}</p>
        <p className="muted">{t("Applying this policy deploys the app and may replace Pods. It does not add replicas, standby resources, or failover. Authorized resource consumption is billed normally. Existing Pod deletions cannot be undone.")}</p>
      </div>
      <div className="form-foot">
        <ActionButton className="btn primary" disabled={!changed}
          confirm={`${app.name}: ${t(configured?.mode === "replace" ? "Allow replacement" : configured?.mode === "wait" ? "Wait for the original node" : "Legacy Kubernetes behavior")} → ${t(mode === "replace" ? "Allow replacement" : mode === "legacy" ? "Legacy Kubernetes behavior" : "Wait for the original node")}. ${t("Applying this policy deploys the app and may replace Pods. It does not add replicas, standby resources, or failover. Authorized resource consumption is billed normally. Existing Pod deletions cannot be undone.")}`}
          onAction={() => {
          const delay = Number(seconds);
          if (mode === "replace" && (!seconds.trim() || !Number.isInteger(delay) || delay < 0 || delay > 86400)) throw new Error(t("Replacement delay must be an integer from 0 to 86400."));
          return callConsole(APP(app.id), { method: "PATCH", body: { node_loss: { mode, ...(mode === "replace" ? { toleration_seconds: delay } : {}) } } });
        }} onDone={() => router.refresh()}>{t("Deploy node loss policy")}</ActionButton>
      </div>
    </div>
  );
}

/* ===================== Database (backing) service tabs ===================== */

export function DbOverviewTab({ svc }: { svc: BackingService }) {
  const t = useT();
  return (
    <div className="panel">
      <div className="panel-h">
        <h3>{t("Overview")}</h3>
      </div>
      <div className="form">
        <div className="form-row">
          <label>{t("Type")}</label>
          <span className="mono">{svc.type || "—"}</span>
        </div>
        <div className="form-row">
          <label>{t("Status")}</label>
          <span className="mono">{svc.status || "—"}</span>
        </div>
        <div className="form-row">
          <label>{t("Owner app")}</label>
          <span className="mono">{svc.owner_app_name || svc.owner_app_id || "—"}</span>
        </div>
        <div className="form-row">
          <label>{t("Runtime")}</label>
          <span className="mono">{svc.location_label || svc.database_runtime_id || "—"}</span>
        </div>
        {(() => {
          const cc = readRuntimeCountryCode(svc.database_runtime_id, svc.location_label);
          return cc ? (
            <div className="form-row">
              <label>{t("Location")}</label>
              <CountryLabel countryCode={cc} />
            </div>
          ) : null;
        })()}
      </div>
    </div>
  );
}

export function DbFailoverTab({ svc }: { svc: BackingService }) {
  const t = useT();
  const tone = svc.continuity?.live ? "ok" : "idle";
  return (
    <div className="panel">
      <div className="panel-h">
        <h3>{t("Failover")}</h3>
      </div>
      <div className="form">
        <div className="form-row">
          <label>{t("Continuity")}</label>
          <span className={`chip ${tone}`}>{svc.continuity?.label || t("Not configured")}</span>
        </div>
        <div className="form-row">
          <label>{t("Configured")}</label>
          <span className="mono">{svc.failover_configured ? t("Yes") : t("No")}</span>
        </div>
        <div className="form-row">
          <label>{t("Target runtime")}</label>
          <span className="mono">{svc.failover_target_runtime_id || "—"}</span>
        </div>
      </div>
    </div>
  );
}
