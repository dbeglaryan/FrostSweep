import { useState } from 'react';
import { FolderOpen } from 'lucide-react';

/** What can be done with a path. Each says what went wrong, or null. A browser can only copy it. */
export interface PathActions {
  platform: string;
  onShow: ((path: string) => Promise<string | null>) | null;
  onOpenFolder: ((folder: string) => Promise<string | null>) | null;
  onCopyPath: (path: string) => Promise<string>;
}

/** A button for one path, with what came of it under it. */
export default function PathButton({ label, name, act }: { label: string; name: string; act: () => Promise<string | null> }) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="btn" aria-label={`${label}: ${name}`} onClick={async () => { setNote(null); setNote(await act()); }}>
        <FolderOpen size={16} aria-hidden="true" /> {label}
      </button>
      <span role="status" className="note">{note}</span>
    </>
  );
}
