"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Bone, CodeSkeleton, FormSkeleton, LoadingRegion, MetricsSkeleton, PanelSkeleton, TableSkeleton } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n/client";

type Section = "domains" | "environment" | "logs" | "images" | "metrics" | "requests" | "file-tree" | "file";

export function FileTreeSkeleton({ nested = false }: { nested?: boolean }) {
  return (
    <div className="sk-file-tree">
      {(nested ? [62, 44] : [64, 43, 76, 54]).map((width, i) => (
        <div className="fs-row sk-stagger" key={i}>
          <Bone width={14} size="icon" />
          <Bone width={`${width}%`} />
          <Bone width={32} size="hint" className="sk-file-size" />
        </div>
      ))}
    </div>
  );
}

export function EnvironmentSkeleton() {
  return (
    <PanelSkeleton action>
      <div className="kvedit">
        {Array.from({ length: 3 }, (_, i) => (
          <div className="kvedit-row sk-stagger" key={i}>
            <Bone size="field" />
            <Bone size="field" />
            <Bone width={36} size="button" />
          </div>
        ))}
      </div>
      <div className="form-foot"><Bone width={75} size="button" /><Bone width={94} size="button" /></div>
    </PanelSkeleton>
  );
}

export function WorkbenchSkeleton({ section }: { section: Section }) {
  const t = useT();
  return (
    <LoadingRegion name={section} label={t("Loading…")}>
      {section === "domains" && <TableSkeleton columns={["detail", "chip", "chip", "button"]} rows={2} className="domains-table" />}
      {section === "environment" && <EnvironmentSkeleton />}
      {section === "logs" && <CodeSkeleton />}
      {section === "images" && <TableSkeleton columns={["detail", "text", "chip", "text", "button"]} className="images-table sk-images-table" />}
      {section === "metrics" && <MetricsSkeleton />}
      {section === "requests" && <TableSkeleton columns={["detail", "chip", "text"]} className="request-table" />}
      {section === "file-tree" && (
        <div className="fs-split sk-files">
          <div className="fs-side"><FileTreeSkeleton /></div>
          <div className="fs-main sk-file-preview"><CodeSkeleton editor /></div>
        </div>
      )}
      {section === "file" && <CodeSkeleton editor />}
    </LoadingRegion>
  );
}

export function ProjectBodySkeleton({ children }: { children: ReactNode }) {
  const params = useSearchParams();
  const service = params.get("service");
  if (!service) return children;

  const tab = params.get("tab");
  const settings = service === "__project__";
  return (
    <div className="wb-main workbench-detail">
      <div className="svc-detail-head">
        <Bone width={70} size="button" />
        <Bone width={180} size="heading" />
        {!settings && <Bone width={58} size="chip" />}
      </div>
      {!settings && (
        <div className="tabs workbench-tabs sk-tabs">
          {(tab === "Overview" || tab === "Failover" ? [54, 72, 58] : [47, 100, 46, 46, 57, 90, 59])
            .map((width, i) => <span className="tab" key={i}><Bone width={width} /></span>)}
        </div>
      )}
      {settings || tab === "Settings" ? (
        <>
          <PanelSkeleton><FormSkeleton rows={2} action /></PanelSkeleton>
          <PanelSkeleton><FormSkeleton action /></PanelSkeleton>
        </>
      ) : tab === "Environment variables" ? <EnvironmentSkeleton />
        : tab === "Logs" ? <PanelSkeleton action><CodeSkeleton /></PanelSkeleton>
        : tab === "Files" ? <PanelSkeleton action><FileTreeSkeleton /></PanelSkeleton>
        : tab === "Images" ? <PanelSkeleton action><TableSkeleton columns={["detail", "text", "chip", "text", "button"]} className="images-table sk-images-table" /></PanelSkeleton>
        : tab === "Observability" ? (
          <>
            <div className="toolbar sk-inline"><Bone width={95} size="button" /><Bone width={70} size="button" /><Bone width={85} size="button" /></div>
            <PanelSkeleton><MetricsSkeleton /></PanelSkeleton>
            <PanelSkeleton><TableSkeleton columns={["detail", "chip", "text"]} className="request-table" /></PanelSkeleton>
          </>
        ) : tab === "Overview" || tab === "Failover" ? (
          <PanelSkeleton><FormSkeleton rows={3} /></PanelSkeleton>
        ) : (
          <>
            <PanelSkeleton><FormSkeleton rows={3} action /></PanelSkeleton>
            <PanelSkeleton action><TableSkeleton columns={["detail", "chip", "chip", "button"]} rows={2} className="domains-table" /></PanelSkeleton>
          </>
        )}
    </div>
  );
}
