/**
 * The FrostSweep mark: one wiper stroke through a frosted pane. Up to 32 px it uses the drawing made
 * for small sizes, which is also the page's icon. The page next to it always says "FrostSweep", so the
 * mark is decoration.
 */
export default function FrostSweepMark({ size = 24 }: { size?: number }) {
  const file = size <= 32 ? 'favicon.svg' : 'icon.svg';
  return <img src={`${import.meta.env.BASE_URL}${file}`} width={size} height={size} alt="" className="flex-none" />;
}
