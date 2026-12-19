import { withWorkspaceKey } from "@/lib/console/route-helpers";
import { storageOperationStatus } from "@/lib/fugue/console";
import { readRouteParam, type RouteContextWithParams } from "@/lib/fugue/product-route";

export async function GET(_request: Request, context: RouteContextWithParams<"id" | "operationId">) {
  const id = await readRouteParam(context, "id");
  const operationId = await readRouteParam(context, "operationId");
  return withWorkspaceKey((key) => storageOperationStatus(key, id, operationId));
}
