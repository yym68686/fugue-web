"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Icon from "@/components/ui/Icon";
import { useI18n } from "@/lib/i18n/client";

export default function RowActions({ children, label, inline = false }: { children: ReactNode; label?: string; inline?: boolean }) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !actions.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  return (
    <div className={`row-actions intent-action${inline ? " row-actions-inline" : ""}`} ref={actions} onKeyDown={(event) => {
      if (open && event.key === "Escape" && !event.defaultPrevented && !(event.target as Element).closest("dialog")) {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button type="button" ref={trigger} className="btn ghost" aria-expanded={open} aria-controls={id} aria-label={label ?? (locale === "zh-CN" ? "更多操作" : "More actions")} onClick={() => setOpen((value) => !value)}><Icon name="More" /></button>
      <div id={id} className="row-actions-content" hidden={!open}>{children}</div>
    </div>
  );
}
