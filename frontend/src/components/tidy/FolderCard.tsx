import { useId, type ReactNode } from 'react';
import { ChevronDown, Cloud, Folder, Lock, SlidersHorizontal } from 'lucide-react';
import { baseName } from '../../lib/errors';

interface Props {
  folder: string;
  isProtected: boolean;  // a system folder, which FrostSweep does not tidy
  service?: string;      // what syncs the folder, such as OneDrive, once its plan says so
  menu: ReactNode;       // "Change folder"
  optionsLine: string;   // "with subfolders, all file types, no filters"
  open: boolean;         // the options panel is open
  onToggle: () => void;
  locked: boolean;       // the Options line cannot be used now, as while looking through
  children: ReactNode;   // the options panel
}

/**
 * The folder card of sections 5.2 to 5.4: the folder, "Change folder", and the Options line that
 * opens the options under it.
 */
export default function FolderCard({ folder, isProtected, service, menu, optionsLine, open, onToggle, locked, children }: Props) {
  const id = useId();
  const Icon = isProtected ? Lock : service ? Cloud : Folder;
  return (
    <section aria-labelledby={`${id}-name`} className="card">
      <div className="folder-head">
        <span className="ficon" aria-hidden="true"><Icon size={16} /></span>
        <div className="folder-name">
          <h2 id={`${id}-name`} className="t-section wrap-anywhere">{baseName(folder)}</h2>
          <p className="meta">{service ? `${folder} · Synced with ${service}` : folder}</p>
        </div>
        {menu}
      </div>
      <button
        type="button" className="opts-btn" disabled={locked}
        aria-expanded={open} aria-controls={open ? `${id}-options` : undefined} onClick={onToggle}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
        <span>Options:</span>
        <span className="grow">{optionsLine}</span>
        <ChevronDown size={16} aria-hidden="true" className={`chevron ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div id={`${id}-options`} className="opts-panel">{children}</div>}
    </section>
  );
}
