import { memo, useMemo, useRef, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import type { PlanItem } from '../../types';
import { childRows } from '../../lib/details';
import { countFiles } from '../../lib/format';
import type { Origins } from '../../lib/origins';
import { showingLine, showMoreLabel } from '../../lib/plan';
import { rowCount } from '../../lib/summary';
import Line from '../tidy/Line';
import PlanRow from './PlanRow';

interface HeadProps {
  bodyId: string;
  open: boolean;
  onToggle: () => void;
  icon: LucideIcon;
  title: string;
  where: string;  // "to Downloads\Images", or "nothing here moves"
  count: string;  // "88 files · 318 MB", or "53 items"
  buttonRef?: Ref<HTMLButtonElement>;
}

/**
 * The header of a group (section 5.8): one button that opens and closes it, with the group's name,
 * where its files go and how many there are, then the 2 px line. The line is empty in review: it
 * fills as the files of the group move (section 5.9).
 */
export function GroupHead({ bodyId, open, onToggle, icon: Icon, title, where, count, buttonRef }: HeadProps) {
  return (
    <>
      <h3 className="grp-h">
        <button ref={buttonRef} type="button" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
          <ChevronDown size={16} className="chev" aria-hidden="true" />
          <Icon size={16} className="gi" aria-hidden="true" />
          {/* Where the files go shows beside the name, or under it in a narrow window. The other
              copy is hidden, so it is read once. The space keeps the two apart in the button's
              name: a margin only parts them on screen. */}
          <span className="name">{title}{' '}<small>{where}</small></span>
          <span className="num">{count}</span>
          <span className="dest">{where}</span>
        </button>
      </h3>
      <Line value={0} />
    </>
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
 * A group of files that go into one folder (section 5.8): a table of File, Details and Size that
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
    <section className="grp">
      <GroupHead
        bodyId={id} open={open} onToggle={() => onToggle(groupKey)} icon={icon} title={title}
        where={`to ${destination}`} count={rowCount({ files: items.length, size })}
      />
      <div id={id} hidden={!open}>
        {open && (
          <>
            <table className="rows">
              <caption className="sr-only">{`${title}: ${countFiles(items.length)} to ${destination}`}</caption>
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Details</th>
                  <th scope="col" className="r">Size</th>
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
