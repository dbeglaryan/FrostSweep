import { memo, type CSSProperties } from 'react';
import type { JobStatus } from '../api/client';
import { doneCount, doneLine, doneShare, squareLine, squaresOf } from '../lib/run';

interface Props {
  name: string;           // what the progress is of, such as "Progress of the move"
  job: JobStatus | null;
  files: number | null;   // how many files there are, until the job says so
  tall?: boolean;         // in a small dialog: more rows, or many squares get too small to see
}

/**
 * How far a run is, as squares that fill one after the other, with a line that says how many files a
 * square is. The file service reports only the file it has come to, so nothing else is drawn. The
 * words on a screen reader are those of the count.
 */
export default function Squares({ name, job, files, tall = false }: Props) {
  const total = job?.total ?? files;
  // Nobody knows yet how many files there are, so there is nothing to draw a share of
  if (!total) return <span className="fr-busy" aria-hidden="true" />;
  const { step, count, full, now } = squaresOf(doneCount(job), total, (job?.current ?? 0) > 0);
  // Few files make one short row, not a small block
  const rows = (each: number, most: number) => Math.min(most, Math.ceil(count / each));
  const style = { '--rows': tall ? rows(20, 8) : rows(40, 4), '--rows-narrow': rows(16, 10) } as CSSProperties;
  return (
    <div className="run-squares">
      <div
        role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(doneShare(job) * 100)}
        aria-valuetext={doneLine(job, total)} className="fr-squares" style={style}
      >
        <Cells count={count} full={full} now={now} />
      </div>
      <p className="fr-note fr-quiet">{squareLine(step)}</p>
    </div>
  );
}

// Of 100,000 files, most answers of the file service fill no new square, and then none is drawn again.
const Cells = memo(function Cells({ count, full, now }: { count: number; full: number; now: number }) {
  return Array.from({ length: count }, (_, i) => <i key={i} data-state={i < full ? 'done' : i === now ? 'now' : undefined} />);
});
