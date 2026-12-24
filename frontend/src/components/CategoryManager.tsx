import { Plus, Trash2, FolderOpen } from 'lucide-react';
import { useState } from 'react';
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
    if ((window as any).electronAPI?.openFolderDialog) {
      const result = await (window as any).electronAPI.openFolderDialog();
      if (result) updateField(i, 'destination', result);
    }
  };

  return (
    <fieldset disabled={!ready} className="min-w-0">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>Categories & Destinations</h3>
        <button onClick={() => setAdding(!adding)} className="btn-accent flex items-center gap-1 text-xs">
          <Plus size={14} /> Add
        </button>
        <button onClick={onSave} className="btn-secondary text-xs">Save Settings</button>
        {dirty && (
          <>
            <span className="text-xs" style={{ color: 'var(--warning)' }}>Unsaved changes. They are saved when you review a plan.</span>
            <button onClick={onDiscard} className="btn-secondary text-xs">Discard</button>
          </>
        )}
      </div>

      {adding && (
        <div className="rounded-lg p-3 mb-3 flex items-end gap-2 flex-wrap" style={{ background: 'var(--bg-input)' }}>
          <div>
            <label className="block text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Name</label>
            <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. 3D Models"
              className="input-sm" style={{ background: 'var(--bg-card)', color: 'var(--text)', border: '1px solid var(--border)' }} />
          </div>
          <div>
            <label className="block text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Extensions</label>
            <input value={newExts} onChange={e => setNewExts(e.target.value)} placeholder=".obj, .fbx"
              className="input-sm" style={{ background: 'var(--bg-card)', color: 'var(--text)', border: '1px solid var(--border)' }} />
          </div>
          <div>
            <label className="block text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Destination</label>
            <input value={newDest} onChange={e => setNewDest(e.target.value)} placeholder="blank = Downloads/<name>"
              className="input-sm" style={{ background: 'var(--bg-card)', color: 'var(--text)', border: '1px solid var(--border)' }} />
          </div>
          <button onClick={handleAdd} className="btn-success text-xs">Add</button>
          <button onClick={() => { setAdding(false); setAddError(''); }} className="btn-secondary text-xs">Cancel</button>
          {addError && <p role="alert" className="w-full text-xs" style={{ color: 'var(--danger)' }}>{addError}</p>}
        </div>
      )}

      <div className="space-y-1.5">
        {categories.map((cat, i) => (
          <div key={cat.name} className="flex items-center gap-2 rounded-lg px-3 py-2" style={{ background: 'var(--bg-input)' }}>
            <span className="text-sm font-medium w-[120px] truncate" style={{ color: 'var(--text)' }}>
              {categoryLabel(cat.name)}
            </span>
            <ExtensionListInput
              label={`Extensions for ${categoryLabel(cat.name)}`}
              value={cat.extensions}
              onChange={exts => updateField(i, 'extensions', exts)}
              className="flex-1 px-2 py-1 rounded text-xs font-mono"
              style={{ background: 'var(--bg-card)', color: 'var(--text)', border: '1px solid var(--border)' }}
            />
            <input
              aria-label={`Destination for ${categoryLabel(cat.name)}`}
              value={cat.destination}
              onChange={e => updateField(i, 'destination', e.target.value)}
              className="flex-1 px-2 py-1 rounded text-xs"
              style={{ background: 'var(--bg-card)', color: 'var(--text)', border: '1px solid var(--border)' }}
            />
            <button onClick={() => browseDest(i)} className="p-1 rounded hover:opacity-70" style={{ color: 'var(--text-muted)' }}>
              <FolderOpen size={14} />
            </button>
            <button
              onClick={() => handleDelete(i)}
              disabled={cat.name === 'other_files'}
              className="p-1 rounded hover:opacity-70 disabled:opacity-30"
              style={{ color: 'var(--danger)' }}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
