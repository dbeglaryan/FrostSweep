import { Archive, Cloud, FileSearch, Globe, HardDrive, Info, Link, type LucideIcon } from 'lucide-react';
import type { DetailKind, RowDetail } from '../../lib/details';

// What the file leaves is said in the warn colour, and in words as well.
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
    <span className={warn ? 'det warn' : 'det'}>
      <Icon size={16} aria-hidden="true" />
      <span>{detail.text}</span>
    </span>
  );
}
