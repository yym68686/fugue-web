"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

export default function Modal({ title, children, onDismiss, dismissDisabled = false, wide = false }: {
  title: string;
  children: ReactNode;
  onDismiss: () => void;
  dismissDisabled?: boolean;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element.showModal();
    return () => {
      element.close();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className={wide ? "modal-card ui-modal ui-modal-wide" : "modal-card ui-modal"}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!dismissDisabled) onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}
