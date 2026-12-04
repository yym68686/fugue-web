"use client";

import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { useRef, useState, type FormEvent } from "react";

import Modal from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/workbench/shared";
import { translateServerMessage } from "@/lib/auth/server-messages";
import { useI18n, useT } from "@/lib/i18n/client";
import type { TranslateFn } from "@/lib/i18n/translate";

export type ProfilePasskey = { id: string; label: string | null; createdAt: string; lastUsedAt: string | null };

class PasskeyRequestError extends Error {}

async function requestPasskey<T>(body: object, t: TranslateFn): Promise<T> {
  const response = await fetch("/api/auth/passkeys", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new PasskeyRequestError(response.status === 429
      ? t("Too many attempts. Please try again later.")
      : typeof data?.error === "string"
        ? translateServerMessage(data.error, t)
        : t("Passkeys are temporarily unavailable. Try again."));
  }
  return data as T;
}

function AddPasskeyDialog({ onCancel, onAdded }: { onCancel: () => void; onAdded: () => void }) {
  const t = useT();
  const inFlight = useRef(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = t("Add passkey");

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    let authenticating = false;
    try {
      if (!browserSupportsWebAuthn()) throw new PasskeyRequestError(t("This browser does not support passkeys."));
      const { options } = await requestPasskey<{ options: Parameters<typeof startRegistration>[0]["optionsJSON"] }>({ action: "register-options" }, t);
      authenticating = true;
      const credential = await startRegistration({ optionsJSON: options });
      authenticating = false;
      await requestPasskey({ action: "register-verify", credential, label }, t);
      onAdded();
    } catch (error) {
      setError(error instanceof PasskeyRequestError ? error.message : authenticating
        ? t("Passkey setup was canceled or could not be completed.")
        : t("Passkeys are temporarily unavailable. Try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onDismiss={onCancel} dismissOnBackdrop dismissDisabled={busy}>
      <form onSubmit={add}>
        <div className="modal-h"><h3>{title}</h3></div>
        <div className="modal-b">
          <label className="prof-field">
            <span>{t("Passkey name (optional)")}</span>
            <input className="input" value={label} maxLength={64} disabled={busy} autoFocus onChange={event => setLabel(event.target.value)} />
          </label>
          {error && <p role="alert" className="prof-alert err">{error}</p>}
        </div>
        <div className="modal-f">
          <button className="btn" type="button" disabled={busy} onClick={onCancel}>{t("Cancel")}</button>
          <button className="btn primary" type="submit" disabled={busy}>{busy ? t("Working…") : title}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function PasskeyPanel({ passkeys, origin, methodCount, onChanged }: {
  passkeys: ProfilePasskey[] | null;
  origin: string | null;
  methodCount: number;
  onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ProfilePasskey | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const format = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  if (!origin) return null;

  return (
    <section className="panel prof-panel" aria-label={t("Passkeys")}>
      <div className="panel-h">
        <h3>{t("Passkeys")}</h3>
        <button ref={addButton} className="btn" type="button" disabled={!passkeys} aria-haspopup="dialog" onClick={event => {
          if (location.origin !== origin) {
            location.assign(new URL("/profile", origin));
            return;
          }
          event.currentTarget.focus({ preventScroll: true });
          setAdding(true);
        }}>{t("Add passkey")}</button>
      </div>
      <div className="prof-body">
        {!passkeys ? <p role="alert" className="prof-alert err">{t("Passkeys are temporarily unavailable. Try again.")}</p>
          : !passkeys.length ? <span className="prof-state">{t("No passkeys")}</span>
          : <ul className="prof-passkeys">{passkeys.map(key => {
            const label = key.label || t("Passkey");
            const date = key.lastUsedAt || key.createdAt;
            const removable = methodCount > 0 || passkeys.length > 1;
            return (
              <li key={key.id}>
                <div className="prof-passkey-label">
                  <strong>{label}</strong>
                  <span className="prof-state">{t(key.lastUsedAt ? "Last used {date}" : "Added {date}", { date: format.format(new Date(date)) })}</span>
                </div>
                <button type="button" className="btn sm" aria-label={t("Remove passkey: {name}", { name: label })} aria-haspopup="dialog"
                  disabled={!removable} title={removable ? undefined : t("Keep at least one sign-in method.")}
                  onClick={event => {
                    if (location.origin !== origin) {
                      location.assign(new URL("/profile", origin));
                      return;
                    }
                    event.currentTarget.focus({ preventScroll: true });
                    setRemoving(key);
                  }}>{t("Remove")}</button>
              </li>
            );
          })}</ul>}
      </div>
      {adding && <AddPasskeyDialog onCancel={() => setAdding(false)} onAdded={() => { setAdding(false); onChanged(); }} />}
      {removing && <ConfirmDialog title={t("Remove passkey")} danger confirmLabel={t("Remove")}
        body={t("This passkey will no longer work for Fugue. Other sessions will be signed out.")}
        onCancel={() => setRemoving(null)} onConfirm={async () => {
          await requestPasskey({ action: "remove", id: removing.id }, t);
          setRemoving(null);
          requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
          onChanged();
        }} />}
    </section>
  );
}
