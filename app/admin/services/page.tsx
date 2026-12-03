import AppLayout from "@/components/AppLayout";
import ServicesTable from "@/components/admin/ServicesTable";
import { requireActiveAdminPageSession } from "@/lib/auth/page-access";
import { listAllAppsWithStatus, listAllBackingServicesWithStatus, listClusterNodes, type ConsoleApp } from "@/lib/fugue/console";
import { serviceRuntimeInput } from "@/lib/admin/service-runtime";
import { indexWorkloadPlacements, resolveServiceResources, summarizeWorkload, type WorkloadPlacement } from "@/lib/admin/workload-resources";
import { getRequestI18n } from "@/lib/i18n/server";
import { withPageTiming } from "@/lib/server/with-page-timing";
import { getWorkspaceEmailsByTenantIds } from "@/lib/workspace/store";

export const dynamic = "force-dynamic";

type ServiceCommon = {
  id: string;
  name: string;
  ownerEmail?: string;
  placements: WorkloadPlacement[];
} & ReturnType<typeof resolveServiceResources>;

export type ServiceRow = ServiceCommon & ({
  kind: "app";
  stack: string[];
  source?: string;
  sourceType?: string;
  routeUrl?: string;
  sync?: NonNullable<ConsoleApp["status"]>["source_sync"];
  originSource: ConsoleApp["origin_source"];
  buildSource: ConsoleApp["build_source"];
} & ReturnType<typeof serviceRuntimeInput> | {
  kind: "backing_service";
  engine: string;
  phase?: string;
  runtimeMessage?: string;
  ready?: number;
  desired?: number;
});

function safeRoute(url?: string): string | undefined {
  if (!url) return;
  try {
    if (["http:", "https:"].includes(new URL(url).protocol)) return url;
  } catch {
    // A URL that cannot be opened is not shown as a link.
  }
}

export default withPageTiming("/admin/services", async function AdminServicesPage() {
  await requireActiveAdminPageSession();
  const { t } = await getRequestI18n();
  const [apps, databases, nodes] = await Promise.all([
    listAllAppsWithStatus().catch(() => null),
    listAllBackingServicesWithStatus().catch(() => null),
    listClusterNodes().catch(() => null),
  ]);
  const entries = [...(apps ?? []), ...(databases ?? [])];
  const emails = await getWorkspaceEmailsByTenantIds(entries.map((entry) => entry.tenant_id)).catch(() => null);
  const placements = indexWorkloadPlacements(nodes ?? []);
  const common = (
    entry: (typeof entries)[number], kind: ServiceRow["kind"],
    requests: Parameters<typeof resolveServiceResources>[2], desiredReplicas: number | undefined,
  ): ServiceCommon => {
    const observed = summarizeWorkload(placements.get(`${kind}:${entry.id}`));
    return {
      id: entry.id,
      name: entry.name || entry.id,
      ownerEmail: entry.tenant_id && emails && Object.hasOwn(emails, entry.tenant_id) ? emails[entry.tenant_id] : undefined,
      placements: observed.placements,
      ...resolveServiceResources(observed.resources, entry.current_resource_usage, requests, desiredReplicas),
    };
  };
  const rows: ServiceRow[] = [
    ...(apps ?? []).map((app): ServiceRow => {
      const src = app.build_source ?? app.origin_source;
      const stack = app.tech_stack?.map(({ name }) => name).filter(Boolean) ?? [];
      return {
        ...common(app, "app", app.spec?.resources, app.spec?.replicas), kind: "app",
        stack: [...new Set(stack.length ? stack : src?.detected_stack ? [src.detected_stack] : [])],
        source: src?.repo_url
          ? src.repo_url.replace(/^https?:\/\/[^/]+\//, "").replace(/\.git$/, "") + (src.repo_branch ? `@${src.repo_branch}` : "")
          : src?.image_ref || src?.resolved_image_ref,
        sourceType: src?.build_strategy || src?.type,
        routeUrl: safeRoute(app.route?.public_url || app.route?.url),
        sync: app.status?.source_sync ?? app.stored_status?.source_sync,
        originSource: app.origin_source,
        buildSource: app.build_source,
        ...serviceRuntimeInput(app),
      };
    }),
    ...(databases ?? []).map((database): ServiceRow => {
      const postgres = database.provisioner !== "external" ? database.spec?.postgres : undefined;
      const desired = postgres?.suspended ? 0 : database.runtime_status?.desired_instances ?? postgres?.instances;
      return {
        ...common(database, "backing_service", postgres?.runtime_resources ?? postgres?.resources, desired),
        kind: "backing_service",
        engine: database.type,
        // A registered database can be active in storage without any live readiness evidence.
        phase: database.runtime_status?.phase || (database.status === "active" ? undefined : database.status),
        runtimeMessage: database.runtime_status?.message,
        ready: database.runtime_status?.ready_instances,
        desired,
      };
    }),
  ];
  const errors = [
    apps === null && t("Unable to load applications."),
    databases === null && t("Unable to load databases."),
    nodes === null && t("Unable to load node locations."),
    emails === null && t("Unable to load user emails."),
  ].filter((error): error is string => Boolean(error));

  return (
    <AppLayout>
      <div className="page services-page">
        <ServicesTable rows={rows} errors={errors} inventoryAvailable={apps !== null || databases !== null} initialObservedNow={Date.now()} />
      </div>
    </AppLayout>
  );
});
