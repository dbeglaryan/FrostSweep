import { useId } from 'react';
import { Shield } from 'lucide-react';
import { countItems, joinAnd, sentence } from '../../lib/format';
import { categoryLabel, reasonsLine, type PlanCounts } from '../../lib/plan';
import { destinationText, rowCount, type Destination } from '../../lib/summary';
import { ruleIcon } from '../ruleIcons';
import Line from './Line';

interface Props {
  folder: string;
  rows: Destination[];
  counts: PlanCounts;
  updating: boolean;     // a new plan is on its way, so the rows may change
  onEditRules: () => void;
}

/**
 * "Where files will go" (section 5.3 of the design): one row per destination, most files first,
 * each with a line that shows its share of the largest row, then the row of what stays. The line
 * of what is kept together waits for the engine to say so (E4).
 */
export default function WhereFilesGo({ folder, rows, counts, updating, onEditRules }: Props) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} aria-busy={updating || undefined}>
      <div className="sec-head">
        <h2 id={`${id}-title`} className="t-section">Where files will go</h2>
        <button type="button" className="btn-link" onClick={onEditRules}>Edit rules</button>
      </div>
      <ul className="card wfg">
        {rows.map(row => {
          const Icon = ruleIcon(row.categories[0]);
          return (
            <li key={row.folder}>
              <Icon size={16} aria-hidden="true" />
              <span className="name">{joinAnd(row.categories.map(categoryLabel))}</span>
              <span className="dest">to {destinationText(folder, row.folder)}</span>
              <span className="cnt">{rowCount(row)}</span>
              <Line value={row.share} />
            </li>
          );
        })}
        {counts.stay > 0 && (
          <li className="stay">
            <Shield size={16} aria-hidden="true" />
            <span className="name">Stay where they are</span>
            <span className="dest">{sentence(reasonsLine(counts.reasons))}.</span>
            <span className="cnt">{countItems(counts.stay)}</span>
          </li>
        )}
      </ul>
    </section>
  );
}
