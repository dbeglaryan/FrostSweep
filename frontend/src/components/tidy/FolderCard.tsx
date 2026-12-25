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

/** The folder, "Change folder", and the Options line that opens the options under it. */
export default function FolderCard({ folder, isProtected, service, menu, optionsLine, open, onToggle, locked, children }: Props) {
  const id = useId();
  const Icon = isProtected ? Lock : service ? Cloud : Folder;
  return (
    <section aria-labelledby={`${id}-name`} className="fr-panel">
      <div className="fr-panel-head py-3">
        <Icon className="fr-icon" aria-hidden="true" />
        <div className="fr-grow">
          <h2 id={`${id}-name`} className="wrap-anywhere">{baseName(folder)}</h2>
          <p className="fr-small fr-quiet"><span className="fr-path">{folder}</span>{service && <>{' '}<span className="inline-block">· Synced with {service}</span></>}</p>
        </div>
        {menu}
      </div>
      <button
        type="button" className="fold" disabled={locked}
        aria-expanded={open} aria-controls={open ? `${id}-options` : undefined} onClick={onToggle}
      >
        <SlidersHorizontal className="fr-icon fr-icon-small" aria-hidden="true" />
        <span className="fr-medium">Options:</span>
        <span className="fr-grow">{optionsLine}</span>
        <ChevronDown className="fr-icon fr-icon-small chevron" aria-hidden="true" />
      </button>
      {open && <div id={`${id}-options`} className="fold-body">{children}</div>}
    </section>
  );
}
