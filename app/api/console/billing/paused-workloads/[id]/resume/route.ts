import { withWorkspaceKey } from "@/lib/console/route-helpers";
import { resumeBillingWorkload } from "@/lib/fugue/console";
import { readRouteParam, type RouteContextWithParams } from "@/lib/fugue/product-route";

export async function POST(request: Request, context: RouteContextWithParams<"id">) {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-site mutation rejected" }, { status: 403 });
  }
  const id = await readRouteParam(context, "id");
  return withWorkspaceKey((key) => resumeBillingWorkload(key, id));
}
