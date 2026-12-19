import { withWorkspaceKey } from "@/lib/console/route-helpers";
import { applyStorageCapacity, readStorageCapacity } from "@/lib/fugue/console";
import { jsonError, readJsonBody, readRouteParam, type RouteContextWithParams } from "@/lib/fugue/product-route";

export async function GET(request: Request, context: RouteContextWithParams<"id">) {
  const id = await readRouteParam(context, "id");
  const query = new URL(request.url).searchParams;
  for (const field of query.keys()) {
    const allowed = field === "view" ? query.get(field) === "allocation" : ["storage_size", "storage_reservation"].includes(field);
    if (!allowed || query.getAll(field).length !== 1) {
      return jsonError(400, "Invalid capacity query.");
    }
  }
  return withWorkspaceKey((key) => readStorageCapacity(key, id, query));
}

export async function POST(request: Request, context: RouteContextWithParams<"id">) {
  const id = await readRouteParam(context, "id");
  const ifMatch = request.headers.get("If-Match") ?? "";
  const requestId = request.headers.get("Idempotency-Key") ?? "";
  if (!/^"[0-9a-f]{64}"$/.test(ifMatch) || !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) {
    return jsonError(400, "Refresh the storage plan before confirming.");
  }
  const body = await readJsonBody(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonError(400, "Invalid storage plan.");
  }
  return withWorkspaceKey((key) => applyStorageCapacity(key, id, body, ifMatch, requestId));
}
