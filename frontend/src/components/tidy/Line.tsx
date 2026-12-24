import type { CSSProperties } from 'react';

interface Props {
  value: number;   // how much is filled, from 0 to 1
  label?: string;  // the words of the one overall progress bar, such as "12 of 212 files moved"
}

/**
 * The 2 px line of section 3.9: accent on the line colour. It is decoration, beside words that say
 * the same, unless it is the one progress bar of a view, which is read by its label.
 */
export default function Line({ value, label }: Props) {
  const part = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const fill = <span style={{ '--w': `${Math.round(part * 1000) / 10}%` } as CSSProperties} />;
  if (label === undefined) return <span aria-hidden="true" className="line">{fill}</span>;
  return (
    <span role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}
      aria-valuetext={label} className="line">
      {fill}
    </span>
  );
}
