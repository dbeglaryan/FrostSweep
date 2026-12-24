import { Check, Search } from 'lucide-react';
import { useState } from 'react';

interface Props {
  extensions: string[];
  selected: Set<string>;
  onToggle: (ext: string) => void;
  onSelectAll: () => void;
  onSelectNone: () => void;
}

export default function FileTypeGrid({ extensions, selected, onToggle, onSelectAll, onSelectNone }: Props) {
  const [search, setSearch] = useState('');
  const filtered = extensions.filter(e => e.includes(search.toLowerCase()));

  if (extensions.length === 0) {
    return (
      <p className="text-sm italic py-2 text-text-2">
        Look through a folder to see its file types.
      </p>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-3 mb-2">
        <div className="relative flex-1 max-w-[250px]">
          <Search size={16} className="absolute left-2 top-2 text-text-2 pointer-events-none" />
          <input
            type="text"
            aria-label="Find a file type"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Find a file type"
            className="input pl-8"
          />
        </div>
        <button onClick={onSelectAll} className="btn-link text-xs">
          Select all
        </button>
        <button onClick={onSelectNone} className="btn-link text-xs">
          Select none
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {filtered.map(ext => (
          // The check mark and aria-pressed say which types are chosen, not the colour alone
          <button key={ext} onClick={() => onToggle(ext)} aria-pressed={selected.has(ext)} className="chip">
            {selected.has(ext) && <Check size={12} />}
            {ext}
          </button>
        ))}
      </div>
    </div>
  );
}
