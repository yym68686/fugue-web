"use client";

import type { ReservationChoice } from "@/lib/fugue/storage-capacity";
import { useT } from "@/lib/i18n/client";

export default function StorageReservation({ id, value, onChange, choices, allowFull = false }: {
  id: string;
  value: ReservationChoice;
  onChange: (value: ReservationChoice) => void;
  choices?: readonly string[];
  allowFull?: boolean;
}) {
  const t = useT();
  return (
    <>
      <div className="form-row">
        <label htmlFor={id}>{t("Space reservation")}</label>
        <select className="input" id={id} value={value}
          onChange={(event) => onChange(event.target.value as ReservationChoice)}>
          <option value="platform">{choices ? t("Keep current reservation") : t("Use platform policy")}</option>
          {(!choices || choices.includes("zero")) && <option value="zero">{t("Shared pool · no reservation")}</option>}
          {(choices ? choices.includes("full") : allowFull) && <option value="full">{t("Reserve the full limit")}</option>}
        </select>
      </div>
      <p className="sub">{value === "full"
        ? t("The entire limit counts toward your budget. Reservation requires permission and available capacity.")
        : value === "zero"
          ? t("Other volumes can use this space. Writes may fail before the limit is reached.")
          : choices ? t("To grow a fully reserved volume, approve the new full amount.")
          : t("The platform chooses the storage policy for new volumes on this server.")}</p>
    </>
  );
}
