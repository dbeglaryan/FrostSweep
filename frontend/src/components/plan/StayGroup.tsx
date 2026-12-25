import type { Ref } from 'react';
import {
  AppWindow, ArrowUpRight, CircleAlert, Cloud, Code, Copy, EyeOff, FileQuestionMark, FileX, FolderCheck,
  FolderSymlink, Funnel, Globe, Info, Link, Loader, Lock, Shield, type LucideIcon,
} from 'lucide-react';
import { countItems, formatCount } from '../../lib/format';
import type { StayKind, StayRow } from '../../lib/plan';
import WhichFiles from '../WhichFiles';
import { GroupHead } from './PlanGroup';

// What went wrong with one file has the alert circle, and a reason this
// page does not know yet the information circle.
const ICONS: Record<StayKind, LucideIcon> = {
  project: Code, app: AppWindow, unfinished: Loader, shortcut: ArrowUpRight, hidden: EyeOff,
  scratch_copy: EyeOff, cloud: Cloud, protected: Lock, in_place: FolderCheck, identical: Copy, identical_moves: Copy,
  no_rule: FileQuestionMark, no_destination: FileQuestionMark, family: Link,
  family_no_name: Link, put_back: Link, saved_page: Globe, saved_page_folder: Globe, unreadable: FileX, filtered: Funnel,
  reserved_name: CircleAlert, destination_unusable: CircleAlert, not_planned: CircleAlert,
  link_on_the_way: FolderSymlink, folder_replaced: FolderSymlink, changed: CircleAlert, gone: CircleAlert,
  name_taken: CircleAlert, other: Info,
};

interface Props {
  id: string;           // the id of its body, which its button controls
  rows: StayRow[];
  count: number;        // the items in the rows
  open: boolean;
  onToggle: () => void;
  buttonRef: Ref<HTMLButtonElement>;  // "See why" opens the group and moves the focus here
  onAddRule: () => void;
  onEditRules: () => void;
}

/**
 * "Stay where they are" is the last group, with a row for each reason, its count, why
 * those items stay and a few of their names. Files that fit no rule can get one in Rules.
 */
export default function StayGroup({ id, rows, count, open, onToggle, buttonRef, onAddRule, onEditRules }: Props) {
  return (
    <section className="fr-panel fr-group" data-state={open ? 'open' : 'closed'}>
      <GroupHead
        bodyId={id} open={open} onToggle={onToggle} icon={Shield} title="Stay where they are"
        where={{ before: 'nothing here moves' }} count={countItems(count)} buttonRef={buttonRef}
      />
      <div id={id} hidden={!open} className="group-body">
        {open && (
          <ul className="fr-list stays">
            {rows.map(row => {
              const Icon = ICONS[row.kind];
              return (
                <li key={row.key} className="fr-row">
                  <Icon className="fr-icon fr-icon-small" aria-hidden="true" />
                  <div className="fr-grow">
                    <p><b className="font-medium">{row.label}.</b> <span className="fr-quiet">{row.why}</span></p>
                    {row.examples && <p className="fr-small fr-faint wrap-anywhere">{row.examples}</p>}
                    {row.list.length > 0 && <WhichFiles link label={`Show all ${formatCount(row.list.length)}`} list={row.list} about={row.label} />}
                    {row.kind === 'no_rule' && (
                      <div><button type="button" className="btn-link" onClick={onAddRule}>Add a rule</button></div>
                    )}
                    {row.kind === 'no_destination' && (
                      <div><button type="button" className="btn-link" onClick={onEditRules}>Edit rules</button></div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
