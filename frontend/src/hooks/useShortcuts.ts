import { useEffect, useRef } from 'react';
import { nextRegion, shortcutOf, type Shortcut } from '../lib/shell';

/** What each shortcut does now. One that is left out has nothing to do, so its key keeps its usual meaning. */
export type ShortcutHandlers = Partial<Record<Shortcut, () => void>>;

/**
 * The keys of section 8.1 of the design that work in every view. None of them moves or puts back
 * files: the most one does is open the plan, which still needs Move.
 */
export function useShortcuts(handlers: ShortcutHandlers, mac: boolean) {
  // The listener is added once and reads the handlers of the latest render.
  const latest = useRef(handlers);
  useEffect(() => { latest.current = handlers; });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An open dialog has its own keys, and the page behind it cannot be used.
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
      const shortcut = shortcutOf(e, mac);
      const run = shortcut ? latest.current[shortcut] : undefined;
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mac]);
}

// The regions F6 moves between, in order, and where the focus lands in each: the current view in the
// nav pane, the page itself, so the arrow keys scroll it, and the strip's button if it has one.
const REGIONS: { id: string; target: string | null }[] = [
  { id: 'app-nav', target: '[aria-current="page"]' },
  { id: 'app-page', target: null },
  { id: 'app-strip', target: 'button' },
];

/** F6: focus the next region, or with Shift the one before. */
export function focusNextRegion(back: boolean) {
  const regions = REGIONS.flatMap(({ id, target }) => {
    const el = document.getElementById(id);
    return el ? [{ el, target }] : [];
  });
  const current = regions.findIndex(r => r.el.contains(document.activeElement));
  const next = regions[nextRegion(current, regions.length, back)];
  if (!next) return;
  // A narrow window hides some controls, such as the Settings item at the bottom of the nav pane.
  const inside = next.target
    ? [...next.el.querySelectorAll<HTMLElement>(next.target)].find(el => el.checkVisibility())
    : undefined;
  (inside ?? next.el).focus();
}
