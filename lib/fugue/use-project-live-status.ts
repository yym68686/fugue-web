"use client";

import { useEffect, useState } from "react";
import { readConsoleResult } from "@/lib/console/response";
import type { ObservedAppShape } from "@/lib/fugue/observed-status";

const REFRESH_MS = 20_000;
type LiveApp = ObservedAppShape & { id: string };

export function useProjectLiveStatus(projectId: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<{
    projectId: string;
    apps: Map<string, LiveApp>;
  }>();

  useEffect(() => {
    if (!enabled) return;
    const lifecycle = new AbortController();
    let inFlight = false;

    async function refresh() {
      if (inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        const response = await fetch(`/api/console/projects/${encodeURIComponent(projectId)}/live-status`, {
          cache: "no-store",
          signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(10_000)]),
        });
        const apps = await readConsoleResult<LiveApp[]>(response);
        if (!lifecycle.signal.aborted) {
          setSnapshot({ projectId, apps: new Map(apps.map((app) => [app.id, app])) });
        }
      } catch {
        // Readiness still expires using the last observed timestamp.
      } finally {
        inFlight = false;
      }
    }

    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      lifecycle.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [projectId, enabled]);

  return snapshot?.projectId === projectId ? snapshot.apps : undefined;
}
