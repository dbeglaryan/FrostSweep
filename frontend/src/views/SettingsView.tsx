import type { ReactNode } from 'react';
import { ExternalLink, FolderOpen, Info, Keyboard, Trash2 } from 'lucide-react';
import ThemeToggle from '../components/ThemeToggle';
import { runsKept } from '../lib/about';
import { KEPT_RUNS } from '../lib/history';

/** The rows whose button can say what came of it. */
export type SettingsRow = 'history' | 'folder' | 'report';

interface Props {
  notice: ReactNode;
  notes: Partial<Record<SettingsRow, string>>;  // what came of a row's button
  computer: string;         // "this PC", "this Mac" or "this computer"
  runs: number | null;      // how many the history has, or null until it is read
  version: string | null;
  locked: boolean;          // a request is running, or the file service does not answer
  onClearHistory: () => void;                // asks first
  onShortcuts: () => void;
  onOpenFolder: (() => void) | null;  // null in a browser, as onReport
  onReport: (() => void) | null;
  onAbout: () => void;
}

function Row({ title, text, note, children }: { title: string; text: string; note?: string; children: ReactNode }) {
  return (
    <li className="fr-setting">
      <div>
        <h2>{title}</h2>
        <p className="fr-hint">{text}</p>
      </div>
      {children}
      {/* Under both, so the button that was pressed stays where it is */}
      {note && <p className="note">{note}</p>}
    </li>
  );
}

/** Settings: the appearance, the history, and where to find help. */
export default function SettingsView(p: Props) {
  return (
    <>
      <div className="fr-head">
        <h1 tabIndex={-1} className="max-w-fit">Settings</h1>
      </div>
      {p.notice}
      <section className="fr-panel settings">
        <ThemeToggle />
      </section>
      <ul className="fr-panel fr-list settings">
        <Row
          title="History" note={p.notes.history}
          text={`FrostSweep keeps a record of the last ${KEPT_RUNS} runs on ${p.computer}, so you can put files back and find where they went.${
            p.runs === null ? '' : ` ${runsKept(p.runs)}`}`}
        >
          <button id="clear-history" type="button" className="fr-button fr-button-risk" disabled={p.locked || !p.runs} onClick={p.onClearHistory}>
            <Trash2 className="fr-icon fr-icon-small" aria-hidden="true" /> Clear history…
          </button>
        </Row>
      </ul>
      <ul className="fr-panel fr-list settings">
        <Row title="Keyboard shortcuts" text="Every action works from the keyboard.">
          <button type="button" className="fr-button" aria-keyshortcuts="F1" onClick={p.onShortcuts}>
            <Keyboard className="fr-icon fr-icon-small" aria-hidden="true" /> Show shortcuts
          </button>
        </Row>
        {p.onOpenFolder && (
          <Row title="Settings folder" text="Where your rules and the history are saved." note={p.notes.folder}>
            <button type="button" className="fr-button" onClick={p.onOpenFolder}>
              <FolderOpen className="fr-icon fr-icon-small" aria-hidden="true" /> Open settings folder
            </button>
          </Row>
        )}
        {p.onReport && (
          <Row title="Report a problem" text="Opens the project page in your browser." note={p.notes.report}>
            <button type="button" className="fr-button" onClick={p.onReport}>
              <ExternalLink className="fr-icon fr-icon-small" aria-hidden="true" /> Report a problem
            </button>
          </Row>
        )}
      </ul>
      <ul className="fr-panel fr-list settings">
        <Row title="About" text={`FrostSweep${p.version === null ? '' : ` ${p.version}`}. Works offline.`}>
          <button type="button" className="fr-button" onClick={p.onAbout}>
            <Info className="fr-icon fr-icon-small" aria-hidden="true" /> About FrostSweep
          </button>
        </Row>
      </ul>
    </>
  );
}
