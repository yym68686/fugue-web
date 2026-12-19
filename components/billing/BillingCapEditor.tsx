"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { callConsole } from "@/components/workbench/shared";
import {
  estimateManagedCap,
  managedCapFromSummary,
  readManagedCapDraft,
  sameManagedCap,
} from "@/lib/billing/managed-cap";
import type { BillingSummary } from "@/lib/fugue/console";
import { useT } from "@/lib/i18n/client";

export function BillingCapEditor({ initial, computeOnly = false }: { initial: BillingSummary; computeOnly?: boolean }) {
  const t = useT();
  const router = useRouter();
  const [savedCap, setSavedCap] = useState(() => managedCapFromSummary(initial.managed_cap));
  const [cpuCores, setCpuCores] = useState(() => String(savedCap.cpuMillicores / 1000));
  const [memoryGiB, setMemoryGiB] = useState(() => String(savedCap.memoryMebibytes / 1024));
  const [storageGiB, setStorageGiB] = useState(() => String(savedCap.storageGibibytes));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = readManagedCapDraft(cpuCores, memoryGiB, storageGiB);
  const estimate = draft && estimateManagedCap(draft, initial.price_book);
  const dirty = !draft || !sameManagedCap(draft, savedCap);

  function edit(setter: (value: string) => void, value: string) {
    setter(value);
    setError(null);
  }

  async function save() {
    if (saving || !dirty || !draft || !estimate) return;
    setSaving(true);
    setError(null);
    try {
      const next = await callConsole<BillingSummary>("/billing", {
        method: "PATCH",
        body: computeOnly ? { cpuMillicores: draft.cpuMillicores, memoryMebibytes: draft.memoryMebibytes } : draft,
      });
      const confirmed = managedCapFromSummary(next.managed_cap);
      setSavedCap(confirmed);
      setCpuCores(String(confirmed.cpuMillicores / 1000));
      setMemoryGiB(String(confirmed.memoryMebibytes / 1024));
      setStorageGiB(String(confirmed.storageGibibytes));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? t(err.message) : t("Save failed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="panel">
      <div className="panel-h">
        <h3>{t(computeOnly ? "Compute limits" : "Resource caps")}</h3>
        <div className="tail eyebrow">{t("Billed hourly")}</div>
      </div>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="form-row">
          <label htmlFor="cap-cpu">{t("CPU (cores)")}</label>
          <input
            id="cap-cpu"
            className="input mono"
            type="number"
            min={0}
            step={0.001}
            required
            value={cpuCores}
            disabled={saving}
            onChange={(e) => edit(setCpuCores, e.target.value)}
          />
        </div>
        <div className="form-row">
          <label htmlFor="cap-memory">{t("Memory (GiB)")}</label>
          <input
            id="cap-memory"
            className="input mono"
            type="number"
            min={0}
            step={1 / 1024}
            required
            value={memoryGiB}
            disabled={saving}
            onChange={(e) => edit(setMemoryGiB, e.target.value)}
          />
        </div>
        {!computeOnly && <div className="form-row">
          <label htmlFor="cap-storage">{t("Storage (GiB)")}</label>
          <input
            id="cap-storage"
            className="input mono"
            type="number"
            min={0}
            step={1}
            required
            value={storageGiB}
            disabled={saving}
            onChange={(e) => edit(setStorageGiB, e.target.value)}
          />
        </div>}
        {!estimate && (
          <div role="alert" className="wb-alert err" style={{ marginBottom: 0 }}>
            {t(draft
              ? "The estimated cost exceeds the supported range."
              : "Resource caps must be non-negative whole numbers in millicores, MiB, and GiB.")}
          </div>
        )}
        {error && (
          <div role="alert" className="wb-alert err" style={{ marginBottom: 0 }}>
            {error}
          </div>
        )}
        <div className="form-foot" style={{ padding: 0, border: "none" }}>
          <button type="submit" className="btn primary" disabled={saving || !dirty || !estimate}>
            {saving ? t("Saving…") : t("Save caps")}
          </button>
        </div>
      </form>
    </div>
  );
}

