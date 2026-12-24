import { useId } from 'react';
import type { CategoryData, FilterParams } from '../../types';
import { DEFAULT_OPTIONS, type TidyOptions } from '../../lib/filters';
import { formatCount } from '../../lib/format';
import { categoryLabel } from '../../lib/plan';
import ExtensionListInput from '../ExtensionListInput';

interface Props {
  options: TidyOptions;
  onChange: (next: TidyOptions) => void;
  rules: CategoryData[];
  counts: Record<string, number> | null;  // the files each rule would move in this folder
  locked: boolean;
}

/**
 * The options of section 5.4 of the design. Each change makes the plan again, 300 ms after the
 * last one, so there is nothing to apply. What to do with files that fit no rule (E9) is here as
 * well until the Rules view has it (step 9). A name that is taken is no choice at all (5.15).
 */
export default function OptionsPanel({ options, onChange, rules, counts, locked }: Props) {
  const id = useId();
  const filters = options.filters;
  const set = (patch: Partial<TidyOptions>) => onChange({ ...options, ...patch });
  const setFilter = (patch: FilterParams) => set({ filters: { ...filters, ...patch } });
  // An empty box is no limit, which is null. A number that cannot be read is no limit either.
  const size = (text: string) => {
    const n = text.trim() === '' ? NaN : Number(text);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  // An empty list of types is no filter, which is null. An empty list would match nothing.
  const types = (list: string[]) => (list.length > 0 ? list : null);
  const ticked = (name: string) => !options.leftOut.includes(name);
  const tick = (name: string, on: boolean) =>
    set({ leftOut: on ? options.leftOut.filter(n => n !== name) : [...options.leftOut, name] });

  return (
    // The fieldset only locks every field at once, as while a folder is looked through.
    <fieldset disabled={locked} className="opts-fields">
      <div className="switch-row">
        <button
          type="button" role="switch" aria-checked={options.recursive} aria-labelledby={`${id}-sub`}
          aria-describedby={`${id}-sub-hint`} className="switch" onClick={() => set({ recursive: !options.recursive })}
        />
        <span className="switch-state" aria-hidden="true">{options.recursive ? 'On' : 'Off'}</span>
        <span>
          <span id={`${id}-sub`} className="block font-semibold">Include subfolders</span>
          <span id={`${id}-sub-hint`} className="meta block">Project folders inside stay whole.</span>
        </span>
      </div>

      <fieldset className="min-w-0">
        <legend className="field-label">File types to sort</legend>
        <div className="typegrid">
          {rules.map(rule => {
            const n = counts?.[rule.name];
            return (
              <label key={rule.name} className="check">
                <input type="checkbox" checked={ticked(rule.name)} onChange={e => tick(rule.name, e.target.checked)} />
                <span>{categoryLabel(rule.name)}{n !== undefined && <span className="text-text-2 tabular-nums"> ({formatCount(n)})</span>}</span>
              </label>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-x-3 mt-1">
          <button type="button" className="btn-link" onClick={() => set({ leftOut: [] })}>Select all</button>
          <button type="button" className="btn-link" onClick={() => set({ leftOut: rules.map(r => r.name) })}>Select none</button>
        </div>
      </fieldset>

      <div className="grid2">
        <div className="field">
          <label htmlFor={`${id}-after`}>Changed after</label>
          <input id={`${id}-after`} type="date" className="input" value={filters.after_date ?? ''}
            onChange={e => setFilter({ after_date: e.target.value || null })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-before`}>Changed before</label>
          <input id={`${id}-before`} type="date" className="input" value={filters.before_date ?? ''}
            onChange={e => setFilter({ before_date: e.target.value || null })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-min`}>Smallest size, in MB</label>
          <input id={`${id}-min`} type="number" min={0} step="any" inputMode="decimal" placeholder="No limit" className="input"
            value={filters.min_size_mb ?? ''} onChange={e => setFilter({ min_size_mb: size(e.target.value) })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-max`}>Largest size, in MB</label>
          <input id={`${id}-max`} type="number" min={0} step="any" inputMode="decimal" placeholder="No limit" className="input"
            value={filters.max_size_mb ?? ''} onChange={e => setFilter({ max_size_mb: size(e.target.value) })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-only`}>Only these file types</label>
          <ExtensionListInput id={`${id}-only`} label="Only these file types" placeholder="For example .pdf .docx" className="input"
            value={filters.ext_whitelist ?? []} onChange={list => setFilter({ ext_whitelist: types(list) })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-never`}>Never these file types</label>
          <ExtensionListInput id={`${id}-never`} label="Never these file types" placeholder="For example .iso" className="input"
            value={filters.ext_blacklist ?? []} onChange={list => setFilter({ ext_blacklist: types(list) })} />
        </div>
      </div>

      <fieldset className="min-w-0">
        <legend className="field-label">Files that fit no rule</legend>
        <label className="check">
          <input type="radio" name={`${id}-unmatched`} checked={!options.moveUnknown} onChange={() => set({ moveUnknown: false })} />
          <span>
            Leave them where they are
            <span className="meta block">Recommended. You can add a rule for them later.</span>
          </span>
        </label>
        <label className="check">
          <input type="radio" name={`${id}-unmatched`} checked={options.moveUnknown} onChange={() => set({ moveUnknown: true })} />
          <span>Move them to a folder called Other</span>
        </label>
      </fieldset>

      <p className="meta">
        The plan updates as you change these.{' '}
        <button type="button" className="btn-link" onClick={() => onChange(DEFAULT_OPTIONS)}>Reset options</button>
      </p>
    </fieldset>
  );
}
