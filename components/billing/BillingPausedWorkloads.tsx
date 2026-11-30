"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { components } from "@/lib/fugue/openapi.generated";

type Workload = components["schemas"]["BillingWorkloadPause"];

export function BillingPausedWorkloads({ workloads, balancePositive, chinese }: {
  workloads: Workload[];
  balancePositive: boolean;
  chinese: boolean;
}) {
  const router = useRouter();
  const active = useRef(false);
  const [pending, setPending] = useState<string | null>(null);
  const [result, setResult] = useState<{ id: string; message: string } | null>(null);

  async function resume(id: string) {
    if (active.current) return;
    active.current = true;
    setPending(id);
    setResult(null);
    try {
      const response = await fetch(`/api/console/billing/paused-workloads/${encodeURIComponent(id)}/resume`, { method: "POST" });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        const fallback = chinese ? "暂时无法恢复，请刷新后重试。" : "Could not resume. Refresh and try again.";
        const message = response.status === 402
          ? (chinese ? "余额需要转正才能恢复。" : "A positive balance is required to resume.")
          : typeof payload?.error === "string" ? payload.error : fallback;
        setResult({ id, message });
        router.refresh();
        return;
      }
      setResult({ id, message: chinese ? "恢复请求已接受。" : "Resume requested." });
      router.refresh();
    } catch {
      setResult({ id, message: chinese ? "请求失败，请稍后重试。" : "Request failed. Try again." });
    } finally {
      active.current = false;
      setPending(null);
    }
  }

  if (!workloads.length) return null;
  return (
    <section className="panel" aria-label={chinese ? "因欠费暂停的服务" : "Workloads paused for billing"}>
      <div className="panel-h"><h3>{chinese ? "因欠费暂停的服务" : "Workloads paused for billing"}</h3></div>
      <table className="tbl">
        <thead><tr><th>{chinese ? "服务" : "Workload"}</th><th>{chinese ? "状态" : "Status"}</th><th>{chinese ? "操作" : "Action"}</th></tr></thead>
        <tbody>
          {workloads.map((workload) => (
            <tr key={workload.id}>
              <td>{workload.name}{workload.kind === "postgres" ? " · PostgreSQL" : ""}</td>
              <td>{workload.phase === "pausing"
                ? (chinese ? "正在暂停" : "Pausing")
                : (chinese ? "已暂停" : "Paused")}</td>
              <td>
                <button type="button" className="btn" disabled={!balancePositive || workload.phase !== "paused" || pending !== null}
                  onClick={() => void resume(workload.id)}>
                  {pending === workload.id ? (chinese ? "正在提交" : "Submitting") : (chinese ? "恢复" : "Resume")}
                </button>
                {result?.id === workload.id && <span role="status"> {result.message}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
