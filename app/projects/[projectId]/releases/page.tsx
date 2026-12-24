import Link from "next/link";
import { notFound } from "next/navigation";
import AppLayout from "@/components/AppLayout";
import PackageReleases from "@/components/projects/PackageReleases";
import { requireActivePageSession } from "@/lib/auth/page-access";
import { getRequestI18n } from "@/lib/i18n/server";
import { getConsoleProject, isFugueNotFound } from "@/lib/fugue/console";
import { getCachedWorkspaceAccessByEmail } from "@/lib/server/session-state-cache";

export const dynamic = "force-dynamic";

export default async function ReleasesPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { session } = await requireActivePageSession();
  const { projectId } = await params;
  const { t } = await getRequestI18n();
  const workspace = await getCachedWorkspaceAccessByEmail(session.email);
  if (!workspace || !/^project_[a-zA-Z0-9_-]+$/.test(projectId)) notFound();
  const detail = await getConsoleProject(workspace.adminKeySecret, projectId).catch((error) => {
    if (isFugueNotFound(error)) notFound();
    throw error;
  });
  if (detail.project_id !== projectId || (detail.project?.tenant_id && detail.project.tenant_id !== workspace.tenantId)) notFound();
  return (
    <AppLayout>
      <div className="page">
        <div className="crumb">
          <Link href="/projects">{t("Projects")}</Link><span> / </span>
          <Link href={"/projects/" + projectId}>{detail.project_name || detail.project?.name || projectId}</Link><span> / </span>
          <span>{t("Builds and releases")}</span>
        </div>
        <PackageReleases projectId={projectId} />
      </div>
    </AppLayout>
  );
}
