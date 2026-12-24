import Link from 'next/link';
import { notFound } from 'next/navigation';
import AppLayout from '@/components/AppLayout';
import CopyValue from '@/components/ui/CopyValue';
import DiskUsageMetric from '@/components/ui/DiskUsageMetric';
import ProjectWorkbench, {
  type WorkbenchService,
} from '@/components/workbench/ProjectWorkbench';
import { requireActivePageSession } from '@/lib/auth/page-access';
import { getCachedWorkspaceAccessByEmail } from '@/lib/server/session-state-cache';
import {
  getConsoleApp,
  getConsoleProject,
  getDatabaseResizeRecovery,
  listProjectImageUsage,
  isFugueNotFound,
  projectAppImageMeasurements,
  projectImageMeasurement,
  unavailableProjectImageUsageResponse,
  type ConsoleAppDetail,
  type ConsoleProjectDetail,
  type ProjectImageMeasurement,
} from '@/lib/fugue/console';
import { DATABASE_RESIZE_OPERATION, lastFailedOperation, observedFailureNotice } from '@/lib/fugue/observed-status';
import { readAppDiskUsage, readDiskUsage, sumDiskUsage } from '@/lib/fugue/disk-usage';
import {
  fmtBytes,
  fmtDate,
  fmtMillicores,
} from '@/lib/format';
import { getRequestI18n } from '@/lib/i18n/server';

export const dynamic = 'force-dynamic';

type ProjectLoad = {
  detail: ConsoleProjectDetail;
  services: WorkbenchService[];
  imageMeasurement: ProjectImageMeasurement;
};

async function loadProject(
  email: string,
  projectId: string,
): Promise<ProjectLoad | null> {
  const workspace = await getCachedWorkspaceAccessByEmail(email);
  if (!workspace) return null;

  const key = workspace.adminKeySecret;
  try {
    const [detail, imageUsage] = await Promise.all([
      getConsoleProject(key, projectId),
      listProjectImageUsage(key).catch(() => unavailableProjectImageUsageResponse()),
    ]);
    // Fetch each app's full detail (spec/route/backing services) in parallel.
    const apps = await Promise.all(
      detail.apps.map((a) => getConsoleApp(key, a.id).catch(() => null)),
    );
    return {
      detail,
      services: await buildServices(
        key,
        apps.filter((a): a is ConsoleAppDetail => a !== null),
        projectAppImageMeasurements(imageUsage, projectId),
      ),
      imageMeasurement: projectImageMeasurement(imageUsage, projectId),
    };
  } catch (error) {
    if (isFugueNotFound(error)) return null;
    throw error;
  }
}

async function buildServices(
  key: string,
  apps: ConsoleAppDetail[],
  appImages: ReadonlyMap<string, ProjectImageMeasurement>,
): Promise<WorkbenchService[]> {
  const appServices = await Promise.all(apps.map(async (app): Promise<Extract<WorkbenchService, { kind: 'app' }>> => {
    const failure = lastFailedOperation(app);
    const databaseResizeRecovered = failure?.type === DATABASE_RESIZE_OPERATION && failure.id
      ? await getDatabaseResizeRecovery(key, app.id, failure.id).catch(() => false)
      : false;
    return {
      kind: 'app',
      id: app.id,
      name: app.name,
      app,
      phase: app.status?.phase,
      imageMeasurement: appImages.get(app.id) ?? { measurement_status: 'unavailable' },
      failureNotice: observedFailureNotice(app, databaseResizeRecovered),
    };
  }));
  const services: WorkbenchService[] = [];
  const seenBackingServices = new Set<string>();
  for (const service of appServices) {
    services.push(service);
    for (const svc of service.app.backing_services ?? []) {
      if (!svc.id) continue;
      if (seenBackingServices.has(svc.id)) continue;
      seenBackingServices.add(svc.id);
      services.push({
        kind: 'db',
        id: svc.id,
        name: svc.name || svc.type || 'database',
        svc,
        phase: svc.status,
        configuredImageRef: svc.spec?.postgres?.image?.trim() || undefined,
      });
    }
  }
  return services;
}

