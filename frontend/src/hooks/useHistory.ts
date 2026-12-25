import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api/client';
import { describeError, type Problem } from '../lib/errors';
import { FOUND_PAGE, SEARCH_DELAY_MS } from '../lib/history';
import type { HistoryFile, HistoryRun } from '../types';

/** The most rows the file service sends in one answer. */
const MOST = 200;
const RETRY_MS = 1000;

export interface Found {
  query: string;
  files: HistoryFile[];
  total: number;
  more: boolean;  // there are more than total, which is where the count stopped
}

interface Inputs {
  shown: boolean;  // History is on screen and the file service answers
  query: string;   // what is in the field
}

/** The runs, all of them, so that the list says how many there are. */
async function allRuns(): Promise<{ runs: HistoryRun[]; unreadable: number }> {
  const first = await api.getHistory(0, MOST);
  const runs = [...first.runs];
  while (runs.length < first.total) {
    const next = await api.getHistory(runs.length, MOST);
    if (next.runs.length === 0) break;  // cleared meanwhile
    runs.push(...next.runs);
  }
  return { runs, unreadable: first.unreadable };
}

/** The first `count` files that match. */
async function find(query: string, count: number): Promise<Found> {
  const files: HistoryFile[] = [];
  for (;;) {
    const next = await api.findMoved(query, files.length, Math.min(MOST, count - files.length));
    files.push(...next.files);
    // Fewer than were asked for are the last ones
    const last = files.length >= count || (!next.more && files.length >= next.total) || next.files.length === 0;
    if (last) return { query, files, total: next.total, more: next.more };
  }
}

/**
 * What History shows: every run, and the moved files whose name holds what was typed. It is read
 * from the file service each time the view opens and after files went back, and never kept, so it is
 * never out of date.
 */
export function useHistory({ shown, query }: Inputs) {
  const [runs, setRuns] = useState<{ runs: HistoryRun[]; unreadable: number } | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  // Why the last read of each did not work. An answer to one says nothing about the other.
  const [runsProblem, setRunsProblem] = useState<Problem | null>(null);
  const [findProblem, setFindProblem] = useState<Problem | null>(null);
  const [round, setRound] = useState(0);  // goes up to read all of it again
  const wanted = query.trim();
  const foundNow = useRef<Found | null>(null);
  useEffect(() => { foundNow.current = found; });

  // Another window can move files, which takes a moment, so a busy file service is asked again.
  const failed = useCallback((e: unknown, tell: (why: Problem) => void, again: () => void): number | undefined => {
    const why = describeError(e, { doing: 'history' });
    if (why.kind === 'busy') return window.setTimeout(again, RETRY_MS);
    if (why.kind !== 'service') {  // that has its own notice
      console.warn(`FrostSweep: ${why.title}`, why.detail);
      tell(why);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (!shown) return;
    let stopped = false;
    let timer: number | undefined;
    const read = () => {
      allRuns().then(next => {
        if (stopped) return;
        setRuns(next);
        setRunsProblem(null);
      }, e => { if (!stopped) timer = failed(e, setRunsProblem, read); });
    };
    read();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [shown, round, failed]);

  // What was found for other words stays on screen until the new answer comes, so nothing jumps.
  useEffect(() => {
    if (!shown || wanted === '') return;
    let stopped = false;
    const same = foundNow.current?.query === wanted ? foundNow.current.files.length : 0;
    const search = () => {
      find(wanted, Math.max(FOUND_PAGE, same)).then(next => {
        if (stopped) return;
        setFound(next);
        setFindProblem(null);
      }, e => { if (!stopped) timer = failed(e, setFindProblem, search); });
    };
    let timer: number | undefined = window.setTimeout(search, same ? 0 : SEARCH_DELAY_MS);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [shown, wanted, round, failed]);

  return {
    runs: runs?.runs ?? null,
    unreadable: runs?.unreadable ?? 0,
    found: wanted === '' ? null : found,
    problem: runsProblem ?? (wanted === '' ? null : findProblem),
    /** Read everything again: files went back, or the last try went wrong. */
    refresh: useCallback(() => setRound(n => n + 1), []),
    /** The next files that match, after the ones on screen. */
    showMore: async (): Promise<void> => {
      if (!found) return;
      try {
        const next = await api.findMoved(found.query, found.files.length, FOUND_PAGE);
        setFound(prev => (prev === found ? { ...next, query: found.query, files: [...found.files, ...next.files] } : prev));
        setFindProblem(null);
      } catch (e) {
        failed(e, setFindProblem, () => {});
      }
    },
  };
}

export type History = ReturnType<typeof useHistory>;
