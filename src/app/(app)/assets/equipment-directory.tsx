import type { ReactNode } from "react";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { groupEquipment } from "@/lib/equipment-groups";
import { EquipmentBranch, GroupOrder } from "./equipment-branch";

export const SORTS = [
  { key: "type", label: "Type, then name" },
  { key: "name", label: "Name (A to Z)" },
  { key: "location", label: "Location" },
  { key: "newest", label: "Newest added" },
  { key: "oldest", label: "Oldest installed" },
] as const;

export function EquipmentHeader({ title = "Equipment", subtitle, children }: {
  title?: string; subtitle: ReactNode; children: ReactNode;
}) {
  return <header className="eq-header st-group-header">
    <div className="min-w-0">
      <h1>{title}</h1>
      <p aria-live="polite">{subtitle}</p>
    </div>
    <div className="eq-actions no-print">{children}</div>
  </header>;
}

export function EquipmentViews({ view, byType, byBuilding, list }: {
  view: string; byType: string; byBuilding: string; list: string;
}) {
  const flat = view === "list";
  const building = view === "building";
  return <div className="eq-picker no-print">
    <div role="group" aria-label="Equipment view">
      <Link href={building ? byBuilding : byType} scroll={false} aria-current={!flat ? "page" : undefined}>
        <Icon name="more" className="size-4" />Groups
      </Link>
      <Link href={list} scroll={false} aria-current={flat ? "page" : undefined}>
        <Icon name="list" className="size-4" />List
      </Link>
    </div>
    {!flat && <GroupOrder buildingFirst={building} byType={byType} byBuilding={byBuilding} />}
  </div>;
}

type Site = { id: string; name: string; parentId: string | null };

export function EquipmentTree<T extends { locationId: string | null; category: string }>({
  rows, loc, buildingFirst, reveal, memory, renderRow,
}: {
  rows: T[]; loc: ReadonlyMap<string, Site>; buildingFirst: boolean;
  reveal: boolean; memory: (branch: string[]) => string | undefined;
  renderRow: (unit: T) => ReactNode;
}) {
  return <div className="st-panel eq-directory st-tree">
    {groupEquipment(rows, loc, buildingFirst).map(group =>
      <EquipmentBranch key={group.key} title={group.label} count={group.count} kind={group.kind}
        initial={reveal} memoryKey={memory([group.key])}
        summary={group.children.length === 1 ? group.children[0].label :
          group.children.length + (buildingFirst ? " types" : " locations")}>
        {group.children.map(child =>
          <EquipmentBranch key={child.key} title={child.label} count={child.items.length} kind={child.kind}
            nested initial={reveal || group.children.length === 1} memoryKey={memory([group.key, child.key])}>
            {child.items.map(renderRow)}
          </EquipmentBranch>)}
      </EquipmentBranch>)}
  </div>;
}
