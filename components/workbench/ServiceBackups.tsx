"use client";

import { useEffect, useRef, useState } from "react";
import Modal from "@/components/ui/Modal";
import { readConsoleResult } from "@/lib/console/response";
import { storageGiB } from "@/lib/fugue/account-storage";
import type { ConsoleAppDetail } from "@/lib/fugue/console";
import { executableDrill, maxRetentionDays, type BackupAction, type BackupPlan, type BackupRow, type Drill, type RetentionImpact } from "@/lib/fugue/service-backups";
import { useT } from "@/lib/i18n/client";
import type { TranslateFn } from "@/lib/i18n/translate";
import { ConfirmDialog, useEndpointData } from "./shared";

const states = {
  disabled: "Off", waiting: "Waiting for the first point", protected: "Remote point verified",
  stale: "Review overdue backup", blocked: "Backup blocked", unknown: "Verification unavailable",
};
const progress: Record<string, string> = {
  verify_remote: "Checking the remote backup", restore_volume: "Restoring a separate volume",
  verify_blocks: "Verifying the restored data", cleanup: "Removing the temporary copy",
};
const issues: Record<string, string> = {
  backup_source_unverified: "The service volume could not be verified.",
  backup_source_changed: "The volume changed. Review the backup policy.",
  backup_repository_unavailable: "The backup destination is unavailable.",
  backup_snapshot_unsupported: "Online backup is unavailable for this volume.",
  restore_overlap_capacity_required: "Not enough space for a separate copy. Your capacity will stay unchanged.",
  restore_isolation_unavailable: "Isolated recovery is unavailable for this service.",
};
function timestamp(value?: string) {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 19).replace("T", " ") + " UTC" : "—";
}
function retention(row: BackupRow, t: TranslateFn) {
  const days = row.retention?.mode === "count" ? 0 : row.retention?.retain_days;
  const count = row.retention?.mode === "days" ? 0 : row.retention?.retain_count || row.count;
  if (days && count) return t("{days} days or {count} copies, whichever expires first", { days, count });
  if (days) return t("{days} days", { days });
  if (count) return t("{count} copies", { count });
  return "—";
}

export default function ServiceBackups({ app }: { app: ConsoleAppDetail }) {
  const t = useT();
  const url = "/api/console/apps/" + encodeURIComponent(app.id) + "/backups";
  const files = Boolean(app.spec?.persistent_storage || app.storage_summary);
  const postgres = app.backing_services?.some(service =>
    service.type === "postgres" && service.status !== "deleted" && (!service.owner_app_id || service.owner_app_id === app.id));
  const { data, error, loading, refresh } = useEndpointData<BackupRow[]>(files || postgres ? url : null);
  if (!files && !postgres) return null;
  return (
    <section className="panel" aria-labelledby="backup-heading">
      <div className="panel-h">
        <h3 id="backup-heading">{t("Backups and recovery")}</h3>
        <button type="button" className="btn ghost" onClick={refresh} disabled={loading}>{t("Refresh")}</button>
      </div>
      {loading && !data && <div className="form" role="status">{t("Loading…")}</div>}
      {(error || (!loading && !data?.length)) && <div className="form" role="alert">{t("Backup status is unavailable. Refresh to check again.")}</div>}
      {data?.filter(row => row.kind === "persistent-storage" ? files : postgres).map(row => (
        <Target key={row.policy ?? row.kind} row={row} url={url} app={app.name} refresh={refresh} disabled={loading || !!error} />
      ))}
      {files && postgres && <div className="form sub">{t("Files and PostgreSQL have separate recovery points.")}</div>}
    </section>
  );
}

