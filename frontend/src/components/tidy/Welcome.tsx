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
 * Welcome: one question, the folders to choose from, one main button. Nothing is read until the
 * person presses it.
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
    <>
      <div className="fr-panel fr-panel-main">
        <div className="fr-line gap-4 items-start">
          <FrostSweepMark large />
          <div className="fr-grow">
            <h2 className="fr-hero">Which folder is messy?</h2>
            <p className="fr-quiet fr-prose mt-1">
              FrostSweep looks through a folder and suggests where each file should go. Nothing moves until you approve the plan.
            </p>
          </div>
        </div>
        <fieldset disabled={locked} className="min-w-0" onKeyDown={() => { pointer.current = false; }}>
          <legend className="sr-only">Folder to tidy</legend>
          <ul className="choices">
            {choices.map(c => (
              <li key={c.path}>
                <label className="choice">
                  <input type="radio" className="fr-check" name={`${id}-folder`} checked={selected === c.path} onChange={() => setPicked(c.path)} />
                  <span className="fr-medium wrap-anywhere">{c.name}</span>
                  <span className={`choice-line fr-quiet ${c.line === c.path ? 'fr-path' : 'fr-small'}`}>{c.line}</span>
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
                <input type="radio" className="fr-check" name={`${id}-folder`} checked={selected === null} onChange={() => setPicked(null)} />
                <span className="fr-medium">Another folder…</span>
                <span className="choice-line fr-small fr-quiet">Choose any folder on {computer}.</span>
              </label>
            </li>
          </ul>
        </fieldset>
        <div className="fr-line fr-wrap">
          <button
            ref={main} id="look-through" type="button" disabled={locked} className="fr-button fr-button-main fr-button-large"
            onClick={() => (chosen ? onLook(chosen.path) : onChooseAnother())}
          >
            {chosen ? `Look through ${chosen.name}` : 'Choose another folder…'}
          </button>
          {canDrop && <p className="fr-quiet">You can also drop a folder on this window.</p>}
        </div>
      </div>
      <section aria-labelledby={`${id}-how`} className="fr-panel">
        <div className="fr-panel-head"><h2 id={`${id}-how`}>How it works</h2></div>
        <ol className="how fr-panel-body">
          <li><b className="fr-medium">Look through</b><span className="fr-note fr-quiet">FrostSweep reads the folder. Nothing changes.</span></li>
          <li><b className="fr-medium">Check the plan</b><span className="fr-note fr-quiet">See every file that would move, and why the others stay.</span></li>
          <li><b className="fr-medium">Approve</b><span className="fr-note fr-quiet">Files move into folders. You can undo the whole run, even after a restart.</span></li>
        </ol>
      </section>
    </>
  );
}
