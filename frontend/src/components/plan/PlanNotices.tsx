import { Cloud, HardDrive } from 'lucide-react';
import type { PlanNotice } from '../../lib/details';
import Notice from '../Notice';

interface Props {
  id: string;             // so what comes next, such as Review the plan, can be described by them
  notices: PlanNotice[];
  asked: boolean;         // the plan is open: files leaving a synced folder then need the person
  onEditRule: (rule: string | null) => void;
}

/** The notices about files that leave a synced folder or this drive, each with at most one link. */
export default function PlanNotices({ id, notices, asked, onEditRule }: Props) {
  if (notices.length === 0) return null;
  return (
    <div id={id} className="notices">
      {notices.map(n => (
        <Notice
          key={n.key} tone={asked && n.kind === 'sync' ? 'warn' : 'info'} icon={n.kind === 'sync' ? Cloud : HardDrive}
          title={n.title} text={n.text}
        >
          {n.change && (
            <button type="button" className="btn-link" onClick={() => onEditRule(n.change?.rule ?? null)}>{n.change.label}</button>
          )}
        </Notice>
      ))}
    </div>
  );
}
