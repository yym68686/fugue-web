import Link from "next/link";
import { Suspense } from "react";
import AppLayout from "@/components/AppLayout";
import { PageLoadingContent } from "@/components/PageSkeleton";
import NewProjectWizard from "@/components/projects/NewProjectWizard";
import { requireActivePageSession } from "@/lib/auth/page-access";
import { getWorkspaceAccessByEmail } from "@/lib/workspace/store";
import { getAuthContext, workspaceCapacity } from "@/lib/fugue/console";
import { deploymentTargets } from "@/lib/fugue/runtime-management";
import { getRequestI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

async function getRuntimes(email: string) {
  const workspace = await getWorkspaceAccessByEmail(email);
  if (!workspace)
    return { runtimes: [], error: "Your workspace is not ready yet." };
  try {
    const [runtimes, auth] = await Promise.all([
      deploymentTargets(workspace.adminKeySecret, workspace.tenantId),
      getAuthContext(workspace.adminKeySecret).catch(() => null),
    ]);
    const canReserve = auth?.tenantId === workspace.tenantId && auth.scopes.includes("runtime.reserve");
    const storage = auth?.tenantId === workspace.tenantId
      ? await workspaceCapacity(workspace).catch(() => undefined)
      : undefined;
    return { runtimes, canReserve, storage };
  } catch {
    return {
      runtimes: [],
      error:
        "Server inventory is unavailable. Auto-assign will use the backend's default placement.",
    };
  }
}

export default async function NewProjectPage() {
  const { session } = await requireActivePageSession();
  return (
    <AppLayout>
      <Suspense fallback={<PageLoadingContent page="new-project" />}>
        <NewProjectContent email={session.email} />
      </Suspense>
    </AppLayout>
  );
}

async function NewProjectContent({ email }: { email: string }) {
  const { t } = await getRequestI18n();
  const { runtimes, error, canReserve, storage } = await getRuntimes(email);

  return (
    <div className="page">
      <div className="phead">
        <div>
          <h1>{t("New project")}</h1>
        </div>
        <div className="actions">
          <Link className="btn ghost" href="/projects">
            {t("Back to projects")}
          </Link>
        </div>
      </div>

      <NewProjectWizard runtimes={runtimes} runtimeError={error} canReserve={canReserve} storage={storage} />
    </div>
  );
}
