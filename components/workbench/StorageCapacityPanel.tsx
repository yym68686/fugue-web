"use client";

import { useState } from "react";
import Link from "next/link";
import type { ConsoleAppDetail } from "@/lib/fugue/console";
import { readConsoleResult } from "@/lib/console/response";
import StorageReservation from "@/components/StorageReservation";
import { capacityApproval, capacityBytes, capacityQuery, type Capacity, type ReservationChoice } from "@/lib/fugue/storage-capacity";
import { useT } from "@/lib/i18n/client";
import { ConfirmDialog, useEndpointData } from "./shared";

export default function StorageCapacityPanel({ app }: { app: ConsoleAppDetail }) {
  const t = useT();
  const storage = app.spec?.persistent_storage;
  const summary = app.storage_summary;
  if (summary?.capacity_scope !== "account" && storage?.capacity_scope !== "account") {
    return <VolumeCapacity appId={app.id} />;
  }
  return (
    <section className="panel" aria-labelledby="workspace-mount">
      <div className="panel-h"><h3 id="workspace-mount">{t("Uses workspace storage")}</h3></div>
      <div className="form">
        {storage?.mounts?.map((mount) => (
          <div className="form-row" key={mount.path}>
            <span>{t("Mount directory")}</span><code>{mount.path}</code>
          </div>
        ))}
        <p className="sub">{t(summary?.state === "bound" ? "Volume attached to this service."
          : summary?.state === "unavailable" ? "Storage service unavailable." : "Verifying the service volume…")}</p>
        <Link className="btn ghost" href="/billing#application-storage">{t("Manage application storage")}</Link>
      </div>
    </section>
  );
}

