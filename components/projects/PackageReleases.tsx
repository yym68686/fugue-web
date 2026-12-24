"use client";

import { useEffect, useState, type FormEvent } from "react";
import Modal from "@/components/ui/Modal";
import { DetailDialog } from "@/components/ui/DetailDialog";
import CopyValue from "@/components/ui/CopyValue";
import { callConsole, ConfirmDialog, RefreshButton, useEndpointData } from "@/components/workbench/shared";
import { fmtBytes, fmtDate } from "@/lib/format";
import { availableActions, downloadURL, type Action, type Release, type ReleaseList } from "@/lib/fugue/package-releases";
import { useT } from "@/lib/i18n/client";

const labels: Record<string, string> = {
  building: "Building", ready: "Ready to publish", publishing: "Publishing", published: "Published",
  failed: "Failed", cancelled: "Cancelled", expired: "Worker lease expired", queued: "Waiting for worker",
  running: "Running", succeeded: "Succeeded", publish: "Publish", retry: "Retry failed jobs",
  cancel: "Cancel build", enqueue: "New build", claimed: "Worker connected", approved: "Publication approved",
  enqueued: "Build queued", retried: "Retry requested", lease_expired: "Worker lease expired",
  source_failed: "Source verification failed", build_failed: "Build failed", verify_failed: "Artifact verification failed",
  test_failed: "Tests failed", upload_failed: "Upload failed", publish_failed: "Publication failed",
  timeout_failed: "Timed out", interrupted_failed: "Interrupted",
};
const targets = ["linux-x64", "windows-x64", "darwin-arm64", "linux-arm64", "windows-arm64", "darwin-x64"];

function ReleaseDetails({ row, onDismiss }: { row: Release; onDismiss: () => void }) {
  const t = useT();
  const published = row.jobs.find((job) => job.target === "publish" && job.state === "succeeded");
  const files = (published ? [published] : row.jobs).flatMap((job) => job.artifacts ?? []);
  return (
    <DetailDialog title={row.repository + " · v" + row.version} onDismiss={onDismiss} wide>
      <CopyValue value={row.revision} label={t("Commit")} />
      <div className="table-scroll">
        <table className="tbl">
          <thead><tr><th>{t("Target")}</th><th>{t("Status")}</th><th>{t("Attempts")}</th><th>{t("Lease expires")}</th></tr></thead>
          <tbody>{row.jobs.map((job) => (
            <tr key={job.target}><td>{job.target === "publish" ? t("Publish") : job.target}</td>
              <td>{t(labels[job.state])}</td><td>{job.attempt}</td><td>{job.expires_at ? fmtDate(job.expires_at) : "—"}</td></tr>
          ))}</tbody>
        </table>
      </div>
      {files.length > 0 && <>
        <h3>{published ? t("Release downloads") : t("Build artifacts")}</h3>
        <div className="table-scroll"><table className="tbl">
          <tbody>{files.map((file) => {
            const url = downloadURL(file.url);
            return <tr key={file.name}><td>{url ? <a href={url} target="_blank" rel="noopener noreferrer">{file.name}</a> : file.name}</td>
              <td>{fmtBytes(file.size)}</td><td><CopyValue value={file.sha256} label="SHA-256" /></td></tr>;
          })}</tbody>
        </table></div>
      </>}
      <h3>{t("Release events")}</h3>
      <div className="table-scroll"><table className="tbl">
        <tbody>{row.events.slice().reverse().map((event, i) =>
          <tr key={i}><td>{fmtDate(event.at)}</td><td>{event.target || "—"}</td><td>{t(labels[event.event] ?? event.event)}</td></tr>
        )}</tbody>
      </table></div>
    </DetailDialog>
  );
}

