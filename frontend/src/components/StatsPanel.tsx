import type { ScanStats } from '../types';
import { FileText, HardDrive, BarChart3, FileUp } from 'lucide-react';
import { countFiles, formatCount, formatSize } from '../lib/format';
import { categoryLabel } from '../lib/plan';

interface Props {
  stats: ScanStats | null;
}

export default function StatsPanel({ stats }: Props) {
  if (!stats) return null;

  const breakdown = Object.entries(stats.breakdown)
    .sort((a, b) => b[1].count - a[1].count);

  return (
    <div>
      <h2 className="text-sm font-semibold mb-2">What is in this folder</h2>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
        <StatCard icon={<FileText size={16} />} label="Files" value={formatCount(stats.total_files)} />
        <StatCard icon={<HardDrive size={16} />} label="Size" value={formatSize(stats.total_size_bytes)} />
        <StatCard icon={<BarChart3 size={16} />} label="Rules with files" value={formatCount(breakdown.length)} />
        <StatCard icon={<FileUp size={16} />} label="Largest file" value={stats.top_5_largest[0]?.name || 'None'} />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-1.5">
        {breakdown.map(([cat, data]) => (
          <div key={cat} className="card px-3 py-2">
            <div className="text-xs font-semibold">{categoryLabel(cat)}</div>
            <div className="text-xs text-text-2">
              {countFiles(data.count)} &middot; {formatSize(data.size)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="card px-3 py-2.5 flex items-center gap-2.5">
      <div className="text-text-2">{icon}</div>
      {/* min-w-0 lets the text get narrower than its value, so a long name is cut short instead of
          widening a narrow window */}
      <div className="min-w-0">
        <div className="text-xs text-text-2">{label}</div>
        <div className="text-sm font-semibold truncate max-w-[120px]">{value}</div>
      </div>
    </div>
  );
}
