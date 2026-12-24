interface Props {
  value: number; // 0-1
  label?: string;
}

export default function ProgressBar({ value, label }: Props) {
  const pct = Math.round(value * 100);
  return (
    <div className="flex items-center gap-3">
      <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progress" className="line flex-1">
        <div className="line-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs tabular-nums w-[40px] text-right text-text-2">
        {label || `${pct}%`}
      </span>
    </div>
  );
}
