import { useEffect, useRef, useState } from 'react';

// Screen readers hear how far a job is this often. The numbers on screen change much faster.
const SAY_MS = 10_000;

/**
 * The words of a dialog's own status region: a dialog reads out what happens in it, as the page
 * behind it is not read. `words` are read when `phase` or `problem` changes, and again now and then
 * while `running`. With `quiet` they are not read, as when a dialog has just opened.
 */
export function useSpoken(words: string, { phase, problem, running, quiet }: { phase: string; problem: unknown; running: boolean; quiet: boolean }) {
  // A new key makes a new element, so the same words are read out again.
  const [spoken, setSpoken] = useState({ n: 0, words: '' });
  const say = (next: string) => setSpoken(prev => ({ n: prev.n + 1, words: next }));
  const latest = useRef(words);
  useEffect(() => { latest.current = words; });
  useEffect(() => {
    if (quiet) return;
    // A moment later, so that the control that takes the focus does not cut it off
    const first = window.setTimeout(() => say(latest.current), 100);
    const every = running ? window.setInterval(() => say(latest.current), SAY_MS) : undefined;
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [phase, problem, running, quiet]);
  return { spoken, say };
}
