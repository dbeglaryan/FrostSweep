import type { CSSProperties } from 'react';
import type { ShareOfAll } from '../../lib/summary';

/**
 * The whole folder as one strip: a piece for each folder that gets files, as wide as its share, then
 * what stays. The words under it say what a piece is, so it never rests on colour alone.
 */
export default function ShareStrip({ pieces, stay, label }: ShareOfAll) {
  const wide = (n: number) => ({ flex: n } as CSSProperties);
  return (
    <div className="grid gap-2">
      <div className="fr-strip" role="img" aria-label={label}>
        {pieces.map((n, i) => <i key={i} style={wide(n)} />)}
        {stay > 0 && <i data-state="rest" style={wide(stay)} />}
      </div>
      <p className="fr-strip-words">
        <span><i />Each piece is a folder. Wider means more files.</span>
        {stay > 0 && <span><i data-state="rest" />These stay</span>}
      </p>
    </div>
  );
}
