import type { ReactNode } from "react";
import { Icon, type IconName } from "./icon";

type LabelProps = {
  icon: IconName;
  title: ReactNode;
  summary?: ReactNode;
  count?: number;
  nested?: boolean;
  compact?: boolean;
  action?: ReactNode;
  thumbnail?: ReactNode;
};

// The same row can belong to a native disclosure or a stateful button.
// Keep expansion, persistence and navigation with the owner of each list.
export function GroupLabel({ icon, title, summary, count, nested, compact, thumbnail, action }: LabelProps) {
  return <>
    <span className="st-symbol" data-icon={icon}>
      {thumbnail ?? <Icon name={icon} className={nested || compact ? "size-[18px]" : "size-[22px]"} />}
    </span>
    <span className="st-branch-name">
      {title}
      {summary != null && summary !== "" && <small>{summary}</small>}
    </span>
    {action != null && <span className="st-branch-action">{action}</span>}
    {count != null && <span className="st-count">{count}</span>}
    <Icon name="down" className="st-chevron size-4" />
  </>;
}

export function GroupSummary(props: LabelProps) {
  return <summary className={props.compact ? "st-toggle st-compact-toggle" : "st-toggle"}>
    <GroupLabel {...props}/>
  </summary>;
}
