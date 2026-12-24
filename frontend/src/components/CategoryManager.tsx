import { Plus, Trash2, FolderOpen } from 'lucide-react';
import { useId, useState } from 'react';
import type { CategoryData } from '../types';
import { parseExtensions } from '../lib/filters';
import { categoryKey, categoryLabel, categoryNameProblem } from '../lib/plan';
import ExtensionListInput from './ExtensionListInput';

interface Props {
  categories: CategoryData[];
  onUpdate: (cats: CategoryData[]) => void;
  onSave: () => void;
  onDiscard: () => void;
  ready: boolean;  // the saved settings have loaded
  dirty: boolean;  // there are changes that are not saved yet
}

export default function CategoryManager({ categories, onUpdate, onSave, onDiscard, ready, dirty }: Props) {
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newExts, setNewExts] = useState('');
  const [newDest, setNewDest] = useState('');
  const [addError, setAddError] = useState('');
  const id = useId();

  const updateField = (i: number, field: keyof CategoryData, value: string | string[]) => {
    const updated = [...categories];
    updated[i] = { ...updated[i], [field]: value };
    onUpdate(updated);
  };

  const handleAdd = () => {
    const key = categoryKey(newName);
    const problem = categoryNameProblem(key, categories.map(c => c.name));
    if (problem) { setAddError(problem); return; }
    onUpdate([...categories, { name: key, extensions: parseExtensions(newExts), destination: newDest.trim() }]);
    setAddError(''); setNewName(''); setNewExts(''); setNewDest(''); setAdding(false);
  };

  const handleDelete = (i: number) => {
    if (categories[i].name === 'other_files') return;
    onUpdate(categories.filter((_, idx) => idx !== i));
  };

  const browseDest = async (i: number) => {
    if (window.electronAPI) {
      const result = await window.electronAPI.openFolderDialog();
      if (result) updateField(i, 'destination', result);
    }
  };

  return (
    <fieldset disabled={!ready} className="min-w-0">
      {/* The Rules view's heading names this list */}
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <button onClick={() => setAdding(!adding)} aria-expanded={adding} className="btn text-xs">
          <Plus size={16} /> Add a rule
        </button>
        <button onClick={onSave} className="btn text-xs">Save rules</button>
        {dirty && (
          <>
            <span className="text-xs text-warn">You have unsaved changes. They are saved when you review the plan.</span>
            <button onClick={onDiscard} className="btn text-xs">Discard</button>
          </>
        )}
      </div>

      {adding && (
        <div className="card p-3 mb-3 flex items-end gap-2 flex-wrap">
          <div>
            <label htmlFor={`${id}-name`} className="field-label">Name</label>
            <input id={`${id}-name`} value={newName} onChange={e => setNewName(e.target.value)} placeholder="For example 3D Models"
              className="input w-44" />
          </div>
          <div>
            <label htmlFor={`${id}-exts`} className="field-label">File types</label>
            <input id={`${id}-exts`} value={newExts} onChange={e => setNewExts(e.target.value)} placeholder="For example .obj .fbx"
              className="input w-44" />
          </div>
          <div>
            <label htmlFor={`${id}-dest`} className="field-label">Folder</label>
            <input id={`${id}-dest`} value={newDest} onChange={e => setNewDest(e.target.value)} placeholder="Blank: a folder in Downloads"
              className="input w-56" />
          </div>
          <button onClick={handleAdd} className="btn text-xs">Add</button>
          <button onClick={() => { setAdding(false); setAddError(''); }} className="btn text-xs">Cancel</button>
          {addError && <p role="alert" className="w-full text-xs text-danger">{addError}</p>}
        </div>
      )}

      <div className="space-y-1.5">
        {categories.map((cat, i) => (
          // The fields wrap onto a second line rather than push the row wider than a narrow window
          <div key={cat.name} className="card flex flex-wrap items-center gap-2 px-3 py-2">
            {/* The name is the row's only visible label, so it wraps rather than being cut short */}
            <span className="text-sm font-semibold w-[120px] shrink-0 wrap-anywhere">
              {categoryLabel(cat.name)}
            </span>
            <ExtensionListInput
              label={`File types of the ${categoryLabel(cat.name)} rule`}
              value={cat.extensions}
              onChange={exts => updateField(i, 'extensions', exts)}
              className="input flex-[1_1_10rem] min-w-0 text-xs font-mono"
            />
            <input
              aria-label={`Folder of the ${categoryLabel(cat.name)} rule`}
              value={cat.destination}
              onChange={e => updateField(i, 'destination', e.target.value)}
              className="input flex-[1_1_10rem] min-w-0 text-xs"
            />
            <button onClick={() => browseDest(i)} className="btn btn-icon"
              aria-label={`Choose a folder for the ${categoryLabel(cat.name)} rule`} title={`Choose a folder for the ${categoryLabel(cat.name)} rule`}>
              <FolderOpen size={16} />
            </button>
            <button
              onClick={() => handleDelete(i)}
              disabled={cat.name === 'other_files'}
              className="btn btn-icon enabled:text-danger"
              aria-label={`Delete the ${categoryLabel(cat.name)} rule`}
              title={`Delete the ${categoryLabel(cat.name)} rule`}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