type Review = { type: "backup" | "configure" | "preview"; id: string; plan?: BackupPlan; impact?: RetentionImpact; days?: number };
function Target({ row, url, app, refresh, disabled }: {
  row: BackupRow; url: string; app: string; refresh: () => void; disabled: boolean;
}) {
  const t = useT();
  const [review, setReview] = useState<Review>();
  const [days, setDays] = useState("7");
  const [notice, setNotice] = useState("");
  const [drill, setDrill] = useState<Drill>();
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const title = row.kind === "persistent-storage" ? t("Service files") :
    row.engine === "logical-pgdump" ? t("PostgreSQL logical export") :
    row.engine === "longhorn-snapshot" ? t("PostgreSQL volume snapshot") : "PostgreSQL";
  const running = drill?.id && !["failed", "succeeded", "canceled"].includes(drill.status ?? "");
  const point = row.recoveryPoint;
  const verifiedDrill = row.drill === "succeeded" && row.drillAt && row.samePoint;
  const cannotAct = busy || disabled || !!running;

  useEffect(() => {
    if (!running || !drill?.id) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await readConsoleResult<Drill>(await fetch(url + "?drill=" + encodeURIComponent(drill.id!), {
          signal: controller.signal, cache: "no-store", redirect: "error",
        }));
        if (controller.signal.aborted) return;
        setDrill(result);
        if (["succeeded", "failed", "canceled"].includes(result.status ?? "")) {
          setNotice(result.status === "succeeded" && result.verified_at && result.verification === "remote_block_map_verified"
            ? "Isolated copy verified and removed. Live data is unchanged." : "Recovery was not verified. Live data is unchanged.");
          refresh();
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
        setNotice("Waiting for a recovery update.");
      }
      timer = setTimeout(poll, 5000);
    };
    timer = setTimeout(poll, 2500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url, running, drill?.id, refresh]);

  async function send<T>(action: BackupAction, id: string) {
    if (guard.current) throw new Error(t("A request is already pending."));
    guard.current = true;
    setBusy(true);
    try {
      return await readConsoleResult<T>(await fetch(url, {
        method: "POST", redirect: "error", headers: { "Content-Type": "application/json", "Idempotency-Key": id },
        body: JSON.stringify(action),
      }));
    } finally {
      setBusy(false);
      guard.current = false;
    }
  }
  async function preview() {
    if (!row.artifact) return;
    setNotice("");
    try {
      const plan = await send<BackupPlan>({ action: "preview", artifact: row.artifact }, crypto.randomUUID());
      setReview({ type: "preview", id: crypto.randomUUID(), plan });
    } catch {
      setNotice("Could not verify this recovery point. Refresh and try again.");
    }
  }
  function close() { setReview(undefined); }
  const plan = review?.plan;
  const details = plan && (
    <>
      <p style={{ overflowWrap: "anywhere" }}><strong>{app}</strong> · {title}</p>
      <p>{t("Recovery point")} · {timestamp(point)}</p>
      <p>{t("Temporary capacity")} · {storageGiB(plan.temporary_bytes)}</p>
      <p>{t("Preview expires")} · {timestamp(plan.expires_at)}</p>
      <p>{t("The isolated copy is checked and removed. No live data is replaced, no service is stopped and there is no extra charge.")}</p>
      <p>{t("Other services and databases stay unchanged. Changes after the recovery point are absent from the copy.")}</p>
      {plan.blockers.map(code => <p role="alert" className="wb-alert err" key={code}>{t(issues[code] ?? "Isolated recovery is unavailable for this service.")}</p>)}
    </>
  );

  return (
    <div className="form">
      <div className="form-row"><strong>{title}</strong><span>{t(states[row.state] ?? states.unknown)}</span></div>
      {row.policy && <div className="form-row">
        <span>{t("Schedule / retention")}</span>
        <span>{row.schedule === "0 2 * * *" ? t("Daily at 02:00 UTC") : (row.schedule ? row.schedule + " UTC" : "—")} · {retention(row, t)}</span>
      </div>}
      {row.blocker && <p className="sub">{t(issues[row.blocker] ?? "The service volume could not be verified.")}</p>}
      {row.engine === "logical-pgdump" && <p className="sub">{t("Logical exports use database resources.")}</p>}
      {row.engine === "file-archive" && <p className="sub">{t("Consistency of a live file archive is unknown.")}</p>}
      {(row.policy || point) && <>
        {!point && row.lastSuccess && <div className="form-row">
          <span>{t("Last completed backup")}</span><span className="mono">{timestamp(row.lastSuccess)}</span>
        </div>}
        <div className="form-row"><span>{t("Recovery point")}</span><span className="mono">{timestamp(point)}</span></div>
        <div className="form-row"><span>{t("Remote verification")}</span><span className="mono">{timestamp(row.verified)}</span></div>
        {row.logical !== undefined && <div className="form-row">
          <span>{t("Data size / uploaded")}</span>
          <span className="mono">{storageGiB(row.logical)} / {storageGiB(row.uploaded)}</span>
        </div>}
        {row.metering === "shared_repository" && <p className="sub">{t("Uploaded bytes do not determine the storage charge.")}</p>}
        {row.billable !== undefined && <div className="form-row">
          <span>{t("Billable backup storage")}</span><span className="mono">{storageGiB(row.billable)}</span>
        </div>}
        <div className="form-row"><span>{t("Recovery drill")}</span><span>{verifiedDrill ? timestamp(row.drillAt)
          : t(row.drill === "failed" ? "Last drill failed" : row.drill === "running" ? "In progress" : "Not tested for this point")}</span></div>
        {row.consistency === "crash_consistent" && <p className="sub">{t("Crash-consistent snapshot. Application startup has not been verified.")}</p>}
        {row.lastFailure && <p className="wb-alert err" style={{ overflowWrap: "anywhere" }}>{t("Last backup failed")} · {issues[row.lastFailure] ? t(issues[row.lastFailure]) : row.lastFailure}</p>}
      </>}
      {row.actions.length > 0 && <div className="form-foot" style={{ flexWrap: "wrap", paddingInline: 0 }}>
        {row.actions.includes("configure") && <button type="button" className="btn" disabled={cannotAct}
          onClick={() => { setDays(String(row.retention?.retain_days ?? 7)); setReview({ type: "configure", id: crypto.randomUUID() }); }}>
          {t(row.enabled ? "Edit daily backup" : "Set up daily backup")}
        </button>}
        {row.actions.includes("backup") && <button type="button" className="btn" disabled={cannotAct}
          onClick={() => setReview({ type: "backup", id: crypto.randomUUID() })}>{t("Back up now")}</button>}
        {row.actions.includes("preview_clone") && <button type="button" className="btn primary" disabled={cannotAct}
          onClick={() => void preview()}>{t("Restore to isolated copy")}</button>}
      </div>}
      {running && <p role="status">{t(progress[drill?.stage ?? ""] ?? "Waiting for a recovery update.")}</p>}
      {notice && <p role="status">{t(notice)}</p>}

      {review?.type === "configure" && <ConfirmDialog key={review.id} title={t("Daily online backup")} danger={!!review.impact}
        confirmLabel={t(review.impact ? "Confirm shorter retention" : "Save daily backup")} onCancel={close}
        body={<>
          <p style={{ overflowWrap: "anywhere" }}>{app} · {title} · {t("Daily at 02:00 UTC")}</p>
          <p>{t("The latest recovery point is always kept. Remote storage may incur charges.")}</p>
          {review.impact ? <>
            <p role="alert">{t("Keeping {days} days makes {count} more recovery points eligible for deletion now.", {
              days: review.days!, count: review.impact.count,
            })}</p>
            <p>{t("Charges change only after cleanup is verified. Up to 25 affected IDs are shown.")}</p>
            <ul className="mono" style={{ overflowWrap: "anywhere" }}>{review.impact.ids.map(id => <li key={id}>{id}</li>)}</ul>
          </> : <label>{t("Retention in days")} <input disabled={busy} type="number" className="input mono" min={1} max={maxRetentionDays} step={1} value={days}
            onChange={event => setDays(event.currentTarget.value)} /></label>}
        </>}
        onConfirm={async () => {
          if (!row.backend || !/^\d+$/.test(days) || +days < 1 || +days > maxRetentionDays) throw new Error(t("Enter 1 to {max} days.", { max: maxRetentionDays }));
          const result = await send<{ id?: string; review?: RetentionImpact }>({ action: "configure",
            days: review.days ?? +days, policy: row.policy, backend: row.backend, digest: review.impact?.digest }, review.id);
          if (result.review && !review.impact) {
            setReview({ type: "configure", id: crypto.randomUUID(), days: +days, impact: result.review });
            return;
          }
          if (!result.id) throw new Error(t("Refresh the backup settings."));
          close(); refresh(); setNotice("Backup schedule saved.");
        }} />}
      {review?.type === "backup" && <ConfirmDialog title={t("Back up now")} confirmLabel={t("Start backup")} onCancel={close}
        body={<><p style={{ overflowWrap: "anywhere" }}>{app} · {title}</p><p>{t("This creates a new recovery point. Remote storage may incur charges.")}</p></>}
        onConfirm={async () => {
          if (!row.policy) throw new Error(t("Refresh the backup settings."));
          const result = await send<{status?: string}>({ action: "backup", policy: row.policy }, review.id);
          close(); refresh(); setNotice(result.status === "blocked" ? "Backup blocked." : "Backup request accepted. Refresh to check progress.");
        }} />}
      {review && plan && (executableDrill(plan, Date.now()) && row.actions.includes("execute_clone") && plan.artifact_id === row.artifact ?
        <ConfirmDialog title={t("Verify an isolated copy")} body={details} confirmLabel={t("Start recovery drill")} onCancel={close}
          onConfirm={async () => {
            if (disabled || !executableDrill(plan, Date.now()) || !row.actions.includes("execute_clone") || row.artifact !== plan.artifact_id) throw new Error(t("Preview expired. Request a new preview."));
            const result = await send<Drill>({ action: "execute", plan: plan.id!, digest: plan.plan_digest! }, review.id);
            setDrill(result); close(); refresh();
          }} /> :
        <Modal title={t("Recovery preview")} onDismiss={close}>
          <div className="modal-h"><h3>{t("Recovery preview")}</h3></div>
          <div className="modal-b">{details}{!plan.blockers.length && <p>{t("Preview expired. Request a new preview.")}</p>}</div>
          <div className="modal-f"><button className="btn" type="button" onClick={close}>{t("Close")}</button></div>
        </Modal>)}
    </div>
  );
}
