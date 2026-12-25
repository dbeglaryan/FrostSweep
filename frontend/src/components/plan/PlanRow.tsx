import { memo, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { PlanItem } from '../../types';
import { MOST_DETAILS, rowDetails } from '../../lib/details';
import { formatSize, visible } from '../../lib/format';
import type { Origins } from '../../lib/origins';
import { nameOf, relativeTo } from '../../lib/plan';
import Detail from './Detail';

interface Props {
  folder: string;    // the folder being tidied: names are shown below it
  item: PlanItem;
  child: boolean;    // it is kept together with the file above it, so it shows under that file
  origins: Origins;
}

/**
 * One file of a group: its name, at most two lines of details, and its size. A file kept together
 * with the one above it is indented under it and has no details of its own: it goes where that file
 * goes. The row can take the focus, so the focus can go to the first of the rows that "Show more" adds.
 */
function PlanRow({ folder, item, child, origins }: Props) {
  const row = useRef<HTMLTableRowElement>(null);
  const { source } = item;
  const read = useCallback(() => origins.siteOf(source), [origins, source]);
  const site = useSyncExternalStore(origins.subscribe, read, read);
  // Where it came from is the last detail, so nobody asks for it when there is no room to show it.
  const room = !child && rowDetails(item).length < MOST_DETAILS;
  useEffect(() => {
    if (room && row.current) return origins.watch(row.current, source);
  }, [origins, room, source]);

  return (
    <tr ref={row} tabIndex={-1} className={child ? 'child' : undefined}>
      <td className="wrap-anywhere">
        {visible(child ? nameOf(source) : relativeTo(folder, source))}
        {child && <span className="sr-only">, kept together with the file above</span>}
      </td>
      <td>{!child && rowDetails(item, site).map(d => <Detail key={d.kind} detail={d} />)}</td>
      <td className="fr-num">{formatSize(item.size)}</td>
    </tr>
  );
}

// The rows on screen stay as they are when "Show more" adds others under them.
export default memo(PlanRow);
