import { SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import type { FilterParams } from '../types';
import ExtensionListInput from './ExtensionListInput';

interface Props {
  filters: FilterParams;
  onChange: (f: FilterParams) => void;
}

export default function FilterPanel({ filters, onChange }: Props) {
  const [open, setOpen] = useState(false);

  const set = (key: keyof FilterParams, value: string) => {
    if (key === 'min_size_mb' || key === 'max_size_mb') {
      onChange({ ...filters, [key]: value ? parseFloat(value) : null });
    } else {
      onChange({ ...filters, [key]: value || null });
    }
  };

  // An empty box means "no filter", which is null. An empty list would match nothing.
  const setList = (key: 'ext_whitelist' | 'ext_blacklist', list: string[]) =>
    onChange({ ...filters, [key]: list.length > 0 ? list : null });

  const active = Object.values(filters).filter(v => v != null).length;

  return (
    <div>
      <button onClick={() => setOpen(!open)} className="btn-secondary flex items-center gap-1.5 text-xs">
        <SlidersHorizontal size={14} /> Filters{active > 0 && ` (${active} on)`} {open ? '▴' : '▾'}
      </button>
      {open && (
        <div className="mt-2 rounded-lg p-3 grid grid-cols-2 md:grid-cols-4 gap-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <div>
            <label className="block text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Min Size (MB)</label>
            <input type="number" value={filters.min_size_mb ?? ''} onChange={e => set('min_size_mb', e.target.value)}
              placeholder="0" className="input-sm w-full" style={{ background: 'var(--bg-input)', color: 'var(--text)', border: '1px solid var(--border)' }} />
          </div>
          <div>
            <label className="block text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Max Size (MB)</label>
            <input type="number" value={filters.max_size_mb ?? ''} onChange={e => set('max_size_mb', e.target.value)}
              placeholder="unlimited" className="input-sm w-full" style={{ background: 'var(--bg-input)', color: 'var(--text)', border: '1px solid var(--border)' }} />
          </div>
          <div>
            <label className="block text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Modified After</label>
            <input type="date" value={filters.after_date ?? ''} onChange={e => set('after_date', e.target.value)}
              className="input-sm w-full" style={{ background: 'var(--bg-input)', color: 'var(--text)', border: '1px solid var(--border)' }} />
          </div>
          <div>
            <label className="block text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Modified Before</label>
            <input type="date" value={filters.before_date ?? ''} onChange={e => set('before_date', e.target.value)}
              className="input-sm w-full" style={{ background: 'var(--bg-input)', color: 'var(--text)', border: '1px solid var(--border)' }} />
          </div>
          <div className="col-span-2">
            <label className="block text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Only these extensions</label>
            <ExtensionListInput label="Only these extensions" value={filters.ext_whitelist ?? []} onChange={list => setList('ext_whitelist', list)}
              placeholder=".pdf, .jpg (blank = all)" className="input-sm w-full" style={{ background: 'var(--bg-input)', color: 'var(--text)', border: '1px solid var(--border)' }} />
          </div>
          <div className="col-span-2">
            <label className="block text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Never these extensions</label>
            <ExtensionListInput label="Never these extensions" value={filters.ext_blacklist ?? []} onChange={list => setList('ext_blacklist', list)}
              placeholder=".tmp, .log" className="input-sm w-full" style={{ background: 'var(--bg-input)', color: 'var(--text)', border: '1px solid var(--border)' }} />
          </div>
        </div>
      )}
    </div>
  );
}
