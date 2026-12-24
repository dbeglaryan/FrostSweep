import type { CSSProperties } from 'react';

interface Fill {
  value: number;  // how much is filled, from 0 to 1
}

// The one overall progress bar of a view: what it is of, such as "Progress of the move", and its
// words, such as "12 of 212 files done".
interface Bar extends Fill {
  name: string;
  label: string;
}

/**
 * The 2 px line: accent on the line colour. It is decoration, beside words that say the same, unless
 * it is the one progress bar of a view, which is read by its name and its words.
 */
export default function Line(props: Fill | Bar) {
  const { value } = props;
  const part = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const fill = <span style={{ '--w': `${Math.round(part * 1000) / 10}%` } as CSSProperties} />;
  if (!('name' in props)) return <span aria-hidden="true" className="line">{fill}</span>;
  return (
    <span role="progressbar" aria-label={props.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}
      aria-valuetext={props.label} className="line">
      {fill}
    </span>
  );
}
