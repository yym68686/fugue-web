"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { translateRuntimeStatus } from "@/lib/i18n/status";
import type { ConsoleAppDetail } from "@/lib/fugue/console";
import { fmtDate } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

export default function AppReleaseOverview({ evidence }: { evidence: ConsoleAppDetail["release_explanation"] }) {
  const t = useT();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  if (!evidence) return null;

  const unknown = t("Unknown");
  const labelFor = (value?: string) => value ? t(value).replaceAll("_", " ") : "";
  const rows = [
    {
      label: t("Latest operation"),
      summary: [labelFor(evidence.operation_type), labelFor(evidence.operation_status)].filter(Boolean).join(" · "),
      id: evidence.operation_id,
      time: [
        evidence.operation_started_at && t("Started") + " " + fmtDate(evidence.operation_started_at),
        evidence.operation_completed_at && t("Completed") + " " + fmtDate(evidence.operation_completed_at),
      ].filter(Boolean).join(" · "),
    },
    {
      label: t("Runtime observation"),
      summary: [translateRuntimeStatus(t, evidence.runtime_phase ?? ""), evidence.runtime_source].filter(Boolean).join(" · "),
      id: evidence.runtime_release_id,
      time: evidence.runtime_observed_at && fmtDate(evidence.runtime_observed_at),
    },
    {
      label: t("Traffic target"),
      summary: labelFor(evidence.traffic_mode),
      id: evidence.stable_release_id,
      time: evidence.policy_updated_at && fmtDate(evidence.policy_updated_at),
    },
    {
      label: t("Edge policy verification"),
      summary: evidence.edge_verified_at ? fmtDate(evidence.edge_verified_at) : t("Not verified"),
      id: evidence.revision_operation_id && t("Revision operation") + " · " + evidence.revision_operation_id,
      time: t("Request evidence") + " · " + labelFor(evidence.request_evidence),
    },
  ];

  return (
    <section className="wb-release-overview" aria-label={t("Release evidence")}>
      <header>
        <strong>{t("Release snapshot")} · {labelFor(evidence.category)}</strong>
        <button type="button" className="btn ghost" disabled={refreshing} onClick={() => startRefresh(() => router.refresh())}>
          {t("Refresh")}
        </button>
      </header>
      <dl>
        {rows.map(({ label, summary, id, time }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{summary || unknown}</dd>
            {id && <dd className="mono">{id}</dd>}
            {time && <dd><small>{time}</small></dd>}
          </div>
        ))}
      </dl>
      {evidence.first_unmet !== "none" && <p>{t("First unmet condition")} · {labelFor(evidence.first_unmet)}</p>}
      <p>{t(evidence.next)}</p>
    </section>
  );
}
