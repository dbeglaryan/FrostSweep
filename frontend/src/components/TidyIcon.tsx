/** The Tidy icon: three left-aligned bars, longest first, like the mark. No Lucide icon has this shape. */
export default function TidyIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="lucide">
      <path d="M4 6h16M4 12h11M4 18h6" />
    </svg>
  );
}
