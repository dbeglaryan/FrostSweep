import type { ReactNode } from 'react';
import type { CategoryData } from '../types';
import CategoryManager from '../components/CategoryManager';

interface Props {
  notice: ReactNode;
  status: ReactNode;
  locked: boolean;  // a request is running
  ready: boolean;   // the saved rules have loaded
  dirty: boolean;   // there are changes that are not saved yet
  rules: CategoryData[];
  onRulesChange: (rules: CategoryData[]) => void;
  onSave: () => void;
  onDiscard: () => void;
}

/** Rules (section 5.15). Until the rule rows of step 9, it holds the rule editor the app had before. */
export default function RulesView(props: Props) {
  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1} className="t-title">Rules</h1>
        <p className="text-text-2">Rules say which folder each type of file goes to. Changes apply the next time you tidy.</p>
      </div>
      {props.notice}
      {props.status}
      <fieldset disabled={props.locked} className="min-w-0">
        <CategoryManager
          categories={props.rules} onUpdate={props.onRulesChange} onSave={props.onSave} onDiscard={props.onDiscard}
          ready={props.ready} dirty={props.dirty}
        />
      </fieldset>
    </>
  );
}
