import { fugueGet, fugueSend } from "@/lib/fugue/console";
import type { components } from "@/lib/fugue/openapi.generated";
import { readRouteParam, type RouteContextWithParams } from "@/lib/fugue/product-route";
import { fail, type ServerActor } from "@/lib/servers/access";
import { readActionBody, withServerActor } from "@/lib/servers/route";

type Context = RouteContextWithParams<"id">;
async function path(context: Context) {
  const id = await readRouteParam(context, "id");
  if (!/^project_[a-zA-Z0-9_-]+$/.test(id)) fail(400, "Invalid project ID.");
  return "/v1/projects/" + encodeURIComponent(id) + "/package-releases";
}

function canManage(actor: ServerActor) {
  return actor.scopes.some((scope) => ["project.write", "*", "platform.admin"].includes(scope));
}

export async function GET(_request: Request, context: Context) {
  return withServerActor(async (actor) => {
    const data = await fugueGet<components["schemas"]["PackageReleaseList"]>(actor.key, await path(context));
    return { releases: data.releases, workers: data.workers ?? [], canManage: canManage(actor) };
  });
}

export async function POST(request: Request, context: Context) {
  return withServerActor(async (actor) => {
    if (!canManage(actor)) fail(403, "Missing project.write scope.");
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
      request.headers.get("sec-fetch-site") === "cross-site") fail(403, "Invalid request.");
    const body = await readActionBody(request);
    if (!["enqueue", "publish", "retry", "cancel"].includes(String(body.action))) fail(400, "Unknown release action.");
    return fugueSend<components["schemas"]["PackageRelease"]>(actor.key, "POST", await path(context), body);
  });
}
