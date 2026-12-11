import { useState } from "react";
import RowActions from "@/components/ui/RowActions";
import { callConsole } from "@/components/workbench/shared";
import { fmtDate } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { NodeKeyView } from "@/lib/servers/model";
import { copyText } from "@/lib/ui/clipboard";
import NodeKeyRowActions from "./NodeKeyRowActions";

function CopyNodeKey({ id, available }: { id: string; available: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function copy(kind: "secret" | "joinCommand") {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const data = await callConsole<{ secret: string; joinCommand: string }>(`/node-keys/${encodeURIComponent(id)}/secret`);
      const copied = await copyText(data[kind]);
      setMessage(t(copied ? "Copied" : "Failed to copy key. Try again."));
    } catch (err) {
      setMessage(t(err instanceof Error ? err.message : "Action failed."));
    } finally {
      setBusy(false);
    }
  }
  if (!available) return <small>{t("Secret unavailable or key inactive. Create a new key if needed.")}</small>;
  return (
    <div>
      <div className="server-inline">
        <button type="button" className="btn sm ghost" disabled={busy} onClick={() => copy("joinCommand")}>{t("Copy join command")}</button>
        <button type="button" className="btn sm ghost" disabled={busy} onClick={() => copy("secret")}>{t("Copy secret")}</button>
      </div>
      {message && <small role="status">{message}</small>}
    </div>
  );
}

export default function ServerKeys({ keys }: { keys: NodeKeyView[] }) {
  const t = useT();
  return (
    <section className="panel server-key-list" aria-labelledby="servers-node-keys-title">
      <div className="panel-h"><h3 id="servers-node-keys-title">{t("Node keys")}</h3></div>
      <ul className="list server-keys">
        {keys.map((key) => (
          <li className="row-item server-key-row intent-row" key={key.id}>
            <div className="main-col">
              <div className="nm">
                <span>{key.label}</span>
                <span className={`chip cluster-role-chip ${key.status === "active" ? "ok" : "idle"}`}>
                  {t(key.status === "active" ? "Active" : "Revoked")}
                </span>
              </div>
              <div className="sub server-key-meta">
                <span>{t("Last used")} · {key.lastUsedAt ? fmtDate(key.lastUsedAt) : t("Never used")}</span>
                <span>{t("Connected servers")} · {key.attachedCount ?? "—"}</span>
              </div>
            </div>
            <RowActions>
              <CopyNodeKey id={key.id} available={key.hasSecret} />
              <NodeKeyRowActions keyId={key.id} label={key.label} status={key.status} />
            </RowActions>
          </li>
        ))}
      </ul>
      {!keys.length && <div className="empty">{t("No node keys yet")}</div>}
    </section>
  );
}
