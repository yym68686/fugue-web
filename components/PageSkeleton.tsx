import AppLayout from "@/components/AppLayout";
import { Bone, FormSkeleton, LoadingRegion, MetricsSkeleton, PanelSkeleton, TableSkeleton } from "@/components/ui/Skeleton";
import { ProjectBodySkeleton } from "@/components/workbench/WorkbenchSkeleton";
import { getRequestI18n } from "@/lib/i18n/server";

type PageHeader = { title: string; meta?: number; action?: number };

const pages = {
  projects: { title: "Projects", meta: 95, action: 102 },
  project: { title: "Project", meta: 218, action: 112 },
  "new-project": { title: "New project", action: 112 },
  billing: { title: "Billing", action: 100 },
  keys: { title: "Access keys", meta: 84, action: 94 },
  servers: { title: "Server nodes", action: 122 },
  cluster: { title: "Cluster", meta: 160 },
  services: { title: "All services", meta: 205 },
  users: { title: "User management", meta: 220 },
  "admin-storage": { title: "Platform object storage", action: 126 },
  "admin-settings": { title: "Platform settings" },
} satisfies Record<string, PageHeader>;

type Page = keyof typeof pages;

function ProjectCards() {
  return (
    <div className="proj-grid" data-skeleton-layout="project-cards">
      {Array.from({ length: 6 }, (_, i) => (
        <div className="proj-card sk-stagger" key={i}>
          <div className="proj-card-h">
            <Bone width={8} size="icon" />
            <div className="proj-card-title"><Bone width={i % 2 ? 110 : 154} size="heading" /></div>
            <Bone width={62} size="chip" />
          </div>
          <div className="proj-card-stats">
            {[32, 50, 55].map(width => (
              <div className="stat sk-stack" key={width}>
                <Bone width={width} size="heading" />
                <Bone width={34} size="hint" />
              </div>
            ))}
          </div>
          <div className="proj-card-foot sk-between">
            <Bone width={100} size="hint" />
            <div className="sk-inline"><Bone width={18} size="icon" /><Bone width={18} size="icon" /></div>
          </div>
        </div>
      ))}
    </div>
  );
}

function ProjectSkeleton() {
  return (
    <>
      <div className="project-overview" data-skeleton-layout="project-overview">
        <div className="sk-section-heading"><Bone width={124} size="heading" /></div>
        <MetricsSkeleton layout="overview" count={5} />
      </div>
      <ProjectBodySkeleton>
        <div className="wb-sec">
          <Bone width={52} size="hint" />
          <Bone width={12} size="hint" />
          <Bone width={108} size="button" className="wb-sec-act" />
        </div>
        <div className="svc-grid" data-skeleton-layout="service-cards">
          {Array.from({ length: 3 }, (_, i) => (
            <div className="svc-card sk-stagger" key={i}>
              <div className="svc-card-body">
                <div className="svc-card-top"><Bone width={16} size="icon" /><Bone width={i % 2 ? 126 : 104} size="heading" /></div>
                <div className="svc-card-phase"><Bone width={7} size="icon" /><Bone width={90} size="hint" /></div>
                <div className="svc-card-metrics">
                  {[24, 42, 48].map(width => <div className="svc-card-metric sk-stack" key={width}><Bone width={width} size="hint" /><Bone width={width + 8} /></div>)}
                </div>
              </div>
              <div className="svc-card-foot"><Bone width={64} size="button" /><Bone width={52} size="button" /></div>
            </div>
          ))}
        </div>
      </ProjectBodySkeleton>
    </>
  );
}

function KeyRows({ nodeKeys = false }: { nodeKeys?: boolean }) {
  return (
    <div className="list">
      {Array.from({ length: nodeKeys ? 2 : 4 }, (_, i) => (
        <div className={`row-item ${nodeKeys ? "server-key-row" : "key-row"} sk-stagger`} key={i}>
          {!nodeKeys && <Bone width={8} size="icon" className="dot-lead" />}
          <div className="main-col sk-stack">
            <div className="sk-inline"><Bone width={i % 2 ? 125 : 155} size="heading" /><Bone width={54} size="chip" /></div>
            <Bone width={148} size="hint" />
            {!nodeKeys && <div className="sk-inline">{[52, 72, 63].map(width => <Bone width={width} size="chip" key={width} />)}</div>}
          </div>
          <div className="stats"><Bone width={34} size="button" /></div>
        </div>
      ))}
    </div>
  );
}

function ServerInventory() {
  return (
    <>
      <div className="server-toolbar">
        <Bone width={60} size="heading" />
        <div className="meta sk-inline"><Bone width={82} /><Bone width={71} /></div>
        <Bone width={74} size="button" />
        <div className="server-filters"><Bone width={400} size="field" className="server-search" /><Bone width={207} size="field" /></div>
      </div>
      <div className="panel">
        {[0, 1].map(i => (
          <div className="server-card sk-stagger" key={i}>
            <div className="server-card-header">
              <div className="server-heading sk-stack"><Bone width={150} size="heading" /><Bone width={188} size="hint" /></div>
              <Bone width={54} size="chip" /><Bone width={68} size="button" />
              <div className="server-resource-summary">
                {[44, 68, 51].map(width => <div className="sk-stack" key={width}><Bone width={width} size="hint" /><Bone size="bar" /></div>)}
              </div>
            </div>
          </div>
        ))}
      </div>
      <PanelSkeleton><KeyRows nodeKeys /></PanelSkeleton>
    </>
  );
}

