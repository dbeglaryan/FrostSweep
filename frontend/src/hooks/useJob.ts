import { useEffect, useState } from 'react';
import { getJob, type JobStatus } from '../api/client';

/** How often the page asks how far the job is: often enough to follow, and at most four times a second. */
const POLL_MS = 300;

/**
 * How far the job of this kind is, while the page waits for one. null before the first answer, when
 * nothing is waited for, and while the file service does something else.
 */
export function useJob(kind: JobStatus['kind']): JobStatus | null {
  const [job, setJob] = useState<JobStatus | null>(null);
  useEffect(() => {
    if (kind === null) return;
    let stopped = false;
    let timer: number;
    const ask = async () => {
      try {
        const next = await getJob();
        if (!stopped && next.kind === kind) setJob(next);
      } catch {
        // No answer. The client told the page, also when the file service only hangs. The last count stays.
      }
      if (!stopped) timer = window.setTimeout(ask, POLL_MS);
    };
    timer = window.setTimeout(ask, POLL_MS / 2);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      setJob(null);  // the next job of the same kind starts from nothing
    };
  }, [kind]);
  return kind !== null && job?.kind === kind ? job : null;
}