function VolumeCapacity({ appId }: { appId: string }) {
  const t = useT();
  const url = `/api/console/apps/${encodeURIComponent(appId)}/storage/capacity`;
  const { data, error, loading, refresh } = useEndpointData<Capacity>(`${url}?view=allocation`);
  const [receipt, setReceipt] = useState("");
  const operation = useEndpointData<{ status: string }>(receipt ? `${url}/operations/${encodeURIComponent(receipt)}` : null);
  const effective = data?.effective;
  const verified = effective?.state === "verified";
  const pressure = effective?.shared_pressure;
  const budget = data?.budget;
  const status = operation.data?.status;
  const inFlight = receipt && (!status || !["completed", "failed", "canceled"].includes(status));

  return (
    <section className="panel" aria-labelledby="storage-capacity-title">
      <div className="panel-h">
        <h3 id="storage-capacity-title">{t("Persistent storage")}</h3>
        <button type="button" className="btn ghost" disabled={loading} onClick={refresh}>{t("Refresh")}</button>
      </div>
      <div className="form">
        {loading && <span role="status">{t("Loading…")}</span>}
        {error && <p className="wb-alert err" role="alert">{error}</p>}
        {!loading && !error && data && effective && (
          <>
            <div className="form-row">
              <span>{t("Volume limit / requested reservation")}</span>
              <span className="mono">{data.desired.storage_size} / {data.desired.storage_reservation ?? t("Unspecified")}</span>
            </div>
            <div className="form-row">
              <span>{t("Used / current write limit")}</span>
              <span className="mono">{capacityBytes(effective.used_bytes)} / {capacityBytes(effective.effective_limit_bytes)}</span>
            </div>
            <div className="form-row">
              <span>{t("Guaranteed capacity")}</span>
              <span className="mono">{verified ? capacityBytes(effective.effective_reservation_bytes) : t("Unverified")}</span>
            </div>
            {data.policy && <div className="form-row">
              <span>{t("Storage policy")}</span>
              <span>{data.policy.source === "runtime_default" ? t("Platform default") : t("Explicit selection")}</span>
            </div>}
            {effective.pending_write_limit_bytes != null && <p role="status">
              {t("Write limit awaiting confirmation")} · {capacityBytes(effective.pending_write_limit_bytes)}
            </p>}
            {budget && (
              <>
                <div className="form-row">
                  <span>{t("Tenant authorization / budget")}</span>
                  <span className="mono">{capacityBytes(budget.authorized_bytes)} / {capacityBytes(budget.limit_bytes)}</span>
                </div>
                <div className="form-row">
                  <span>{t("Available to authorize")}</span>
                  <span className="mono">{capacityBytes(budget.available_to_authorize_bytes)}</span>
                </div>
                <div className="form-row">
                  <span>{t("Used or reserved across volumes")}</span>
                  <span className="mono">{capacityBytes(budget.used_or_reserved_bytes)}</span>
                </div>
                {budget.unknown_volumes > 0 && <p className="sub">{t("Volumes awaiting verification")} · {budget.unknown_volumes}</p>}
              </>
            )}
            {effective.filesystem_capacity_bytes != null && (
              <div className="form-row"><span>{t("Filesystem capacity")}</span><span className="mono">{capacityBytes(effective.filesystem_capacity_bytes)}</span></div>
            )}
            {effective.accounting_basis === "project_blocks" && (
              <>
                {data.policy ? (
                  <>
                    <div className="form-row">
                      <span>{t("Confirmed write headroom")}</span>
                      <span className="mono">{capacityBytes(effective.write_headroom_bytes)}</span>
                    </div>
                    <div className="form-row">
                      <span>{t("Shared space status")}</span>
                      <span>{pressure === "normal" ? t("Capacity available") :
                        pressure === "warning" ? t("Running low") :
                        pressure === "blocked" ? t("New grants paused") : t("Unverified")}</span>
                    </div>
                    <p className="sub">{t("The platform adjusts the write limit automatically within the volume limit and tenant budget.")}</p>
                  </>
                ) : effective.shared_available_bytes != null && (
                  <div className="form-row">
                    <span>{t("Shared space available")}</span>
                    <span className="mono">{capacityBytes(effective.shared_available_bytes)}</span>
                  </div>
                )}
                <div className="form-row">
                  <span>{t("Inodes used / limit")}</span>
                  <span className="mono">{effective.inodes_used ?? "—"} / {effective.inode_limit ?? "—"}</span>
                </div>
                <p className="sub">{t("Other volumes can use this space. Writes may fail before the limit is reached.")}</p>
              </>
            )}
            {effective.observed_at && (
              <div className="form-row">
                <span>{t("Last observed")}</span>
                <time dateTime={effective.observed_at}>{new Date(effective.observed_at).toLocaleString()}</time>
              </div>
            )}
            {data.pending ? (
              <p role="status">{t("Pending limit / reservation")} · {data.pending.storage_size} / {data.pending.storage_reservation ?? "—"}</p>
            ) : !inFlight && verified && effective.pending_write_limit_bytes == null && data.capabilities.reservation.length > 0 ? (
              <CapacityEditor current={data} url={url} onAccepted={(id) => { setReceipt(id); refresh(); }} />
            ) : !verified && (
              <p className="sub">{effective.state === "legacy_unverified"
                ? t("Existing allocation preserved. A reservation has not been verified.")
                : t("Waiting for a verified volume and current measurements.")}</p>
            )}
          </>
        )}
        {receipt && (
          <div role="status">
            <p>{t("Storage operation")} · <code>{receipt}</code> · {status ? t(status) : "—"}</p>
            {operation.error && <p className="wb-alert err">{operation.error}</p>}
            {inFlight && <p className="sub">{t("Storage request accepted. Check the operation before restarting.")}</p>}
            <button type="button" className="btn ghost" disabled={operation.loading}
              onClick={() => { operation.refresh(); refresh(); }}>{t("Check operation")}</button>
          </div>
        )}
      </div>
    </section>
  );
}

