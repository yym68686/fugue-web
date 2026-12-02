"use client";

import { DetailButton } from "@/components/ui/DetailDialog";
import type { ObservedFailureNotice } from "@/lib/fugue/observed-status";
import { fmtDate } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

/**
 * The app's last failed operation, shown once at app level below the tabs.
 *
 * Two things make this awkward to place well, and both are why it is not in the
 * detail header any more: the message can be very long (a failed image import
 * quotes a full registry reference), and it is durable history that may already
 * have been overtaken by a successful release. The short summary can wrap,
 * the full diagnostic text is in a dialog, and a superseded
 * failure is styled as context instead of an alarm.
 */
export default function AppFailureNotice({ appName, notice }: { appName: string; notice: ObservedFailureNotice }) {
  const t = useT();

  const meta = [notice.type, notice.occurredAt ? fmtDate(notice.occurredAt) : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={`wb-failure ${notice.supersededBy ? "past" : "live"}`} role={notice.supersededBy ? undefined : "status"}>
      <div className="wb-failure-row">
        <span className="wb-failure-lead">
          <span className="wb-failure-dot" aria-hidden="true" />
          <span>
            <strong>{appName} · </strong>
            {notice.supersededBy === "database-resize"
              ? t("A later database resize completed successfully.")
              : notice.supersededBy === "release"
                ? t("An earlier operation failed. A later release has since deployed successfully.")
                : t("Last failure")}
          </span>
        </span>
        {meta && <span className="wb-failure-meta mono">{meta}</span>}
        <DetailButton className="wb-failure-details" label={t("Show details")} title={t("Last failure")}>
          <p className="wb-failure-id mono">{[appName, meta].filter(Boolean).join(" · ")}</p>
          <p className="wb-failure-msg mono">{notice.summary}</p>
          {notice.id && <p className="wb-failure-id mono">{notice.id}</p>}
        </DetailButton>
      </div>
    </div>
  );
}