export default function PackageReleases({ projectId }: { projectId: string }) {
  const t = useT();
  const path = "/projects/" + encodeURIComponent(projectId) + "/package-releases";
  const { data, refresh, loading, error } = useEndpointData<ReleaseList>("/api/console" + path);
  const [details, setDetails] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const latest = data?.releases[0];
  const active = latest && !["published", "cancelled"].includes(latest.state);
  const selected = data?.releases.find((item) => item.version === details);

  useEffect(() => {
    if (!active || loading) return;
    const timer = window.setTimeout(refresh, 15000);
    return () => window.clearTimeout(timer);
  }, [active, loading, refresh]);

  async function send(body: Action) {
    await callConsole(path, { body });
    setAction(null);
    refresh();
  }

  async function enqueue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const targets = form.getAll("targets").map(String);
    if (!targets.length) return setFailure(t("Choose at least one target."));
    setBusy(true);
    setFailure("");
    try {
      await send({ action: "enqueue", repository: String(form.get("repository")).trim(),
        revision: String(form.get("revision")).trim(), version: String(form.get("version")).trim(),
        targets, automatic: form.has("automatic") });
    } catch (e) {
      setFailure(e instanceof Error ? e.message : t("Action failed."));
    } finally { setBusy(false); }
  }

  return <>
    <div className="phead">
      <h1>{t("Builds and releases")}</h1>
      <div className="actions">
        <RefreshButton onClick={refresh} />
        {data?.canManage && !active && <button type="button" className="btn primary" disabled={loading || !!error}
          onClick={() => { setFailure(""); setAction({ action: "enqueue", version: "" }); }}>{t("New build")}</button>}
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {!!data?.workers?.length && <section className="project-overview" aria-label={t("Build workers")}>
      <div className="pstat">
        {data.workers.map((worker) => (
          <div key={worker.target} className="pstat-item">
            <span className="pstat-k">{worker.target} · {t("Last contact")}</span>
            <span className="pstat-v">{worker.last_contact ? fmtDate(worker.last_contact) : t("Awaiting first contact")}</span>
          </div>
        ))}
      </div>
    </section>}
    {!data && loading && <p role="status">{t("Loading…")}</p>}
    {data?.releases.length === 0 && <p className="empty">{t("No software releases yet.")}</p>}
    {!!data?.releases.length && <div className="table-scroll">
      <table className="tbl">
        <thead><tr><th>{t("Version")}</th><th>{t("Repository")}</th><th>{t("Commit")}</th><th>{t("Targets")}</th>
          <th>{t("Status")}</th><th>{t("Created")}</th><th>{t("Actions")}</th></tr></thead>
        <tbody>{data.releases.map((row) => {
          const builds = row.jobs.filter((job) => job.target !== "publish");
          const queued = row.jobs.filter((job) => job.state === "queued");
          return <tr key={row.version}>
            <td><button type="button" className="btn sm" onClick={() => setDetails(row.version)}>v{row.version}</button></td>
            <td>{row.repository}</td><td><code title={row.revision}>{row.revision.slice(0, 10)}</code></td>
            <td>{builds.filter((job) => job.state === "succeeded").length} / {builds.length}</td>
            <td>{t(labels[row.state])}{queued.length > 0 && row.state !== "failed" &&
              <div className="meta">{t("Waiting for worker")} · {queued.map((j) => j.target).join(", ")}</div>}</td>
            <td>{fmtDate(row.created_at)}</td>
            <td><div className="actions">
              <button type="button" className="btn sm" onClick={() => setDetails(row.version)}>{t("Details")}</button>
              {data.canManage && row === latest && availableActions(row).map((kind) =>
                <button type="button" key={kind} disabled={!!error} className={kind === "cancel" ? "btn sm" : "btn sm primary"}
                  onClick={() => setAction({ action: kind, version: row.version })}>{t(labels[kind])}</button>)}
            </div></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    {selected && <ReleaseDetails row={selected} onDismiss={() => setDetails("")} />}
    {action?.action === "enqueue" && <Modal title={t("New build")} onDismiss={() => setAction(null)} dismissDisabled={busy}>
      <form onSubmit={enqueue}>
        <div className="modal-h"><h3>{t("New build")}</h3></div>
        <div className="modal-b form">
          <label className="form-row">{t("Repository")}<input name="repository" className="input" required placeholder="owner/repository" defaultValue={latest?.repository} /></label>
          <label className="form-row">{t("Commit")}<input name="revision" className="input" required pattern="[a-f0-9]{40}" placeholder={t("Full commit SHA")} /></label>
          <label className="form-row">{t("Version")}<input name="version" className="input" required pattern="[0-9]+[.][0-9]+[.][0-9]+" placeholder="1.0.0" /></label>
          <fieldset style={{ border: 0, padding: 0 }}><legend>{t("Targets")}</legend>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginBlock: 12 }}>
              {targets.map((target) => <label key={target}><input type="checkbox" name="targets" value={target}
                defaultChecked={latest?.jobs.some((job) => job.target === target)} /> {target}</label>)}
            </div>
          </fieldset>
          <label><input type="checkbox" name="automatic" /> {t("Publish automatically when all builds pass")}</label>
          {failure && <p role="alert">{failure}</p>}
        </div>
        <div className="modal-f">
          <button type="button" className="btn" disabled={busy} onClick={() => setAction(null)}>{t("Cancel")}</button>
          <button type="submit" className="btn primary" disabled={busy}>{t("Queue build")}</button>
        </div>
      </form>
    </Modal>}
    {action && action.action !== "enqueue" && <ConfirmDialog title={t(labels[action.action])}
      body={latest?.repository + " · v" + action.version} danger={action.action === "cancel"}
      onCancel={() => setAction(null)} onConfirm={() => send(action)} />}
  </>;
}
