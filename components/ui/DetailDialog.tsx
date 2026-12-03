"use client";

import { useState, type ReactNode } from "react";
import Modal from "@/components/ui/Modal";
import { useT } from "@/lib/i18n/client";

export function DetailDialog({ title, children, onDismiss, wide, className }: {
  title: string;
  children: ReactNode;
  onDismiss: () => void;
  wide?: boolean;
  className?: string;
}) {
  const t = useT();
  return (
    <Modal title={title} onDismiss={onDismiss} wide={wide} className={className} dismissOnBackdrop>
      <div className="modal-h"><h3>{title}</h3></div>
      <div className="modal-b">{children}</div>
      <div className="modal-f">
        <button type="button" className="btn" onClick={onDismiss}>{t("Close")}</button>
      </div>
    </Modal>
  );
}

export function DetailButton({ label, title = label, children, className = "btn sm", ariaLabel, wide }: {
  label: string;
  title?: string;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
  wide?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-haspopup="dialog"
        aria-label={ariaLabel}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        {label}
      </button>
      {open && <DetailDialog title={title} onDismiss={() => setOpen(false)} wide={wide}>{children}</DetailDialog>}
    </>
  );
}