export default async function ProjectDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ service?: string; tab?: string }>;
}) {
  const initialObservedNow = Date.now();
  const { session } = await requireActivePageSession();
  const { t } = await getRequestI18n();
  const { projectId: rawProjectId } = await params;
  const projectId = decodeURIComponent(rawProjectId);
  const { service: initialServiceId, tab: initialTab } = await searchParams;

  const loaded = await loadProject(session.email, projectId);
  if (!loaded) {
    notFound();
  }

  const { detail, services, imageMeasurement } = loaded;
  const projectName = detail.project_name || detail.project?.name || projectId;
  const appCount = services.filter((service) => service.kind === 'app').length;

  // Add app and backing-service volumes; the deduplicated project image
  // measurement is passed to the project metric separately.
  const usages = services.map((s) =>
    s.kind === 'app' ? s.app.current_resource_usage : s.svc.current_resource_usage,
  );
  const totalCpu = usages.reduce((sum, u) => sum + (u?.cpu_millicores ?? 0), 0);
  const totalMem = usages.reduce((sum, u) => sum + (u?.memory_bytes ?? 0), 0);
  const disks = services.map((service) => (
    service.kind === 'app'
      ? readAppDiskUsage(service.app)
      : readDiskUsage(service.svc.current_resource_usage)
  ));
  if (appCount < detail.apps.length) disks.push(readDiskUsage(undefined));
  const diskUsage = sumDiskUsage(disks);

  return (
    <AppLayout>
      <div className="page">
        <div className="crumb">
          <Link href="/projects">{t("Projects")}</Link>
          <span> / </span>
          <span>{projectName}</span>
        </div>

        <div className="phead">
          <div>
            <h1>{projectName}</h1>
            <div className="meta project-heading-id">
              <CopyValue value={detail.project_id} label={t("Project ID")} />
              {detail.project?.slug && detail.project.slug !== projectName && <span>· {detail.project.slug}</span>}
            </div>
          </div>
          <div className="actions">
            <Link href={`/projects/${encodeURIComponent(detail.project_id)}/releases`} className="btn">
              {t("Builds and releases")}
            </Link>
            <Link href="/projects" className="btn">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
              {t("Back to projects")}
            </Link>
          </div>
        </div>

        <section className="project-overview" aria-labelledby="project-overview-heading">
          <h2 id="project-overview-heading">{t("Project overview")}</h2>
          <div className="pstat">
            <div className="pstat-item">
              <span className="pstat-k">{t("Apps")}</span>
              <span className="pstat-v">{appCount}</span>
            </div>
            <div className="pstat-item">
              <span className="pstat-k">{t("CPU usage")}</span>
              <span className="pstat-v">{fmtMillicores(totalCpu)}</span>
            </div>
            <div className="pstat-item">
              <span className="pstat-k">{t("Memory usage")}</span>
              <span className="pstat-v">{fmtBytes(totalMem)}</span>
            </div>
            <div className="pstat-item">
              <DiskUsageMetric usage={diskUsage} image={imageMeasurement} labelClassName="pstat-k" valueClassName="pstat-v" />
            </div>
            <div className="pstat-item">
              <span className="pstat-k">{t("Updated")}</span>
              <span className="pstat-v">{fmtDate(detail.project?.updated_at)}</span>
            </div>
          </div>
        </section>

        <ProjectWorkbench
          services={services}
          projectId={detail.project_id}
          projectName={detail.project?.name || projectName}
          projectDescription={detail.project?.description || ''}
          initialServiceId={initialServiceId}
          initialTab={initialTab}
          initialObservedNow={initialObservedNow}
        />
      </div>
    </AppLayout>
  );
}
