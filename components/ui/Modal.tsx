"use client";

import { useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type ReactNode } from "react";

function isBackdrop(event: PointerEvent<HTMLDialogElement> | MouseEvent<HTMLDialogElement>) {
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.target === event.currentTarget &&
    (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom);
}

export default function Modal({ title, children, onDismiss, dismissDisabled = false, dismissOnBackdrop = false, wide = false, className }: {
  title: string;
  children: ReactNode;
  onDismiss: () => void;
  dismissDisabled?: boolean;
  dismissOnBackdrop?: boolean;
  wide?: boolean;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const backdropPress = useRef(false);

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
      className={["modal-card ui-modal", wide && "ui-modal-wide", className].filter(Boolean).join(" ")}
      aria-label={title}
      onPointerDown={(event) => { backdropPress.current = event.button === 0 && isBackdrop(event); }}
      onPointerCancel={() => { backdropPress.current = false; }}
      onClick={(event) => {
        const dismiss = backdropPress.current && isBackdrop(event);
        backdropPress.current = false;
        if (dismiss && dismissOnBackdrop && !dismissDisabled) onDismiss();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!dismissDisabled) onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}
