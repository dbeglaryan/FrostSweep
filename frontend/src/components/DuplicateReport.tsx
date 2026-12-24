import type { DuplicateReport as DupReport } from '../types';
import { Copy, FileText } from 'lucide-react';
import { countFiles, plural } from '../lib/format';

interface Props {
  report: DupReport | null;
}

export default function DuplicateReport({ report }: Props) {
  if (!report) return null;

  const { summary, name_duplicates, content_duplicates } = report;

  return (
    <div>
      <h2 className="text-sm font-semibold mb-2">What FrostSweep found</h2>
      <div className="grid grid-cols-2 gap-2 mb-3">
        <div className="card px-3 py-2.5 flex items-center gap-2.5">
          <FileText size={16} className="text-text-2" />
          <div>
            <div className="text-xs text-text-2">Same name</div>
            <div className="text-sm font-semibold">
              {countFiles(summary.name_dupe_files)} in {plural(summary.name_dupe_groups, 'set', 'sets')}
            </div>
          </div>
        </div>
        <div className="card px-3 py-2.5 flex items-center gap-2.5">
          <Copy size={16} className="text-text-2" />
          <div>
            <div className="text-xs text-text-2">Exact copies</div>
            <div className="text-sm font-semibold">
              {countFiles(summary.content_dupe_files)} in {plural(summary.content_dupe_groups, 'set', 'sets')}
            </div>
          </div>
        </div>
      </div>

      {Object.keys(name_duplicates).length > 0 && (
        <div className="mb-3">
          <h3 className="text-xs font-semibold mb-1">Files with the same name</h3>
          <div className="space-y-1 max-h-[200px] overflow-y-auto">
            {Object.entries(name_duplicates).slice(0, 20).map(([name, paths]) => (
              <div key={name} className="card px-2 py-1.5 text-xs">
                <span className="font-semibold">{name}</span>
                <span className="text-text-2"> ({countFiles(paths.length)})</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {Object.keys(content_duplicates).length > 0 && (
        <div>
          <h3 className="text-xs font-semibold mb-1">Exact copies</h3>
          <div className="space-y-1 max-h-[200px] overflow-y-auto">
            {Object.entries(content_duplicates).slice(0, 20).map(([key, paths]) => (
              <div key={key} className="card px-2 py-1.5 text-xs">
                <span className="font-semibold">
                  {paths.map(p => p.split(/[\\/]/).pop()).join(', ')}
                </span>
                <span className="text-text-2"> (the same content)</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
