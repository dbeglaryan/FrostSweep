import { useState, type FormEvent, type ReactNode } from 'react';
import { Copy, History as HistoryIcon, Search, Settings, Signpost } from 'lucide-react';
import { keyLabel, keyShortcut, NAV_FIELD, VIEWS, type View } from '../lib/shell';
import FrostSweepMark from './FrostSweepMark';
import TidyIcon from './TidyIcon';

const ICONS: Record<View, ReactNode> = {
  tidy: <TidyIcon />,
  history: <HistoryIcon size={16} />,
  duplicates: <Copy size={16} />,
  rules: <Signpost size={16} />,
  settings: <Settings size={16} />,
};

interface Props {
  view: View;
  onChoose: (view: View) => void;
  onFind: (query: string) => void;  // opens History and looks for this
  mac: boolean;  // Cmd instead of Ctrl
}

/**
 * The nav pane: the brand, the four views and, at the bottom, Settings.
 * In a window narrower than 44rem it becomes a top row with the views as tabs, and Settings moves up
 * beside the brand, and so does a button in place of the "Where did it go?" field.
 */
export default function AppNav({ view, onChoose, onFind, mac }: Props) {
  const [query, setQuery] = useState('');
  const find = (e: FormEvent) => {
    e.preventDefault();
    onFind(query);
    setQuery('');  // it goes on in the field of History
  };
  const current = (id: View) => (view === id ? 'page' as const : undefined);
  const item = (id: View, label: string, key: string) => (
    <button type="button" data-view={id} onClick={() => onChoose(id)} aria-current={current(id)}
      aria-keyshortcuts={keyShortcut(key, mac)} className="nav-item">
      {ICONS[id]}<span>{label}</span>
    </button>
  );
  const [settings] = VIEWS.filter(v => v.id === 'settings');

  return (
    <nav id="app-nav" aria-label="Main" className="nav">
      <div className="brand">
        <FrostSweepMark size={24} />
        <span className="brand-name">FrostSweep</span>
        <button type="button" onClick={() => onFind('')} aria-label="Where did it go?" title="Where did it go?"
          aria-keyshortcuts={keyShortcut('F', mac)} className="btn btn-icon nav-narrow">
          <Search size={16} />
        </button>
        <button type="button" data-view="settings" onClick={() => onChoose('settings')} aria-current={current('settings')}
          aria-keyshortcuts={keyShortcut(settings.key, mac)} aria-label={settings.label} title={settings.label}
          className="btn btn-icon nav-narrow">
          <Settings size={16} />
        </button>
      </div>
      <form role="search" className="find nav-find" onSubmit={find}>
        <Search size={16} aria-hidden="true" />
        <input
          id={NAV_FIELD} type="search" className="input" autoComplete="off" spellCheck={false} aria-label="Where did it go?"
          placeholder="Where did it go?" aria-keyshortcuts={keyShortcut('F', mac)} value={query} onChange={e => setQuery(e.target.value)}
        />
        <kbd aria-hidden="true">{keyLabel('F', mac)}</kbd>
      </form>
      <ul className="nav-list">
        {VIEWS.filter(v => v.id !== 'settings').map(v => <li key={v.id}>{item(v.id, v.label, v.key)}</li>)}
      </ul>
      <div className="nav-end">{item(settings.id, settings.label, settings.key)}</div>
    </nav>
  );
}
