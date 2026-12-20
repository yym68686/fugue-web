"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { callConsole } from "@/components/workbench/shared";
import {
  storageGiB, storageIssue, storagePrice,
  type StorageQuote, type StorageReceipt, type WorkspaceCapacity,
} from "@/lib/fugue/account-storage";
import { useT } from "@/lib/i18n/client";

const endpoint = "/storage/capacity";

function StorageTime({ iso }: { iso: string }) {
  const stamp = new Date(iso);
  if (!Number.isFinite(stamp.getTime())) return <>—</>;
  return <time dateTime={iso}>{stamp.toISOString().slice(0, 19).replace("T", " ")} UTC</time>;
}

export function WorkspaceStorage({ capacity }: { capacity: WorkspaceCapacity }) {
  const t = useT();
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<StorageQuote>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [order, setOrder] = useState(capacity.change_id);
  const [uncertain, setUncertain] = useState(false);
  const current = Number(BigInt(capacity.capacity_bytes) / BigInt(1073741824));
  const target = Number(amount);
  const valid = /^\d+$/.test(amount) && Number.isSafeInteger(target) && target > current && target <= 1073741824;
  const pending = order || capacity.change_id;
  const blocked = capacity.state === "stale" || capacity.state === "unavailable" || capacity.state === "files_full";
  const pendingTarget = capacity.pending_capacity_bytes ?? (order && quote ? String(BigInt(quote.targetGiB) * BigInt(1073741824)) : undefined);

  useEffect(() => {
    if (!pending) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 1800;
    async function poll() {
      try {
        const receipt = await callConsole<StorageReceipt>(endpoint + "?order=" + encodeURIComponent(pending!), { method: "GET" });
        if (stopped) return;
        if (receipt.state === "completed" || receipt.state === "blocked") {
          router.refresh();
          if (receipt.state === "blocked") setError("The platform is verifying this order. Your confirmed capacity remains available.");
          return;
        }
      } catch {
        if (!stopped) setError("Waiting for an updated storage receipt.");
      }
      delay = Math.min(15000, delay * 1.5);
      if (!stopped) timer = setTimeout(poll, delay);
    }
    timer = setTimeout(poll, delay);
    return () => { stopped = true; clearTimeout(timer); };
  }, [pending, router]);

  async function review() {
    if (!valid || busy || pending || blocked) return;
    setError("");
    setQuote(undefined);
    setBusy(true);
    try {
      setQuote(await callConsole<StorageQuote>(endpoint, { body: { targetGiB: target }, redirect: "error" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Storage could not be verified. Refresh before continuing.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!quote?.approval || busy || pending) return;
    setBusy(true);
    setError("");
    try {
      const result = await callConsole<StorageReceipt>(endpoint, { body: { approval: quote.approval }, redirect: "error" });
      setOrder(result.id);
      setUncertain(false);
      router.refresh();
    } catch (err) {
      setUncertain(true);
      setError(err instanceof Error ? err.message : "Waiting for an updated storage receipt.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" id="application-storage" aria-labelledby="application-storage-title">
      <div className="panel-h">
        <h3 id="application-storage-title">{t("Application storage")}</h3>
        <button className="btn ghost" type="button" disabled={busy} onClick={() => router.refresh()}>{t("Refresh")}</button>
      </div>
      <form className="form" onSubmit={(event) => { event.preventDefault(); if (!quote) void review(); }}>
        {current > 0 && (
          <>
            <div className="form-row">
              <span>{t("Current capacity")}</span>
              <strong className="mono">{storageGiB(capacity.capacity_bytes)}</strong>
            </div>
            {capacity.used_bytes !== undefined && capacity.remaining_bytes !== undefined ? (
              <>
                <div className="form-row">
                  <span>{t("Used / remaining")}</span>
                  <span className="mono">{storageGiB(capacity.used_bytes)} / {storageGiB(capacity.remaining_bytes)}</span>
                </div>
                <progress style={{ width: "100%", accentColor: capacity.state === "full" ? "var(--err)" : "var(--accent)" }} aria-label={t("Used storage")}
                  value={Number(BigInt(capacity.used_bytes) * BigInt(10000) / BigInt(capacity.capacity_bytes))} max={10000} />
              </>
            ) : <p className="sub" role="status">{t(capacity.state === "unavailable" ? "Storage service unavailable." : "Updating storage usage…")}</p>}
            <p className="sub">{t("Retained data continues to use space. Deleting the last service does not stop billing.")}</p>
            {capacity.independent_commitments_bytes !== undefined && (
              <p className="sub">{t("Other storage commitments")} · {storageGiB(capacity.independent_commitments_bytes)}</p>
            )}
            {capacity.file_limit && <p className="sub">{t("Files and directories")} · {capacity.files_used ?? "—"} / {capacity.file_limit}</p>}
            {capacity.observed_at && <p className="sub">{t("Last verified")} · <StorageTime iso={capacity.observed_at} /></p>}
          </>
        )}
        {capacity.state === "full" && <p role="alert" className="wb-alert err">{t(storageIssue("storage_account_full"))}</p>}
        {capacity.state === "files_full" && <p role="alert" className="wb-alert err">{t(storageIssue("storage_account_files_full"))}</p>}
        {pending ? (
          <p role="status">{t("Awaiting confirmation of {capacity}", { capacity: storageGiB(pendingTarget) })}</p>
        ) : !blocked && (
          <>
            <p className="sub">{t("Eligible applications share this capacity and keep their files separate. Independent volumes are counted separately.")}</p>
            <div className="form-row">
              <label htmlFor="application-gib">{t("Application storage (GiB)")}</label>
              <input className="input mono" id="application-gib" type="number" min={current + 1} max={1073741824} step={1}
                required disabled={busy || uncertain} value={amount}
                onChange={(event) => { setAmount(event.target.value); setQuote(undefined); setError(""); }} />
            </div>
            {current > 0 && <p className="sub">{t("Only increases are available.")}</p>}
            {!quote && <div className="form-foot">
              <button className="btn primary" type="submit" disabled={busy || !valid}>{t("Review storage price")}</button>
            </div>}
            {quote && (
              <>
                <div className="form-row"><span>{t("Application storage")}</span><strong>{quote.previousGiB} → {quote.targetGiB} GiB</strong></div>
                <div className="form-row"><span>{t("Other storage commitments")}</span><span>{storageGiB(quote.otherBytes)}</span></div>
                <div className="form-row"><span>{t("Total paid storage")}</span><span>{quote.totalGiB} → {quote.targetTotalGiB} GiB</span></div>
                <div className="form-row"><span>{t("Hourly change")}</span><strong>{storagePrice(quote.hourly, quote.currency)}</strong></div>
                <div className="form-row"><span>{t("Estimated monthly change")}</span><span>{storagePrice(quote.monthly, quote.currency)}</span></div>
                {quote.fileLimit && <p className="sub">{t("File and directory limit")} · {quote.fileLimit}</p>}
                {quote.activates && <p>{t("Delivery starts billing for the entire managed resource package, even before the first service is created.")}</p>}
                {quote.hourly === "0" && <p>{t("Your current hourly rate will not change.")}</p>}
                {quote.approval ? <p className="sub">{t("The new price starts after delivery is verified.")} {t("Quote expires")} · <StorageTime iso={quote.expires} /></p>
                  : <p role="alert" className="wb-alert err">{t(storageIssue(quote.blocker))}</p>}
                <div className="form-foot">
                  <button className="btn ghost" type="button" disabled={busy}
                    onClick={() => { setQuote(undefined); setUncertain(false); setError(""); router.refresh(); }}>{t("Review again")}</button>
                  {quote.approval && <button className="btn primary" type="button" disabled={busy}
                    onClick={() => void confirm()}>{t(uncertain ? "Retry this order" : "Confirm capacity and price")}</button>}
                </div>
              </>
            )}
          </>
        )}
        {error && <p className="wb-alert err" role="alert">{t(error)}</p>}
      </form>
    </section>
  );
}
