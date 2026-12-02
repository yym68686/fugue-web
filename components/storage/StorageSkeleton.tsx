import { Bone } from "@/components/ui/Skeleton";

export function StorageCardsSkeleton() {
  return (
    <div className="storage-list">
      {Array.from({ length: 3 }, (_, i) => (
        <div className="panel sk-storage-card sk-stagger" key={i}>
          <Bone width={i % 2 ? 114 : 147} size="heading" /><Bone width={60} size="chip" />
          <Bone width="83%" size="hint" /><Bone width={45} size="hint" />
        </div>
      ))}
    </div>
  );
}
