/**
 * The FrostSweep mark: one wiper stroke through a frosted pane. The Frost styles draw it, from the
 * drawing made for 24 px or, when it is large, the one made for 48 px. The page next to it always says
 * "FrostSweep", so the mark is decoration.
 */
export default function FrostSweepMark({ large = false }: { large?: boolean }) {
  return <span className={large ? 'fr-mark fr-mark-large' : 'fr-mark'} aria-hidden="true" />;
}
