import { FolderOpen, Pencil, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react';
import { draftName, goesTo, typesLine, type RuleDraft, type RuleProblems } from '../../lib/rules';
import { OTHER_RULE } from '../../lib/filters';
import FileTypesField from './FileTypesField';
import { ruleEditId, ruleFieldId } from './ids';

interface Props {
  icon: LucideIcon;
  rule: RuleDraft;
  editing: boolean;
  changed: boolean;      // it has changes that are not saved yet
  problems: RuleProblems;
  tries: number;         // goes up each time something is refused
  warnings: string[];    // what the file service points out about it
  folder: string;        // the folder on Tidy, or ''
  computer: string;      // "this PC"
  onEdit: () => void;
  onClose: () => void;   // back to one row, and the changes stay
  onChange: (patch: Partial<RuleDraft>) => void;
  onAddTypes: () => void;
  onChooseFolder: () => void;
  onDelete: () => void;
}

/** One rule: where its files go and its file types, or its fields while it is edited in place. */
export default function RuleRow(p: Props) {
  const { icon: Icon, rule, problems } = p;
  const name = draftName(rule);
  const other = rule.saved === OTHER_RULE;
  const nameId = ruleFieldId(rule.id, 'name');
  const folderId = ruleFieldId(rule.id, 'folder');
  const types = rule.extensions.length > 0 ? typesLine(rule.extensions)
    : other ? 'Files that fit no rule go here if you choose to move them.' : 'No file types yet, so no file fits this rule.';
  const described = (id: string, problem: string | undefined) =>
    [problem ? `${id}-problem` : '', `${id}-hint`].filter(Boolean).join(' ');
  return (
    <li className={p.editing ? 'editing' : undefined}>
      <Icon size={16} className="list-icon" aria-hidden="true" />
      <div className="min-w-0">
        <h2 className="rule-name">{name}</h2>
        {p.editing ? <p className="meta">Editing</p> : (
          <>
            <p className="text-text-2 wrap-anywhere">{goesTo(rule, p.folder)}</p>
            <p className="meta">{types}</p>
            {p.changed && <p className="meta">Not saved yet</p>}
          </>
        )}
        {p.warnings.map(w => (
          <p key={w} className="rule-warning">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{w}</span>
          </p>
        ))}
      </div>
      <div className="acts">
        {p.editing ? (
          <>
            <button type="button" className="btn" aria-label={`Close the ${name} rule`} onClick={p.onClose}>Close</button>
            {/* Other Files stays: files that fit no other rule need a place when they are to move */}
            {!other && (
              <button type="button" className="btn btn-del" onClick={p.onDelete}>
                <Trash2 size={16} aria-hidden="true" /> Delete rule
              </button>
            )}
          </>
        ) : (
          <button id={ruleEditId(rule.id)} type="button" className="btn" aria-label={`Edit the ${name} rule`} onClick={p.onEdit}>
            <Pencil size={16} aria-hidden="true" /> Edit
          </button>
        )}
      </div>
      {p.editing && (
        <div className="editor">
          {!other && (
            <div className="field">
              <label htmlFor={nameId}>Name</label>
              <input
                id={nameId} className="input" value={rule.name} autoComplete="off"
                aria-invalid={problems.name ? true : undefined} aria-describedby={problems.name ? `${nameId}-problem` : undefined}
                onChange={e => p.onChange({ name: e.target.value })}
              />
              {/* The focus may be in the field already, so the reason is an alert, and a new one each time */}
              {problems.name && <p key={p.tries} id={`${nameId}-problem`} role="alert" className="field-problem">{problems.name}</p>}
            </div>
          )}
          <div className="field">
            <label htmlFor={folderId}>Folder</label>
            <div className="folder-pick">
              <input
                id={folderId} className="input" value={rule.destination} autoComplete="off" spellCheck={false}
                placeholder="Left blank: a folder in Downloads"
                aria-invalid={problems.folder ? true : undefined} aria-describedby={described(folderId, problems.folder)}
                onChange={e => p.onChange({ destination: e.target.value })}
              />
              <button type="button" className="btn" onClick={p.onChooseFolder}>
                <FolderOpen size={16} aria-hidden="true" /> Choose folder…
              </button>
            </div>
            {problems.folder && <p key={p.tries} id={`${folderId}-problem`} role="alert" className="field-problem">{problems.folder}</p>}
            <p id={`${folderId}-hint`} className="meta">A folder inside the folder you tidy, or any folder on {p.computer}.</p>
          </div>
          <FileTypesField
            id={ruleFieldId(rule.id, 'types')} types={rule.extensions} typed={rule.typed} problem={problems.types} tries={p.tries}
            onTyped={typed => p.onChange({ typed })} onAdd={p.onAddTypes}
            onRemove={type => p.onChange({ extensions: rule.extensions.filter(t => t !== type) })}
          />
        </div>
      )}
    </li>
  );
}
