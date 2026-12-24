import { useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { PAGE, showMoreLabel } from '../../lib/plan';

interface Props<T> {
  items: T[];
  keyOf: (item: T) => string;
  className: string;
  label: string;                                      // what the list holds, for screen readers
  showing: (shown: number, total: number) => string;  // "Showing 200 of 950 copies."
  children: (item: T) => ReactNode;                   // the content of a row
}

/**
 * A list that shows 200 rows at first and 200 more with each "Show more", so a report of thousands
 * of files opens at once. The focus then goes to the first new row, where reading goes on.
 */
export default function PagedList<T>({ items, keyOf, className, label, showing, children }: Props<T>) {
  const list = useRef<HTMLUListElement>(null);
  const [limit, setLimit] = useState(PAGE);
  const shown = Math.min(limit, items.length);
  const showMore = () => {
    flushSync(() => setLimit(shown + PAGE));
    (list.current?.children[shown] as HTMLElement | undefined)?.focus();
  };
  return (
    <>
      {/* role: without bullets, Safari no longer takes it for a list */}
      <ul ref={list} role="list" aria-label={label} className={className}>
        {items.slice(0, shown).map(item => <li key={keyOf(item)} tabIndex={-1}>{children(item)}</li>)}
      </ul>
      {shown < items.length && (
        <p className="more">
          {showing(shown, items.length)}{' '}
          <button type="button" className="btn-link" onClick={showMore}>{showMoreLabel(shown, items.length)}</button>
        </p>
      )}
    </>
  );
}
