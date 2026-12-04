import { requireAdminRoute } from "@/lib/admin/route";
import { projectNodeResourceReport, type NodeResourceSummary, type NodeResourcesResponse } from "@/lib/admin/node-resources";
import { getClusterNodeResourceReport, listClusterNodes } from "@/lib/fugue/console";
import { jsonError } from "@/lib/fugue/product-route";

export const dynamic = "force-dynamic";

function noStore(response: Response) {
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Vary", "Cookie");
  return response;
}

async function getSummary(name: string): Promise<NodeResourceSummary | null> {
  const node = (await listClusterNodes()).find(node => node.name === name);
  if (!node) return null;
  const { cpu, memory, ephemeral_storage, observed_at, workloads } = node;
  return { cpu, memory, ephemeral_storage, observed_at, workloads };
}

export async function GET(request: Request) {
  const access = await requireAdminRoute();
  if (access.response) return noStore(access.response);

  const query = new URL(request.url).searchParams;
  const name = query.get("node")?.trim() ?? "";
  if (!name || name.length > 253 || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(name)) {
    return noStore(jsonError(400, "A valid node name is required."));
  }

  const [report, summary] = await Promise.allSettled([
    getClusterNodeResourceReport(name).then(projectNodeResourceReport),
    query.get("refresh_summary") === "1" ? getSummary(name) : null,
  ]);
  const data: NodeResourcesResponse = {
    report: report.status === "fulfilled" ? report.value : null,
    summary: summary.status === "fulfilled" ? summary.value : null,
  };
  if (!data.report && !data.summary) return noStore(jsonError(503, "Node resource data is unavailable."));
  return noStore(Response.json(data));
}
