// Where the files of a plan were downloaded from, for "from example.com" on their rows. The file
// service reads it from each file, so only rows on screen are asked about, some at a time. A site
// is part of what the person did in the browser: the answers stay in memory while the plan is open,
// and go to no log, setting or file. It is only a hint, so nothing is said when it cannot be had.
import type { OriginsReply } from '../types';

/** The most files the file service reads in one call. */
export const ASK_AT_MOST = 200;
/** Rows that scroll past are gone within this time, so they are not asked about. */
export const ASK_DELAY_MS = 120;

export interface Origins {
  /** The plan is on screen: ask, also for the rows that waited. */
  start: () => void;
  /** The plan closed: ask for nothing more, and leave out answers still on their way. */
  stop: () => void;
  /** Ask about the file while its row is on screen. Returns the way to stop watching the row. */
  watch: (row: Element, source: string) => () => void;
  /** The site the file came from, or null while it is not known or when there is none. */
  siteOf: (source: string) => string | null;
  /** Calls `listener` when sites come. Returns the way to stop. */
  subscribe: (listener: () => void) => () => void;
}

export function createOrigins(ask: (sources: string[]) => Promise<OriginsReply>): Origins {
  const sites = new Map<string, string>();
  const asked = new Set<string>();
  const waiting = new Set<string>();  // on screen, and not asked about yet
  const listeners = new Set<() => void>();
  const rows = new Map<Element, string>();
  let observer: IntersectionObserver | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let open = false;
  let sending = false;
  let refused = false;

  const schedule = () => {
    if (!open || refused || sending || timer !== null || waiting.size === 0) return;
    timer = setTimeout(send, ASK_DELAY_MS);
  };

  // One call at a time, for the rows that are on screen when it is made.
  const send = () => {
    timer = null;
    const sources = [...waiting].slice(0, ASK_AT_MOST);
    if (sources.length === 0) return;
    sources.forEach(s => { waiting.delete(s); asked.add(s); });
    sending = true;
    ask(sources).then(reply => {
      if (!open) return;
      let news = false;
      for (const { source, origin_domain: site } of reply.items) {
        if (!site) continue;
        sites.set(source, site);
        news = true;
      }
      if (news) listeners.forEach(listener => listener());
    }).catch(() => {
      // The plan is no longer the newest one, or an older file service cannot say. Neither changes
      // while this plan is open, and the plan itself does not need it.
      refused = true;
    }).finally(() => {
      sending = false;
      schedule();
    });
  };

  const seen = (source: string, onScreen: boolean) => {
    if (!onScreen) { waiting.delete(source); return; }
    if (asked.has(source)) return;
    waiting.add(source);
    schedule();
  };

  return {
    start: () => { open = true; schedule(); },
    stop: () => {
      open = false;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      observer?.disconnect();
      observer = null;
    },
    watch: (row, source) => {
      if (typeof IntersectionObserver === 'undefined') return () => {};
      observer ??= new IntersectionObserver(entries => {
        for (const entry of entries) {
          const file = rows.get(entry.target);
          if (file !== undefined) seen(file, entry.isIntersecting);
        }
      });
      rows.set(row, source);
      observer.observe(row);
      return () => {
        rows.delete(row);
        observer?.unobserve(row);
        waiting.delete(source);
      };
    },
    siteOf: source => sites.get(source) ?? null,
    subscribe: listener => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
