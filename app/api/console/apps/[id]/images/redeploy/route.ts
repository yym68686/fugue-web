import { redeployImage } from "@/lib/fugue/console";
import {
  jsonError,
  readJsonBody,
  readOptionalString,
  readRouteParam,
  type RouteContextWithParams,
} from "@/lib/fugue/product-route";
import { withWorkspaceKey } from "@/lib/console/route-helpers";

export async function POST(
  request: Request,
  context: RouteContextWithParams<"id">,
) {
  const id = await readRouteParam(context, "id");
  const body = (await readJsonBody(request)) as Record<string, unknown> | null;
  const imageRef = body ? readOptionalString(body, "image_ref") : "";
  const digest = body ? readOptionalString(body, "expected_digest") : "";
  const specHash = body ? readOptionalString(body, "desired_spec_hash") : "";
  if (!imageRef) return jsonError(400, "image_ref is required.");
  if (!/^sha256:[a-f0-9]{64}$/.test(digest) || !/^[a-f0-9]{64}$/.test(specHash)) {
    return jsonError(400, "An image digest and current app configuration hash are required. Refresh the image inventory.");
  }
  return withWorkspaceKey((key) => redeployImage(key, id, { image_ref: imageRef, expected_digest: digest }, specHash));
}
