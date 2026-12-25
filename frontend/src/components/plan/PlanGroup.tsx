import { memo, useMemo, useRef, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import type { PlanItem } from '../../types';
import { childRows } from '../../lib/details';
import { countFiles, formatSize } from '../../lib/format';
import type { Origins } from '../../lib/origins';
import { showingLine, showMoreLabel } from '../../lib/plan';
import type { PathWords } from '../../lib/summary';
import PathText from '../PathText';
import PlanRow from './PlanRow';

interface HeadProps {
  bodyId: string;
  open: boolean;
  onToggle: () => void;
  icon: LucideIcon;
  title: string;
  where: PathWords;  // "to Downloads\\Images", or "nothing here moves"
  count: string;  // "88 files", or "53 items"
  size?: string;  // "318 MB"
  buttonRef?: Ref<HTMLButtonElement>;
}

/**
 * The header of a group: one button that opens and closes it, with the group's name, where its files
 * go, how many there are and their size. In a narrow window these stand under the name. The spaces
 * keep the words apart in the button's name: a gap only parts them on screen.
 */
export function GroupHead({ bodyId, open, onToggle, icon: Icon, title, where, count, size = '', buttonRef }: HeadProps) {
  return (
    <h3>
      <button ref={buttonRef} type="button" className="group-head" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
        <Icon className="fr-icon" aria-hidden="true" />
        <span className="group-name">{title}</span>{' '}
        <span className="group-where"><PathText {...where} /></span>{' '}
        <span className="group-count">{count}</span>{' '}
        <span className="group-size">{size}</span>
        <ChevronDown className="fr-icon chevron" aria-hidden="true" />
      </button>
    </h3>
  );
}

interface Props {
  id: string;           // the id of its body, which its button controls
  groupKey: string;     // its key in the dialog: the folder its files go to
  folder: string;       // the folder being tidied: names are shown below it
  icon: LucideIcon;
  title: string;        // "Images", or "Documents and Images" when two rules send files to one folder
  destination: string;  // "Downloads\Images"
  items: PlanItem[];    // the files it lists: all of the group's, or those find matched
  size: number;         // their size
  open: boolean;
  shown: number;        // how many of them it shows
  onToggle: (key: string) => void;
  onShowMore: (key: string) => void;
  origins: Origins;     // where the files on screen were downloaded from
}

/**
 * A group of files that go into one folder: a table of File, Details and Size that
 * shows its first rows, and "Show more" for the next ones. A closed group puts no rows on the page,
 * so a plan of thousands of files opens at once.
 */
function PlanGroup({ id, groupKey, folder, icon, title, destination, items, size, open, shown, onToggle, onShowMore, origins }: Props) {
  const body = useRef<HTMLTableSectionElement>(null);
  const visible = Math.min(shown, items.length);
  // A closed group has no rows, so it is not gone through at all.
  const rows = useMemo(() => (open ? items.slice(0, visible) : []), [open, items, visible]);
  const child = useMemo(() => childRows(rows), [rows]);
  // The focus goes to the first of the rows that "Show more" adds, where reading goes on. Tab then
  // reaches "Show more" again, under them.
  const showMore = () => {
    flushSync(() => onShowMore(groupKey));
    body.current?.rows[visible]?.focus();
  };
  return (
    <section className="fr-panel fr-group" data-state={open ? 'open' : 'closed'}>
      <GroupHead
        bodyId={id} open={open} onToggle={() => onToggle(groupKey)} icon={icon} title={title}
        where={{ before: 'to ', path: destination }} count={countFiles(items.length)} size={formatSize(size)}
      />
      <div id={id} hidden={!open} className="group-body">
        {open && (
          <>
            <table className="fr-table rows">
              <caption className="sr-only">{`${title}: ${countFiles(items.length)} to ${destination}`}</caption>
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Details</th>
                  <th scope="col" className="fr-num">Size</th>
                </tr>
              </thead>
              <tbody ref={body}>
                {rows.map((item, i) => (
                  <PlanRow key={item.source} folder={folder} item={item} child={child[i]} origins={origins} />
                ))}
              </tbody>
            </table>
            {visible < items.length && (
              <p className="more">
                {showingLine(visible, items.length)}{' '}
                <button type="button" className="btn-link" onClick={showMore}>{showMoreLabel(visible, items.length)}</button>
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

// Typing in find, or opening another group, leaves the props of this one as they were, so its
// rows are not drawn again.
export default memo(PlanGroup);