function BillingSkeleton() {
  return (
    <>
      <MetricsSkeleton notes={[1, 2]} />
      <div className="sk-panels">
        <PanelSkeleton><FormSkeleton rows={3} action /></PanelSkeleton>
        <PanelSkeleton><TableSkeleton columns={["text", "text", "text"]} /></PanelSkeleton>
        <PanelSkeleton><TableSkeleton columns={["chip", "text", "text", "text", "text"]} className="billing-events" /></PanelSkeleton>
        <PanelSkeleton><TableSkeleton columns={["text", "text", "text", "text", "chip", "text"]} rows={2} /></PanelSkeleton>
      </div>
    </>
  );
}

function AdminStorageSkeleton() {
  return (
    <>
      <Bone width={240} size="hint" />
      <MetricsSkeleton layout="storage" count={3} notes />
      <div className="panel admin-storage-section sk-stack"><Bone width={184} size="heading" /><Bone width="79%" /><Bone width="67%" /></div>
      {([
        ["detail", "detail", "detail", "chip", "text", "text"],
        ["detail", "detail", "text", "chip", "detail"],
      ] as const).map(columns => (
        <div className="panel admin-storage-section" key={columns.length}>
          <div className="admin-storage-heading"><Bone width={220} size="heading" /><Bone width={132} size="field" /></div>
          <div className="admin-storage-table"><TableSkeleton columns={columns} rows={2} /></div>
          <div className="admin-storage-mobile">
            {[0, 1].map(i => <article className="sk-stack sk-stagger" key={i}><Bone width={146} size="heading" /><Bone width={104} size="hint" /><Bone width="84%" /><Bone width="62%" /></article>)}
          </div>
        </div>
      ))}
    </>
  );
}

function NewProjectSkeleton() {
  return (
    <div className="wizard">
      <div className="panel wizard-block">
        <div className="wizard-block-h"><Bone width={168} size="heading" /></div>
        <div className="wizard-src">
          {[94, 100, 88].map(width => <div className="src-card sk-stagger" key={width}><Bone width={22} size="icon" /><Bone width={width} /><Bone width="83%" size="hint" /></div>)}
        </div>
      </div>
      <PanelSkeleton><FormSkeleton rows={1} /></PanelSkeleton>
      <PanelSkeleton><FormSkeleton rows={4} /></PanelSkeleton>
      <div className="wizard-foot"><Bone width={116} size="button" /></div>
    </div>
  );
}

function PageBody({ page }: { page: Page }) {
  switch (page) {
    case "projects": return <ProjectCards />;
    case "project": return <ProjectSkeleton />;
    case "new-project": return <NewProjectSkeleton />;
    case "billing": return <BillingSkeleton />;
    case "keys": return <PanelSkeleton><KeyRows /></PanelSkeleton>;
    case "servers": return <ServerInventory />;
    case "cluster": return (
      <>
        <MetricsSkeleton />
        <PanelSkeleton><TableSkeleton columns={["text", "text", "text", "chip", "chip", "bar", "bar", "bar"]} className="tbl-cluster" /></PanelSkeleton>
      </>
    );
    case "services": return (
      <div className="panel services-panel">
        <div className="panel-h"><Bone width={132} size="heading" /><Bone width={64} size="hint" /></div>
        <div className="services-controls"><Bone width="min(66%, 320px)" size="field" /><Bone width={68} size="button" /></div>
        <TableSkeleton columns={["text", "chip", "chip", "text", "text", "text", "text", "text", "text", "text"]} className="tbl-services" rows={5} />
      </div>
    );
    case "users": return (
      <>
        <div className="users-results"><Bone width={82} size="hint" /></div>
        <div className="panel">
          <TableSkeleton columns={["text", "chip", "chip", "text", "text", "text", "text", "text"]} className="admin-users-table" rows={5} />
        </div>
      </>
    );
    case "admin-storage": return <AdminStorageSkeleton />;
    case "admin-settings": return (
      <div className="sk-panels">
        <PanelSkeleton><FormSkeleton rows={2} action /></PanelSkeleton>
        <PanelSkeleton><FormSkeleton rows={3} action /></PanelSkeleton>
        <PanelSkeleton><FormSkeleton rows={1} action /></PanelSkeleton>
      </div>
    );
  }
}

/** Keep the console shell and the route's layout while its data streams. */
export default function PageSkeleton({ page }: { page: Page }) {
  return <AppLayout><PageLoadingContent page={page} /></AppLayout>;
}

export async function PageLoadingContent({ page }: { page: Page }) {
  const { t } = await getRequestI18n();
  const { title, meta, action }: PageHeader = pages[page];
  const pageClass = page === "admin-storage" ? "admin-storage-page" : page === "services" ? "services-page" : "";
  return (
    <LoadingRegion name={page} label={`${t(title)} · ${t("Loading…")}`} className={`page page-skeleton ${pageClass}`}>
      {page === "project" && (
        <div className="crumb sk-crumb">
          <Bone width={55} size="hint" />
          <Bone width={5} size="hint" />
          <Bone width={91} size="hint" />
        </div>
      )}
      <div className={page === "users" ? "phead users-header" : "phead"}>
        <div className="sk-stack sk-page-heading">
          <Bone width={page === "users" ? 205 : page === "project" ? 212 : 265} size="title" />
          {meta && <Bone width={meta} size="line" />}
        </div>
        {action && <div className="actions"><Bone width={action} size="button" /></div>}
        {page === "users" && <div className="actions users-controls">
          <div className="services-search"><Bone size="field" /></div>
          <Bone width={62} size="button" />
        </div>}
      </div>
      <PageBody page={page} />
    </LoadingRegion>
  );
}
