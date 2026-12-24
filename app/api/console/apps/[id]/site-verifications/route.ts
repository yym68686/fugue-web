import { addSiteVerification, getSiteVerifications, removeSiteVerification, FugueApiError } from "@/lib/fugue/console";
import { readRouteParam, type RouteContextWithParams } from "@/lib/fugue/product-route";
import { mailNoStore as noStore, readMailMutation as readMutation } from "@/lib/fugue/mail-route";
import { withWorkspaceKey } from "@/lib/console/route-helpers";

type Context = RouteContextWithParams<"id">;

export async function GET(_request: Request, context: Context) {
  const id = await readRouteParam(context, "id");
  return noStore(await withWorkspaceKey(key => getSiteVerifications(key, id)));
}

export async function POST(request: Request, context: Context) {
  const id = await readRouteParam(context, "id");
  return noStore(await withWorkspaceKey(async key => {
    const body = await readMutation(request);
    if (typeof body.expected_hostname !== "string" || typeof body.value !== "string" || Object.keys(body).length !== 2) {
      throw new FugueApiError(400, "Expected the current hostname and a verification value.");
    }
    return addSiteVerification(key, id, { expected_hostname: body.expected_hostname, value: body.value });
  }));
}

export async function DELETE(request: Request, context: Context) {
  const id = await readRouteParam(context, "id");
  return noStore(await withWorkspaceKey(async key => {
    const body = await readMutation(request);
    if (typeof body.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(body.id) || Object.keys(body).length !== 1) {
      throw new FugueApiError(400, "Invalid verification record.");
    }
    return removeSiteVerification(key, id, body.id);
  }));
}
