/**
 * The placeholder mark of section 3.8 of the design: three white bars, longest first, on a green
 * tile. Up to 16 px it uses its own master, drawn on whole pixels so it stays sharp. Its green is
 * for the mark only. The page next to it always says "FrostSweep", so the mark is decoration.
 */
export default function FrostSweepMark({ size = 24 }: { size?: number }) {
  const small = size <= 16;
  const grid = small ? 16 : 64;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${grid} ${grid}`} aria-hidden="true" focusable="false" className="flex-none">
      <rect width={grid} height={grid} rx={small ? 3 : 10} fill="#2C6353" />
      <path d={small ? 'M3 4h10M3 8h7M3 12h4' : 'M12 17h40M12 32h27M12 47h14'} stroke="#FFFFFF" strokeWidth={small ? 2 : 8} fill="none" />
    </svg>
  );
}
