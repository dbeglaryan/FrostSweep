import { useEffect, useState, type ReactNode } from 'react';
import { Lock, RefreshCw, Square } from 'lucide-react';

interface Props {
  small?: string;        // the small line over the title, such as "Downloads has 265 items."
  title: string;
  text?: string;         // a plain sentence under the title
  busy?: boolean;        // the plan is being made again: the words are read once it is ready
  // Looking through: the spinner before the words, how many files it looked at, and Stop beside them.
  looking?: boolean;
  count?: string | null;  // it changes all the time, so it is outside the live region
  onStop?: () => void;
  notice?: ReactNode;    // between the words and the buttons, such as files that would leave a synced folder
  children?: ReactNode;  // under the words: the main button, the lock line and the link on the right
}

/**
 * The summary card of sections 5.2, 5.3, 5.7, 5.11 and 5.17: what the plan says, and what to do
 * next. Only its words are the live region, so a new state is read out without the names of the
 * buttons. Every state is this one card, so the region stays on the page from looking through to
 * the summary: a screen reader reads the new words of a region, not a region that is new.
 */
export default function PlanSummary({ small, title, text, busy, looking = false, count, onStop, notice, children }: Props) {
  return (
    <div className={looking ? 'card summary looking' : 'card summary'}>
      <div className="words">
        {looking && <Spinner />}
        <div className="min-w-0">
          <div role="status" aria-busy={busy || undefined}>
            {small && <p className="text-text-2 wrap-anywhere">{small}</p>}
            <h2 className={`${looking ? 't-section' : 't-title'} wrap-anywhere`}>{title}</h2>
            {text && <p className={looking ? 'text-text-2' : 'mt-1'}>{text}</p>}
          </div>
          {count && <p className="text-text-2">{count}</p>}
        </div>
      </div>
      {looking && onStop && (
        <button id="stop-look" type="button" className="btn" onClick={onStop}>
          <Square size={16} aria-hidden="true" /> Stop
        </button>
      )}
      {notice}
      {children && <div className="acts">{children}</div>}
    </div>
  );
}

/** "Nothing moves until you approve the plan.", beside the main button. */
export function LockLine() {
  return (
    <span className="lockline">
      <Lock size={16} aria-hidden="true" />
      Nothing moves until you approve the plan.
    </span>
  );
}

/** The link "Look through again" (F5), on the right of the summary. */
export function LookAgainLink({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button id="look-again" type="button" className="btn-link again" aria-keyshortcuts="F5" disabled={disabled} onClick={onClick}>
      <RefreshCw size={16} aria-hidden="true" />
      Look through again
    </button>
  );
}

/** The spinner turns only after 400 ms of waiting, so a quick answer shows no motion (section 3.6). */
export function Spinner() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), 400);
    return () => window.clearTimeout(timer);
  }, []);
  return <span aria-hidden="true" className={shown ? 'spin' : 'spin-wait'} />;
}
