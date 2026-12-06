import { getAppFilesystemFile, putAppFilesystemFile } from "@/lib/fugue/console";
import {
  jsonError,
  readJsonBody,
  readOptionalString,
  readRouteParam,
  type RouteContextWithParams,
} from "@/lib/fugue/product-route";
import { withWorkspaceKey } from "@/lib/console/route-helpers";
import { filesystemResponse } from "@/lib/console/filesystem-route";

export async function GET(
  request: Request,
  context: RouteContextWithParams<"id">,
) {
  const id = await readRouteParam(context, "id");
  const search = new URL(request.url).searchParams;
  const path = search.get("path") ?? "";
  const pod = search.get("pod") ?? undefined;
  if (!path) return jsonError(400, "path is required.");

  return withWorkspaceKey((key) => filesystemResponse((onResponse) =>
    getAppFilesystemFile(key, id, path, { pod, onResponse })));
}

export async function PUT(
  request: Request,
  context: RouteContextWithParams<"id">,
) {
  const id = await readRouteParam(context, "id");
  const body = (await readJsonBody(request)) as Record<string, unknown> | null;
  const path = body ? readOptionalString(body, "path") : "";
  if (!path) return jsonError(400, "path is required.");
  const content = body && typeof body.content === "string" ? body.content : "";
  const pod = body ? readOptionalString(body, "pod") ?? undefined : undefined;
  return withWorkspaceKey((key) => filesystemResponse((onResponse) =>
    putAppFilesystemFile(
      key,
      id,
      { path, content, encoding: "utf-8", mkdir_parents: true },
      { pod, onResponse },
    ), true));
}
