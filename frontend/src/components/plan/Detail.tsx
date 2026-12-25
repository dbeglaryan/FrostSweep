import { Archive, Cloud, FileSearch, Globe, HardDrive, Info, Link, type LucideIcon } from 'lucide-react';
import type { DetailKind, RowDetail } from '../../lib/details';

// What the file leaves has the warn colour on its icon. The words say it, and stay quiet: in a synced
// folder every file can have the same ones.
const LOOKS: Record<DetailKind, { icon: LucideIcon; warn: boolean }> = {
  sync: { icon: Cloud, warn: true },
  drive: { icon: HardDrive, warn: true },
  renamed: { icon: Info, warn: false },
  together: { icon: Link, warn: false },
  content: { icon: FileSearch, warn: false },
  compound: { icon: Archive, warn: false },
  site: { icon: Globe, warn: false },
};

/** One detail of a file in the plan, or of a row of "Where files will go": an icon and a few words. */
export default function Detail({ detail }: { detail: RowDetail }) {
  const { icon: Icon, warn } = LOOKS[detail.kind];
  return (
    <span className="detail">
      <Icon className={warn ? 'fr-icon fr-icon-small fr-warn' : 'fr-icon fr-icon-small'} aria-hidden="true" />
      <span>{detail.text}</span>
    </span>
  );
}
