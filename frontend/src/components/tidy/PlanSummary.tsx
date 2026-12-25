import { useEffect, useState, type ReactNode } from 'react';
import { Lock, RefreshCw, Square } from 'lucide-react';

interface Props {
  small?: string;        // the small line over the title, such as "Downloads has 265 items."
  title: string;
  rest?: string;         // a second sentence of the title, which stands quietly under the first
  text?: string;         // a plain sentence under the title
  busy?: boolean;        // the plan is being made again: the words are read once it is ready
  // Looking through: the spinner before the words, how many files it looked at, and Stop beside them.
  looking?: boolean;
  count?: string | null;  // it changes all the time, so it is outside the live region
  onStop?: () => void;
  picture?: ReactNode;   // the strip under the words
  notice?: ReactNode;    // between the words and the buttons, such as files that would leave a synced folder
  children?: ReactNode;  // under the words: the main button, the lock line and "Look through again"
}

/**
 * The main panel of Tidy: what the plan says, and what to do next. Only its words are the live region,
 * so a new state is read out without the names of the buttons. Every state is this one panel, so the
 * region stays on the page from looking through to the summary: a screen reader reads the new words of
 * a region, not a region that is new.
 */
export default function PlanSummary({ small, title, rest, text, busy, looking = false, count, onStop, picture, notice, children }: Props) {
  return (
    <div className="fr-panel fr-panel-main">
      <div className="fr-line fr-wrap items-start">
        <div className="fr-line fr-grow items-start basis-56">
          {looking && <Spinner title />}
          <div className="min-w-0">
            <div role="status" aria-busy={busy || undefined}>
              {small && <p className="fr-quiet wrap-anywhere mb-1">{small}</p>}
              <h2 className="fr-hero wrap-anywhere">{title}{rest && <>{' '}<span>{rest}</span></>}</h2>
              {text && <p className="fr-quiet fr-prose mt-2">{text}</p>}
            </div>
            {count && <p className="fr-quiet mt-2">{count}</p>}
          </div>
        </div>
        {looking && onStop && (
          <button id="stop-look" type="button" className="fr-button" onClick={onStop}>
            <Square className="fr-icon fr-icon-small" aria-hidden="true" /> Stop
          </button>
        )}
      </div>
      {picture}
      {notice}
      {children && <div className="fr-line fr-wrap">{children}</div>}
    </div>
  );
}

/** "Nothing moves until you approve the plan.", beside the main button. */
export function LockLine() {
  return (
    <span className="fr-line fr-quiet gap-2">
      <Lock className="fr-icon fr-icon-small" aria-hidden="true" />
      Nothing moves until you approve the plan.
    </span>
  );
}

/** "Look through again" (F5), at the end of the row of the main button. */
export function LookAgainLink({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button id="look-again" type="button" className="fr-button fr-button-quiet look-again" aria-keyshortcuts="F5" disabled={disabled} onClick={onClick}>
      <RefreshCw className="fr-icon fr-icon-small" aria-hidden="true" />
      Look through again
    </button>
  );
}

/**
 * The spinner turns only after 400 ms of waiting, so a quick answer shows no motion. Its place is kept
 * until then, so nothing moves when it comes. title: it stands beside a large title.
 */
export function Spinner({ title = false }: { title?: boolean }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), 400);
    return () => window.clearTimeout(timer);
  }, []);
  return <span aria-hidden="true" className={`fr-busy${title ? ' h-(--fr-line-hero)' : ''}${shown ? '' : ' invisible'}`} />;
}
