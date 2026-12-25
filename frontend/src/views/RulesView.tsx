import type { ReactNode } from 'react';
import { ArrowUpRight, Cloud, Code, EyeOff, Loader, Lock, Package, Plus } from 'lucide-react';
import type { CategoryData, RuleWarning } from '../types';
import { isChanged, protectedExamples, unmatchedFolder, warningLines, type ProblemMap, type RuleDraft } from '../lib/rules';
import { thisComputer } from '../lib/shell';
import { ADD_RULE_ID } from '../components/rules/ids';
import RuleRow from '../components/rules/RuleRow';
import { ruleIcon } from '../components/ruleIcons';
import SaveBar from '../components/rules/SaveBar';
import UnmatchedChoice from '../components/rules/UnmatchedChoice';

interface Props {
  notice: ReactNode;
  status: ReactNode;
  platform: string;
  mac: boolean;
  locked: boolean;           // a request is running
  ready: boolean;            // the saved rules have loaded
  dirty: boolean;            // there are changes that are not saved yet
  folder: string;            // the folder on Tidy, or ''
  rules: RuleDraft[];
  saved: CategoryData[];
  warnings: RuleWarning[];   // about the saved rules
  editing: string | null;    // the id of the rule being edited
  problems: ProblemMap;
  tries: number;             // goes up each time something is refused
  moveUnknown: boolean;
  onMoveUnknown: (move: boolean) => void;
  onEdit: (id: string) => void;
  onClose: () => void;
  onChange: (id: string, patch: Partial<RuleDraft>) => void;
  onAddTypes: (id: string) => void;
  onChooseFolder: (id: string) => void;
  onAdd: () => void;
  onDelete: (id: string) => void;
  onDiscard: () => void;
  onSave: () => void;
}

/** Rules: which folder each type of file goes to, edited in place, and what never moves. */
export default function RulesView(p: Props) {
  const computer = thisComputer(p.platform);
  const always = [
    { icon: Code, what: 'Project folders and code.', why: 'Kept whole, so what is inside still works.' },
    { icon: Package, what: 'Apps.', why: 'Moving an app can stop it from starting.' },
    { icon: ArrowUpRight, what: 'Shortcuts and links.', why: 'They point somewhere else.' },
    { icon: Loader, what: 'Unfinished downloads.', why: 'They can move once they finish.' },
    { icon: EyeOff, what: 'Hidden and system files.', why: 'Your computer uses them.' },
    { icon: Cloud, what: 'Files only in the cloud.', why: `They are not on ${computer}.` },
    { icon: Lock, what: 'Protected folders.', why: protectedExamples(p.platform) },
  ];
  return (
    <>
      <div className="fr-head">
        <div>
          <h1 tabIndex={-1} className="max-w-fit">Rules</h1>
          <p>Rules say which folder each type of file goes to. Changes apply the next time you tidy.</p>
        </div>
      </div>
      {p.notice}
      {p.status}
      {/* The fieldset only locks every control at once, as while the rules are saved */}
      <fieldset disabled={p.locked || !p.ready} className="fr-stack">
        <div className="fr-panel">
          {p.ready && (
            <ul className="fr-list fr-panel-body items rules" aria-label="Rules">
              {p.rules.map(rule => (
                <RuleRow
                  key={rule.id} icon={ruleIcon(rule.saved ?? undefined)} rule={rule} editing={rule.id === p.editing} changed={isChanged(rule, p.saved)}
                  problems={p.problems.get(rule.id) ?? {}} tries={p.tries} warnings={warningLines(rule, p.warnings, p.rules)}
                  folder={p.folder} computer={computer}
                  onEdit={() => p.onEdit(rule.id)} onClose={p.onClose} onChange={patch => p.onChange(rule.id, patch)}
                  onAddTypes={() => p.onAddTypes(rule.id)} onChooseFolder={() => p.onChooseFolder(rule.id)}
                  onDelete={() => p.onDelete(rule.id)}
                />
              ))}
            </ul>
          )}
          <div className="fr-panel-foot add-rule">
            <button id={ADD_RULE_ID} type="button" className="fr-button" onClick={p.onAdd}><Plus className="fr-icon fr-icon-small" aria-hidden="true" /> Add a rule</button>
          </div>
        </div>
        <div className="fr-panel parts">
          {/* In a box of its own: a fieldset puts its title over its own padding */}
          <div><UnmatchedChoice move={p.moveUnknown} to={unmatchedFolder(p.saved, p.folder)} onChange={p.onMoveUnknown} /></div>
          <div>
            <h2>If a file with the same name is already there</h2>
            <p className="fr-quiet fr-prose mt-1">
              An exact copy stays where it is. A different file moves and gets a number, for example report_1.pdf.
            </p>
          </div>
        </div>
        <section className="fr-panel" aria-labelledby="always-left-alone">
          <div className="fr-panel-head py-3">
            <div className="fr-grow">
              <h2 id="always-left-alone">Always left alone</h2>
              <p className="fr-quiet">
                These keep your projects, apps and downloads working, so FrostSweep never moves them.
              </p>
            </div>
          </div>
          <ul className="fr-list fr-panel-body always">
            {always.map(({ icon: Icon, what, why }) => (
              <li key={what} className="fr-row"><Icon className="fr-icon" aria-hidden="true" /><b>{what}</b> <span className="fr-quiet">{why}</span></li>
            ))}
          </ul>
        </section>
        {p.dirty && <SaveBar mac={p.mac} onDiscard={p.onDiscard} onSave={p.onSave} />}
      </fieldset>
    </>
  );
}
