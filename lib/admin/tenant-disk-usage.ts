import type { getPlatformDiskUsageSnapshot, ProjectImageMeasurement } from "@/lib/fugue/console";
import { readAppDiskUsage, readDiskImageUsage, readDiskUsage, sumDiskUsage, type DiskUsage } from "@/lib/fugue/disk-usage";

type Snapshot = Awaited<ReturnType<typeof getPlatformDiskUsageSnapshot>>;

export function rollupTenantDiskUsage(tenantIds: readonly string[], { apps, services, images }: Snapshot) {
  const tenants = new Map(tenantIds.map((id) => [id, { disks: [] as DiskUsage[], projects: new Set<string>() }]));
  const ownersByProject = new Map<string, Set<string>>();
  const projectByApp = new Map<string, string>();
  for (const app of apps ?? []) {
    const tenant = app.tenant_id ?? "";
    const project = app.project_id?.trim() || "unassigned";
    const owners = ownersByProject.get(project) ?? new Set<string>();
    owners.add(tenant);
    ownersByProject.set(project, owners);
    projectByApp.set(app.id, project);
    tenants.get(tenant)?.disks.push(readAppDiskUsage(app));
    tenants.get(tenant)?.projects.add(project);
  }

  // The backing-service list includes standalone databases and returns each
  // service once, even when bound to multiple apps.
  for (const service of services ?? []) {
    if (service.type !== "postgres" || service.provisioner === "external") continue;
    tenants.get(service.tenant_id ?? "")?.disks.push(readDiskUsage(service.current_resource_usage));
  }

  const imageByProject = new Map(images?.projects.map((project) => [project.project_id, project]));
  const sharedOrUnverifiedProjects = new Set<string>();
  for (const [projectId, owners] of ownersByProject) {
    const imageApps = imageByProject.get(projectId)?.apps;
    // Legacy unassigned apps share one image bucket across tenants. A stale
    // snapshot can also contain apps which have since moved or been deleted.
    if (owners.size > 1 || imageApps?.some((app) => projectByApp.get(app.app_id) !== projectId)) {
      sharedOrUnverifiedProjects.add(projectId);
    }
  }

  return new Map(Array.from(tenants, ([id, { disks, projects }]) => {
    if (!apps || !services) disks.push(readDiskUsage(undefined));
    const usage = disks.length ? sumDiskUsage(disks) : readDiskUsage({ ephemeral_storage_bytes: 0 }, false);
    const image: ProjectImageMeasurement = { measurement_status: "unavailable" };
    if (apps && images) {
      let bytes = 0;
      let incomplete = false;
      for (const projectId of projects) {
        if (sharedOrUnverifiedProjects.has(projectId)) {
          incomplete = true;
          continue;
        }
        const project = imageByProject.get(projectId);
        const evidence = project
          ? readDiskImageUsage(project.total_size_bytes, project.measurement_status)
          : readDiskImageUsage(0, images.measurement_status);
        bytes += evidence.bytes ?? 0;
        incomplete ||= evidence.incomplete;
      }
      if (!incomplete || bytes > 0) {
        image.total_size_bytes = bytes;
        image.measurement_status = incomplete ? "partial" : "complete";
      }
    }
    return [id, { usage, image }];
  }));
}
