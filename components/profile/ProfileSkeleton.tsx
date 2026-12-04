import { Bone, FormSkeleton, PanelSkeleton } from "@/components/ui/Skeleton";

export function ProfileMethodsSkeleton() {
  return (
    <>
      <PanelSkeleton><FormSkeleton rows={1} action /></PanelSkeleton>
      <PanelSkeleton>
        <div className="form sk-stack">
          {[108, 92].map(width => (
            <div className="sk-between sk-stagger" key={width}>
              <div className="sk-inline"><Bone width={24} size="icon" /><Bone width={width} /></div>
              <Bone width={82} size="button" />
            </div>
          ))}
        </div>
      </PanelSkeleton>
      <PanelSkeleton><FormSkeleton rows={1} action /></PanelSkeleton>
      <PanelSkeleton><FormSkeleton rows={2} action /></PanelSkeleton>
    </>
  );
}
