import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { useId, useState } from 'react';
import type { FilterParams } from '../types';
import { formatCount } from '../lib/format';
import ExtensionListInput from './ExtensionListInput';

interface Props {
  filters: FilterParams;
  onChange: (f: FilterParams) => void;
}

export default function FilterPanel({ filters, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();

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
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="btn text-xs">
        <SlidersHorizontal size={16} /> Filters{active > 0 && ` (${formatCount(active)} on)`}
        <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="card mt-2 p-3 grid grid-cols-2 md:grid-cols-4 gap-3">
          <div>
            <label htmlFor={`${id}-min`} className="field-label">Smallest size, in MB</label>
            <input id={`${id}-min`} type="number" value={filters.min_size_mb ?? ''} onChange={e => set('min_size_mb', e.target.value)}
              placeholder="No limit" className="input" />
          </div>
          <div>
            <label htmlFor={`${id}-max`} className="field-label">Largest size, in MB</label>
            <input id={`${id}-max`} type="number" value={filters.max_size_mb ?? ''} onChange={e => set('max_size_mb', e.target.value)}
              placeholder="No limit" className="input" />
          </div>
          <div>
            <label htmlFor={`${id}-after`} className="field-label">Changed after</label>
            <input id={`${id}-after`} type="date" value={filters.after_date ?? ''} onChange={e => set('after_date', e.target.value)}
              className="input" />
          </div>
          <div>
            <label htmlFor={`${id}-before`} className="field-label">Changed before</label>
            <input id={`${id}-before`} type="date" value={filters.before_date ?? ''} onChange={e => set('before_date', e.target.value)}
              className="input" />
          </div>
          <div className="col-span-2">
            <label htmlFor={`${id}-only`} className="field-label">Only these file types</label>
            <ExtensionListInput id={`${id}-only`} label="Only these file types" value={filters.ext_whitelist ?? []} onChange={list => setList('ext_whitelist', list)}
              placeholder="For example .pdf .docx" className="input" />
          </div>
          <div className="col-span-2">
            <label htmlFor={`${id}-never`} className="field-label">Never these file types</label>
            <ExtensionListInput id={`${id}-never`} label="Never these file types" value={filters.ext_blacklist ?? []} onChange={list => setList('ext_blacklist', list)}
              placeholder="For example .iso" className="input" />
          </div>
        </div>
      )}
    </div>
  );
}
