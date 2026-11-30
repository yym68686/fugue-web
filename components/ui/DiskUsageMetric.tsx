"use client";

import { useEffect, useId, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { formatDiskMeasurement, readDiskImageUsage, totalDiskUsage, type DiskUsage } from "@/lib/fugue/disk-usage";
import { fmtImageMeasurementTitle } from "@/lib/format";
import type { ProjectImageMeasurement } from "@/lib/fugue/console";
import { useT } from "@/lib/i18n/client";

export default function DiskUsageMetric({
  usage,
  image,
  labelClassName,
  valueClassName,
  imageLabel,
  valueFirst = false,
}: {
  usage: DiskUsage;
  image?: ProjectImageMeasurement & { database?: { configuredRef?: string } };
  labelClassName: string;
  valueClassName: string;
  imageLabel?: string;
  valueFirst?: boolean;
}) {
  const t = useT();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const preview = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);

  function cancelClose() {
    clearTimeout(timer.current);
  }

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!expanded) return;
    const close = () => panel.current?.hidePopover();
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [expanded]);

  function position() {
    const button = trigger.current;
    const popover = panel.current;
    if (!button || !popover) return;
    const box = button.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const left = Math.min(box.left, viewportWidth - popover.offsetWidth - 8);
    const above = box.bottom + popover.offsetHeight + 8 > window.innerHeight;
    popover.style.left = `${Math.max(8, left)}px`;
    popover.style.top = `${Math.max(8, above ? box.top - popover.offsetHeight : box.bottom)}px`;
  }

  function enter(event: PointerEvent) {
    if (event.pointerType !== "mouse") return;
    cancelClose();
    if (!panel.current || panel.current.matches(":popover-open")) return;
    preview.current = true;
    panel.current.showPopover();
    position();
  }

  function leave() {
    if (!preview.current) return;
    cancelClose();
    timer.current = setTimeout(() => panel.current?.hidePopover(), 100);
  }

  function pinPreview(event: MouseEvent) {
    cancelClose();
    if (preview.current && panel.current?.matches(":popover-open")) {
      event.preventDefault();
      preview.current = false;
    }
  }

  const imageUsage = image ? readDiskImageUsage(image.total_size_bytes, image.measurement_status) : undefined;
  const total = totalDiskUsage(usage, imageUsage);
  const label = <span className={labelClassName}>{t("Disk usage")}</span>;
  const value = <span className={`disk-usage-value ${valueClassName}`}>{formatDiskMeasurement(total)}</span>;

  return (
    <>
      <button
        type="button"
        className="disk-usage-trigger"
        ref={trigger}
        popoverTarget={id}
        aria-expanded={expanded}
        aria-controls={id}
        aria-describedby={expanded ? id : undefined}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onClick={pinPreview}
      >
        {valueFirst ? <>{value}{label}</> : <>{label}{value}</>}
      </button>
      <div
        id={id}
        className="disk-usage-popover"
        popover="auto"
        ref={panel}
        onPointerEnter={cancelClose}
        onPointerLeave={leave}
        onToggle={(event) => {
          if (event.newState === "open") {
            position();
            setExpanded(true);
          } else {
            preview.current = false;
            cancelClose();
            setExpanded(false);
          }
        }}
      >
        <dl>
          <div>
            <dt>{t("Persistent disk")}</dt>
            <dd>
              {formatDiskMeasurement(usage.persistent)}
              {usage.capacity.bytes != null && usage.capacity.bytes > 0 &&
                ` / ${formatDiskMeasurement(usage.capacity)}`}
            </dd>
          </div>
          <div>
            <dt>{t("Ephemeral disk")}</dt>
            <dd>{formatDiskMeasurement(usage.ephemeral)}</dd>
          </div>
          {image && imageUsage && (
            <div>
              <dt>{imageLabel ?? t("Image size")}</dt>
              <dd title={fmtImageMeasurementTitle(
                image.measurement_status, image.measurement_reasons, image.measurement_note, t,
              )}>
                {image.database ? t("Not measured") : formatDiskMeasurement(imageUsage)}
              </dd>
            </div>
          )}
          {image?.database?.configuredRef && (
            <div className="disk-usage-image-ref">
              <dt>{t("Configured image")}</dt>
              <dd><code>{image.database.configuredRef}</code></dd>
            </div>
          )}
        </dl>
        {image?.database && <p>{t("Database images are not included in project image usage.")}</p>}
        {total.incomplete && <p>{t("Some disk usage measurements are unavailable.")}</p>}
      </div>
    </>
  );
}
