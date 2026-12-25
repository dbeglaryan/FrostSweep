import { useState, type FormEvent } from 'react';
import { Copy, FolderOpen, History as HistoryIcon, ListChecks, Search, Settings, type LucideIcon } from 'lucide-react';
import { keyLabel, keyShortcut, NAV_FIELD, VIEWS, type View } from '../lib/shell';
import FrostSweepMark from './FrostSweepMark';

const ICONS: Record<View, LucideIcon> = {
  tidy: FolderOpen, history: HistoryIcon, duplicates: Copy, rules: ListChecks, settings: Settings,
};

interface Props {
  view: View;
  onChoose: (view: View) => void;
  onFind: (query: string) => void;  // opens History and looks for this
  mac: boolean;  // Cmd instead of Ctrl
}

/**
 * The frame of the window: the brand, "Where did it go?" in the top bar, and the nav pane with the
 * four views and, at its end, Settings. In a narrow window the pane becomes a bar at the bottom, and
 * the field a button. That bar has room for five items, so Settings stands in it with its word: a
 * "More" there would hold nothing else. The button opens the field of History, where the answer is
 * shown, not a field over the bar.
 */
export default function AppNav({ view, onChoose, onFind, mac }: Props) {
  const [query, setQuery] = useState('');
  const [tipOff, setTipOff] = useState(false);  // Escape hides the tooltip until the button is left
  const find = (e: FormEvent) => {
    e.preventDefault();
    onFind(query);
    setQuery('');  // it goes on in the field of History
  };
  const item = (id: View, label: string, key: string) => {
    const Icon = ICONS[id];
    return (
      <button type="button" data-view={id} onClick={() => onChoose(id)} aria-current={view === id ? 'page' : undefined}
        aria-keyshortcuts={keyShortcut(key, mac)} className="fr-nav-link">
        <Icon className="fr-icon" aria-hidden="true" /><span>{label}</span>
      </button>
    );
  };
  const [settings] = VIEWS.filter(v => v.id === 'settings');

  return (
    <>
      <div className="fr-brand"><FrostSweepMark /><span>FrostSweep</span></div>
      <header id="app-top" className="fr-top">
        <form role="search" className="fr-field fr-search" onSubmit={find}>
          <Search className="fr-icon fr-icon-small" aria-hidden="true" />
          <input
            id={NAV_FIELD} type="search" autoComplete="off" spellCheck={false} aria-label="Where did it go?"
            placeholder="Where did it go?" aria-keyshortcuts={keyShortcut('F', mac)} value={query} onChange={e => setQuery(e.target.value)}
          />
          <kbd className="fr-key" aria-hidden="true">{keyLabel('F', mac)}</kbd>
        </form>
        <div className="fr-top-end">
          <button type="button" onClick={() => onFind('')} aria-label="Where did it go?" aria-keyshortcuts={keyShortcut('F', mac)}
            className="fr-button fr-button-quiet fr-button-icon fr-search-open"
            onKeyDown={e => { if (e.key === 'Escape') setTipOff(true); }}
            onBlur={() => setTipOff(false)} onPointerLeave={() => setTipOff(false)}>
            <Search className="fr-icon" aria-hidden="true" />
            <span className="fr-tip" aria-hidden="true" hidden={tipOff}>Where did it go?</span>
          </button>
        </div>
      </header>
      <nav id="app-nav" aria-label="Main" className="fr-side">
        <ul className="fr-nav places">
          {VIEWS.filter(v => v.id !== 'settings').map(v => <li key={v.id}>{item(v.id, v.label, v.key)}</li>)}
        </ul>
        <div className="fr-nav fr-side-end">{item(settings.id, settings.label, settings.key)}</div>
      </nav>
    </>
  );
}
