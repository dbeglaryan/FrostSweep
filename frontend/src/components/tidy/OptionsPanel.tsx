import { useId } from 'react';
import type { CategoryData, FilterParams } from '../../types';
import { DEFAULT_OPTIONS, type TidyOptions } from '../../lib/filters';
import { formatCount } from '../../lib/format';
import { categoryLabel } from '../../lib/plan';
import { unmatchedFolder } from '../../lib/rules';
import ExtensionListInput from '../ExtensionListInput';
import UnmatchedChoice from '../rules/UnmatchedChoice';

interface Props {
  options: TidyOptions;
  onChange: (next: TidyOptions) => void;
  rules: CategoryData[];
  folder: string;
  counts: Record<string, number> | null;  // the files each rule would move in this folder
  locked: boolean;
}

// The file service takes no year after 9999, and without a limit the field has room for one. No file is
// older than the first day that computers count from.
const DAYS = { min: '1970-01-01', max: '9999-12-31' };

/**
 * The options of Tidy. Each change makes the plan again, 300 ms after the last one, so there is
 * nothing to apply. What to do with files that fit no rule is the same choice as on Rules. A name
 * that is taken is no choice at all.
 */
export default function OptionsPanel({ options, onChange, rules, folder, counts, locked }: Props) {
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
    <fieldset disabled={locked} className="options">
      <div className="fr-line">
        <button
          type="button" role="switch" aria-checked={options.recursive} data-state={options.recursive ? 'checked' : 'unchecked'} aria-labelledby={`${id}-sub`}
          aria-describedby={`${id}-sub-hint`} className="fr-switch" onClick={() => set({ recursive: !options.recursive })}
        />
        <span className="fr-quiet min-w-7" aria-hidden="true">{options.recursive ? 'On' : 'Off'}</span>
        <span>
          <span id={`${id}-sub`} className="block fr-medium">Include subfolders</span>
          <span id={`${id}-sub-hint`} className="fr-small fr-quiet block">Project folders inside stay whole.</span>
        </span>
      </div>

      <fieldset className="min-w-0">
        <legend className="fr-label">File types to sort</legend>
        <div className="option-grid">
          {rules.map(rule => {
            // A rule can have the name of something every object has, such as Constructor
            const n = counts && Object.hasOwn(counts, rule.name) ? counts[rule.name] : undefined;
            return (
              <label key={rule.name} className="fr-option">
                <input type="checkbox" className="fr-check" checked={ticked(rule.name)} onChange={e => tick(rule.name, e.target.checked)} />
                <span className="option-words wrap-anywhere">{categoryLabel(rule.name)}{n !== undefined && <span className="fr-quiet"> ({formatCount(n)})</span>}</span>
              </label>
            );
          })}
        </div>
        <div className="fr-line fr-wrap gap-1 mt-1 -ml-[11px]">
          <button type="button" className="fr-button fr-button-quiet fr-button-small" onClick={() => set({ leftOut: [] })}>Select all</button>
          <button type="button" className="fr-button fr-button-quiet fr-button-small" onClick={() => set({ leftOut: rules.map(r => r.name) })}>Select none</button>
        </div>
      </fieldset>

      <div className="field-grid">
        <div>
          <label className="fr-label" htmlFor={`${id}-after`}>Changed after</label>
          <input id={`${id}-after`} type="date" {...DAYS} className="fr-field" value={filters.after_date ?? ''}
            onChange={e => setFilter({ after_date: e.target.value || null })} />
        </div>
        <div>
          <label className="fr-label" htmlFor={`${id}-before`}>Changed before</label>
          <input id={`${id}-before`} type="date" {...DAYS} className="fr-field" value={filters.before_date ?? ''}
            onChange={e => setFilter({ before_date: e.target.value || null })} />
        </div>
        <div>
          <label className="fr-label" htmlFor={`${id}-min`}>Smallest size, in MB</label>
          <input id={`${id}-min`} type="number" min={0} step="any" inputMode="decimal" placeholder="No limit" className="fr-field"
            value={filters.min_size_mb ?? ''} onChange={e => setFilter({ min_size_mb: size(e.target.value) })} />
        </div>
        <div>
          <label className="fr-label" htmlFor={`${id}-max`}>Largest size, in MB</label>
          <input id={`${id}-max`} type="number" min={0} step="any" inputMode="decimal" placeholder="No limit" className="fr-field"
            value={filters.max_size_mb ?? ''} onChange={e => setFilter({ max_size_mb: size(e.target.value) })} />
        </div>
        <div>
          <label className="fr-label" htmlFor={`${id}-only`}>Only these file types</label>
          <ExtensionListInput id={`${id}-only`} label="Only these file types" placeholder="For example .pdf .docx" className="fr-field"
            value={filters.ext_whitelist ?? []} onChange={list => setFilter({ ext_whitelist: types(list) })} />
        </div>
        <div>
          <label className="fr-label" htmlFor={`${id}-never`}>Never these file types</label>
          <ExtensionListInput id={`${id}-never`} label="Never these file types" placeholder="For example .iso" className="fr-field"
            value={filters.ext_blacklist ?? []} onChange={list => setFilter({ ext_blacklist: types(list) })} />
        </div>
      </div>

      <UnmatchedChoice move={options.moveUnknown} to={unmatchedFolder(rules, folder)} onChange={moveUnknown => set({ moveUnknown })} />

      <p className="fr-small fr-quiet">
        The plan updates as you change these.{' '}
        <button type="button" className="btn-link" onClick={() => onChange(DEFAULT_OPTIONS)}>Reset options</button>
      </p>
    </fieldset>
  );
}
