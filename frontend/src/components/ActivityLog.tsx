import { useEffect, useRef } from 'react';
import { Trash2, Download } from 'lucide-react';
import type { ActivityEntry } from '../types';

// Accent is kept for links and the main button, so plain information uses the text colour.
const LEVEL_CLASSES: Record<string, string> = {
  info: 'text-text',
  success: 'text-ok',
  warning: 'text-warn',
  danger: 'text-danger',
};

interface Props {
  entries: ActivityEntry[];
  onClear: () => void;
  onExport?: () => void;
}

export default function ActivityLog({ entries, onClear, onExport }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  // Move the log box only, never the page, and only when the reader is at its end.
  useEffect(() => {
    const box = boxRef.current;
    if (box && atEnd.current) box.scrollTop = box.scrollHeight;
  }, [entries]);

  return (
    <div className="flex flex-col" style={{ minHeight: 0 }}>
      <div className="flex items-center justify-between mb-1.5">
        <h2 className="text-sm font-semibold">Activity log</h2>
        <div className="flex gap-1">
          {/* It saves the moves of the latest run, which section 5.10 of the design calls its receipt */}
          {onExport && (
            <button onClick={onExport} className="btn btn-icon" aria-label="Save receipt…" title="Save receipt…">
              <Download size={16} />
            </button>
          )}
          <button onClick={onClear} className="btn btn-icon" aria-label="Clear the activity log" title="Clear the activity log">
            <Trash2 size={16} />
          </button>
        </div>
      </div>
      {/* A path has no spaces, so lines wrap anywhere rather than scroll sideways */}
      <div
        ref={boxRef}
        onScroll={e => {
          const box = e.currentTarget;
          atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 20;
        }}
        className="card flex-1 overflow-y-auto p-3 font-mono text-xs leading-relaxed wrap-anywhere"
        style={{ minHeight: '120px', maxHeight: '300px' }}
      >
        {entries.length === 0 && (
          <span className="text-text-2">Nothing has happened yet.</span>
        )}
        {entries.map(e => (
          <div key={e.id}>
            <span className="text-text-2">[{e.time}]</span>{' '}
            <span className={LEVEL_CLASSES[e.level] ?? 'text-text'}>{e.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