function CapacityEditor({ current, url, onAccepted }: { current: Capacity; url: string; onAccepted: (id: string) => void }) {
  const t = useT();
  const [size, setSize] = useState(current.desired.storage_size);
  const [policy, setPolicy] = useState<ReservationChoice>("platform");
  const [query, setQuery] = useState("");
  const options = current.capabilities.reservation;
  return (
    <>
      <div className="form-row">
        <label htmlFor="capacity-limit">{t("New limit")}</label>
        <input id="capacity-limit" className="input mono" value={size} maxLength={64} placeholder="20Gi"
          onChange={(event) => { setQuery(""); setSize(event.target.value); }} />
      </div>
      <StorageReservation id="capacity-reservation" value={policy} choices={options}
        onChange={(choice) => { setQuery(""); setPolicy(choice); }} />
      <button type="button" className="btn" disabled={!size.trim() || (policy !== "platform" && !options.includes(policy))}
        onClick={() => setQuery(capacityQuery(size, policy))}>{t("Preview storage change")}</button>
      {query && <CapacityPreview key={query} url={url} query={query} onAccepted={onAccepted} />}
    </>
  );
}

function CapacityPreview({ url, query, onAccepted }: { url: string; query: string; onAccepted: (id: string) => void }) {
  const t = useT();
  const { data, loading, error, refresh } = useEndpointData<Capacity>(`${url}?view=allocation&${query}`);
  const [confirm, setConfirm] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  if (loading) return <p role="status">{t("Loading…")}</p>;
  if (!data?.plan || error) return <p role="alert" className="wb-alert err">{error ?? t("No storage plan available.")}</p>;
  const plan = data.plan;
  if (plan.action === "no_change") return <p role="status">{t("The requested capacity is already in effect.")}</p>;
  const projection = plan.budget_projection;
  const approval = capacityApproval(data, key);
  const summary = (
    <>
      <p>{t("New limit / reservation")} · <strong>{plan.target.storage_size} / {plan.target.storage_reservation ?? "—"}</strong></p>
      <p>{t("Additional tenant budget")} · {capacityBytes(plan.additional_tenant_budget_bytes)}</p>
      <p>{t("Additional physical allocation")} · {capacityBytes(plan.additional_parent_bytes)}</p>
      <p>{t("Old reservation retained")} · {capacityBytes(plan.retained_bytes)}</p>
      {projection && (
        <>
          <p>{t("Tenant authorization before / peak / after release")} · {capacityBytes(projection.before_bytes)} / {capacityBytes(projection.peak_bytes)} / {capacityBytes(projection.after_release_bytes)}</p>
          <p>{t("Budget shortfall")} · {capacityBytes(projection.shortfall_bytes)}</p>
          <p>{t("Retained generations")} · {projection.retained_generations}</p>
        </>
      )}
      {!projection && plan.peak_tenant_bytes != null && <p>{t("Peak reservation for both volumes")} · {capacityBytes(plan.peak_tenant_bytes)}</p>}
      {plan.requires_copy && <p>{t("Stop the app for copying. The old volume and its charges remain until release is verified.")}</p>}
      {plan.requires_copy && !plan.copy_space_guaranteed && <p>{t("Copy space is not guaranteed. The original volume is kept if copying fails.")}</p>}
    </>
  );
  return (
    <div aria-live="polite">
      {summary}
      {plan.blockers?.map((blocker) => (
        <p className="wb-alert err" key={blocker.code}>{blocker.code === "storage_stop_required"
          ? t("Pause this app, wait for all writers to stop, then preview again.")
          : `${blocker.reason}. ${blocker.next_action}`}</p>
      ))}
      <button type="button" className="btn ghost" onClick={() => { setKey(crypto.randomUUID()); refresh(); }}>{t("Refresh preview")}</button>
      {approval && <button type="button" className="btn primary" onClick={() => setConfirm(true)}>{t("Review replacement")}</button>}
      {approval && confirm && (
        <ConfirmDialog title={t("Replace the stopped volume?")} body={summary} danger
          confirmLabel={t("Approve downtime and replacement")} onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            const response = await fetch(url, {
              method: "POST", redirect: "error", headers: approval.headers, body: JSON.stringify(approval.body),
            });
            const receipt = await readConsoleResult<{id: string}>(response);
            setConfirm(false);
            onAccepted(receipt.id);
          }} />
      )}
    </div>
  );
}
