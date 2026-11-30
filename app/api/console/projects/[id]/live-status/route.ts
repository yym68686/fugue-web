import { listProjectAppsWithLiveStatus } from "@/lib/fugue/console";
import { readRouteParam, type RouteContextWithParams } from "@/lib/fugue/product-route";
import { withWorkspaceKey } from "@/lib/console/route-helpers";
import { serviceRuntimeInput } from "@/lib/admin/service-runtime";

export async function GET(request: Request, context: RouteContextWithParams<"id">) {
  const id = await readRouteParam(context, "id");
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8000)]);
  const response = await withWorkspaceKey(async (key) => {
    const apps = await listProjectAppsWithLiveStatus(key, id, signal);
    return apps.map((app) => {
      const { spec, observedStatus } = serviceRuntimeInput(app);
      return {
        id: app.id,
        spec,
        status: { phase: app.status?.phase },
        observed_status: observedStatus,
      };
    });
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
