import { notFound } from "next/navigation";
import AppLayout from "@/components/AppLayout";
import TemplateDeploy from "@/components/templates/TemplateDeploy";
import { getRequestI18n } from "@/lib/i18n/server";
import { getProjectTemplate } from "@/lib/templates/store";

export const dynamic = "force-dynamic";
export default async function TemplatePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [template, { t }] = await Promise.all([getProjectTemplate(token), getRequestI18n()]);
  if (!template) notFound();
  const count = template.apps.length;
  return (
    <AppLayout>
      <div className="page">
        <div className="phead">
          <div>
            <div className="eyebrow">{t("Shared template")}</div>
            <h1>{template.name}</h1>
            <div className="meta">
              {template.description && `${template.description} · `}
              {t(count === 1 ? "{count} app" : "{count} apps", { count })}
            </div>
          </div>
        </div>
        <TemplateDeploy token={token} template={template} />
      </div>
    </AppLayout>
  );
}
