import { requireAdminRoute } from "@/lib/admin/route";
import { networkQuery } from "@/lib/admin/cluster-network";
import { getClusterNetwork } from "@/lib/fugue/console";
import { jsonError } from "@/lib/fugue/product-route";

export const dynamic = "force-dynamic";

function privateResponse(response: Response) {
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}

export async function GET(request: Request) {
  const access = await requireAdminRoute();
  if (access.response) return privateResponse(access.response);
  const query = networkQuery(new URL(request.url).searchParams);
  if (!query) return privateResponse(jsonError(400, "Invalid network query."));
  try {
    return privateResponse(Response.json(await getClusterNetwork(query, request.signal)));
  } catch {
    return privateResponse(jsonError(503, "Network observations unavailable."));
  }
}
