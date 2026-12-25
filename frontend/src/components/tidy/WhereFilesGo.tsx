import { Fragment, useId } from 'react';
import { Link, Shield } from 'lucide-react';
import { countFiles, countItems, formatSize, joinAnd, sentence } from '../../lib/format';
import { categoryLabel, reasonsLine, type PlanCounts } from '../../lib/plan';
import { destinationText, type Destination } from '../../lib/summary';
import Detail from '../plan/Detail';
import PathText from '../PathText';
import { ruleIcon } from '../ruleIcons';

interface Props {
  folder: string;
  rows: Destination[];
  counts: PlanCounts;
  together: string;      // "Kept together: 12 Live Photos.", or ''
  updating: boolean;     // a new plan is on its way, so the rows may change
  onEditRules: () => void;
}

/**
 * "Where files will go": one row per destination, most files first, then the row of what stays. Under
 * them is what is kept together. The strip over it shows how big each share is.
 */
export default function WhereFilesGo({ folder, rows, counts, together, updating, onEditRules }: Props) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} aria-busy={updating || undefined} className="fr-panel">
      <div className="fr-panel-head">
        <h2 id={`${id}-title`}>Where files will go</h2>
        <button type="button" className="fr-button fr-button-quiet fr-button-small edit-rules" onClick={onEditRules}>Edit rules</button>
      </div>
      <ul className="fr-list fr-panel-body goes">
        {rows.map(row => {
          const Icon = ruleIcon(row.categories[0]);
          return (
            <li key={row.folder} className="fr-row">
              <Icon className="fr-icon" aria-hidden="true" />
              <span className="goes-name fr-medium">{joinAnd(row.categories.map(categoryLabel))}</span>
              <span className="goes-to fr-note fr-quiet fr-below">
                <span><PathText before="to " path={destinationText(folder, row.folder)} /></span>
                {/* The space keeps the words apart when they are read out */}
                {row.details?.map(d => <Fragment key={d.text}>{' '}<Detail detail={d} /></Fragment>)}
              </span>
              <span className="fr-num fr-quiet">{countFiles(row.files)}</span>
              <span className="fr-num goes-size">{formatSize(row.size)}</span>
            </li>
          );
        })}
        {counts.stay > 0 && (
          <li className="fr-row">
            <Shield className="fr-icon" aria-hidden="true" />
            <span className="goes-name fr-medium">Stay where they are</span>
            <span className="goes-to fr-note fr-quiet fr-below">{sentence(reasonsLine(counts.reasons, undefined, counts.service))}.</span>
            <span className="fr-num fr-quiet">{countItems(counts.stay)}</span>
            {/* The size of what stays is not known here, so its place is empty */}
            <span className="goes-size" />
          </li>
        )}
      </ul>
      {together && (
        <p className="fr-panel-foot fr-note fr-quiet">
          <span className="fr-line"><Link className="fr-icon fr-icon-small" aria-hidden="true" />{together}</span>
        </p>
      )}
    </section>
  );
}
