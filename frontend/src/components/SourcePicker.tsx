import { FolderOpen, Clock } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';

interface Props {
  folder: string;
  recentFolders: string[];
  onFolderChange: (f: string) => void;
  onChoose: () => void;  // opens the folder picker
}

export default function SourcePicker({ folder, recentFolders, onFolderChange, onChoose }: Props) {
  const [showRecent, setShowRecent] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown on click outside or Escape
  useEffect(() => {
    if (!showRecent) return;
    const handleClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowRecent(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowRecent(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [showRecent]);

  const inputId = 'source-folder-input';

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <label htmlFor={inputId} className="font-semibold whitespace-nowrap">
        Folder
      </label>
      <input
        id={inputId}
        type="text"
        value={folder}
        onChange={e => onFolderChange(e.target.value)}
        placeholder="Choose a folder to tidy"
        className="input flex-1 min-w-[200px] w-auto"
      />
      <button id="choose-folder" onClick={onChoose} className="btn">
        <FolderOpen size={16} /> Choose folder…
      </button>
      {recentFolders.length > 0 && (
        <div className="relative" ref={dropdownRef}>
          <button
            onClick={() => setShowRecent(!showRecent)}
            aria-expanded={showRecent}
            className="btn"
          >
            <Clock size={16} /> Recent folders
          </button>
          {showRecent && (
            <div
              role="listbox"
              className="menu absolute top-full mt-1 right-0 z-50 min-w-[300px] max-w-[500px]"
            >
              {recentFolders.map((f, i) => (
                <button
                  key={i}
                  role="option"
                  aria-selected={f === folder}
                  onClick={() => { onFolderChange(f); setShowRecent(false); }}
                  className="menu-item truncate"
                >
                  {f}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
