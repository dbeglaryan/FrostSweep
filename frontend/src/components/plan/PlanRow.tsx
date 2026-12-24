import { Info, type LucideIcon } from 'lucide-react';
import type { PlanItem } from '../../types';
import { formatSize } from '../../lib/format';
import { relativeTo, rowDetails, type DetailKind } from '../../lib/plan';

// The icon of each kind of detail, and whether it is said in the warn colour. A file that leaves
// a synced folder or this drive will be (E4).
const LOOKS: Record<DetailKind, { icon: LucideIcon; warn: boolean }> = {
  renamed: { icon: Info, warn: false },
};

interface Props {
  folder: string;  // the folder being tidied: names are shown below it
  item: PlanItem;
}

/**
 * One file of a group (section 5.8): its name, at most two lines of details, and its size. The row
 * can take the focus, so the focus can go to the first of the rows that "Show more" adds.
 */
export default function PlanRow({ folder, item }: Props) {
  return (
    <tr tabIndex={-1}>
      <td>{relativeTo(folder, item.source)}</td>
      <td>
        {rowDetails(item).map(d => {
          const { icon: Icon, warn } = LOOKS[d.kind];
          return (
            <span key={d.kind} className={warn ? 'det warn' : 'det'}>
              <Icon size={16} aria-hidden="true" />
              {d.text}
            </span>
          );
        })}
      </td>
      <td className="r">{formatSize(item.size)}</td>
    </tr>
  );
}
