import { useEffect, useId, useRef, useState } from 'react';
import type { FolderChoice } from '../../lib/folders';
import FrostSweepMark from '../FrostSweepMark';

interface Props {
  choices: FolderChoice[];
  initial: string | null;                // the folder chosen at first, or null for "Another folder…"
  onLook: (path: string) => void;        // look through the chosen folder
  onChooseAnother: () => void;           // the system's folder picker
  canDrop: boolean;                      // a folder dropped on the window is looked through (desktop app)
  computer: string;                      // "this PC"
  locked: boolean;
}

/**
 * Welcome (section 5.1 of the design): one question, the folders to choose from, one main button.
 * Nothing is read until the person presses it. The sample folder (E6) comes later, so its link is
 * not here yet.
 */
export default function Welcome({ choices, initial, onLook, onChooseAnother, canDrop, computer, locked }: Props) {
  const id = useId();
  // What the person chose, or undefined before they choose. A folder no longer listed is not chosen.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const selected = picked === null || choices.some(c => c.path === picked) ? (picked ?? null) : initial;
  const chosen = choices.find(c => c.path === selected) ?? null;
  // A click on "Another folder…" opens the picker. Arrow keys only move the choice, so a person on
  // the keyboard is not sent into a dialog while going through the list: the main button opens it.
  const pointer = useRef(false);
  // The page opens with the focus on the main button, so Enter looks through the folder that is
  // chosen. In a short window the button sits below the fold: scrolling only as far as it needs
  // keeps as much of the question in view as fits, where focus() alone would centre the button.
  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    main.current?.focus({ preventScroll: true });
    main.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  return (
    <div className="welcome">
      <FrostSweepMark size={48} />
      <div className="page-head">
        <h2 className="t-title">Which folder is messy?</h2>
        <p className="t-lead text-text-2">
          FrostSweep looks through a folder and suggests where each file should go. Nothing moves until you approve the plan.
        </p>
      </div>
      <fieldset disabled={locked} className="card min-w-0" onKeyDown={() => { pointer.current = false; }}>
        <legend className="sr-only">Folder to tidy</legend>
        <ul className="choices">
          {choices.map(c => (
            <li key={c.path}>
              <label className="choice">
                <input type="radio" name={`${id}-folder`} checked={selected === c.path} onChange={() => setPicked(c.path)} />
                <span>{c.name}</span>
                <span className="sub">{c.line}</span>
              </label>
            </li>
          ))}
          <li>
            <label
              className="choice"
              onPointerDown={() => { pointer.current = true; }}
              onClick={() => {
                // A click on the words reaches the radio button too, so only the first one counts.
                if (!pointer.current) return;
                pointer.current = false;
                onChooseAnother();
              }}
            >
              <input type="radio" name={`${id}-folder`} checked={selected === null} onChange={() => setPicked(null)} />
              <span>Another folder…</span>
              <span className="sub">Choose any folder on {computer}.</span>
            </label>
          </li>
        </ul>
      </fieldset>
      <div>
        <button
          ref={main} id="look-through" type="button" disabled={locked} className="btn btn-main"
          onClick={() => (chosen ? onLook(chosen.path) : onChooseAnother())}
        >
          {chosen ? `Look through ${chosen.name}` : 'Choose another folder…'}
        </button>
      </div>
      {canDrop && <p className="meta">You can also drop a folder on this window.</p>}
      <section aria-labelledby={`${id}-how`}>
        <h2 id={`${id}-how`} className="t-section mb-3">How it works</h2>
        <ol className="how">
          <li><b>Look through</b><span className="text-text-2">FrostSweep reads the folder. Nothing changes.</span></li>
          <li><b>Check the plan</b><span className="text-text-2">See every file that would move, and why the others stay.</span></li>
          <li><b>Approve</b><span className="text-text-2">Files move into folders. You can undo the whole run, even after a restart.</span></li>
        </ol>
      </section>
    </div>
  );
}
