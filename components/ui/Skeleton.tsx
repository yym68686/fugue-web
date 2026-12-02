import type { ReactNode } from "react";

export function Bone({
  width = "100%",
  size = "line",
  className = "",
}: {
  width?: number | string;
  size?: "hint" | "line" | "heading" | "title" | "chip" | "button" | "field" | "icon" | "avatar" | "bar";
  className?: string;
}) {
  return <span className={`sk sk-${size} ${className}`} style={{ inlineSize: width }} />;
}

export function LoadingRegion({
  label,
  name,
  className = "",
  children,
}: {
  label: string;
  name: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status" className={`sk-region ${className}`} data-skeleton={name}>
      <span className="sr-only">{label}</span>
      <div className="sk-content" aria-hidden="true">{children}</div>
    </div>
  );
}

export function PanelSkeleton({ children, action = false }: { children: ReactNode; action?: boolean }) {
  return (
    <div className="panel">
      <div className="panel-h">
        <Bone width={126} size="heading" />
        {action && <Bone width={76} size="button" />}
      </div>
      {children}
    </div>
  );
}

type Cell = "text" | "detail" | "chip" | "icon" | "bar" | "button";

export function TableSkeleton({
  columns,
  rows = 3,
  className = "",
}: {
  columns: readonly Cell[];
  rows?: number;
  className?: string;
}) {
  return (
    <div className="table-scroll">
      <table className={`tbl sk-table ${className}`}>
        <thead><tr>{columns.map((cell, i) => (
          <th key={i} className={`sk-cell-${cell}`}><Bone width={i === 0 ? 82 : 52} size="hint" /></th>
        ))}</tr></thead>
        <tbody>{Array.from({ length: rows }, (_, row) => (
          <tr key={row} className="record-row sk-stagger">{columns.map((cell, col) => (
            <td key={col} className={`sk-cell-${cell}`}>
              {cell === "detail" ? (
                <div className="sk-stack">
                  <Bone width={row % 2 === 0 ? "80%" : "64%"} />
                  <Bone width="54%" size="hint" />
                </div>
              ) : cell === "bar" ? (
                <div className="sk-stack"><Bone width={42} size="hint" /><Bone size="bar" /></div>
              ) : (
                <Bone width={cell === "text" ? (row % 2 === 0 ? "69%" : "83%") : cell === "icon" ? 8 : cell === "chip" ? 62 : 32} size={cell === "text" ? "line" : cell} />
              )}
            </td>
          ))}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function MetricsSkeleton({
  layout = "kpi",
  count = 4,
  notes = false,
}: {
  layout?: "kpi" | "overview" | "services" | "storage";
  count?: number;
  notes?: boolean | readonly number[];
}) {
  const grid = { kpi: "kpi-row", overview: "pstat", services: "services-stats", storage: "admin-storage-summary" }[layout];
  const item = { kpi: "kpi", overview: "pstat-item", services: "services-stat", storage: "panel" }[layout];
  return (
    <div className={`${grid}${layout === "kpi" && count === 4 ? " kpi-row-four" : ""} sk-metrics`}>
      {Array.from({ length: count }, (_, i) => (
        <div className={`${item} sk-stagger`} key={i}>
          <Bone width={i % 2 ? 64 : 82} size="hint" />
          <Bone width={48 + (i % 3) * 14} size="heading" />
          {(notes === true || (notes !== false && notes.includes(i))) && <Bone width={92} size="hint" />}
        </div>
      ))}
    </div>
  );
}

export function FormSkeleton({ rows = 2, layout = "rows", action = false }: {
  rows?: number;
  layout?: "rows" | "stacked";
  action?: boolean;
}) {
  return (
    <>
      <div className={layout === "rows" ? "form" : "sk-stack sk-fields"}>
        {Array.from({ length: rows }, (_, i) => (
          <div className={`${layout === "rows" ? "form-row" : "sk-stack"} sk-stagger`} key={i}>
            <Bone width={i % 2 ? 72 : 100} size="hint" />
            <Bone size="field" />
          </div>
        ))}
      </div>
      {action && <div className="form-foot"><Bone width={100} size="button" /></div>}
    </>
  );
}

export function CodeSkeleton({ editor = false }: { editor?: boolean }) {
  return (
    <div className={`${editor ? "fs-code" : "logbox"} sk-code`}>
      {[82, 63, 92, 43, 73, 56, 88, 35].map((width, i) => (
        <div className="sk-code-line sk-stagger" key={i}>
          {editor && <Bone width={12} size="hint" />}
          <Bone width={`${width}%`} size="hint" />
        </div>
      ))}
    </div>
  );
}
