import { useRef, useState, type KeyboardEvent } from 'react';
import { CircleAlert, X } from 'lucide-react';
import { typesChange } from '../../lib/rules';

interface Props {
  id: string;
  types: string[];
  typed: string;         // what is in the input and is not added yet
  problem?: string;
  tries: number;         // goes up each time something is refused
  onTyped: (text: string) => void;
  onAdd: () => void;     // add what is typed
  onRemove: (type: string) => void;
}

/**
 * The file types of a rule, each with a button that removes it, and an input for more. Enter adds
 * what is typed, and Backspace in an empty input removes the last one.
 */
export default function FileTypesField({ id, types, typed, problem, tries, onTyped, onAdd, onRemove }: Props) {
  const input = useRef<HTMLInputElement>(null);
  // What was added or removed is read out, as the focus stays in the input. The words come from the
  // list and not from the key: Enter can add some of what is typed, or none of it.
  const [said, setSaid] = useState({ types, words: '', n: 0 });
  if (said.types !== types) setSaid({ types, words: typesChange(said.types, types), n: said.n + 1 });
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      onAdd();
    } else if (e.key === 'Backspace' && typed === '' && types.length > 0 && !e.repeat) {
      // A held key empties the input and stops there.
      onRemove(types[types.length - 1]);
    }
  };
  return (
    <div>
      <label className="fr-label" htmlFor={id}>File types</label>
      <div className="fr-field types">
        {types.map(type => (
          <span key={type} className="type">
            {type}
            {/* The button goes with its type, so the focus goes on to the input */}
            <button type="button" aria-label={`Remove ${type}`} onClick={() => { onRemove(type); input.current?.focus(); }}>
              <X className="fr-icon fr-icon-small" aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          ref={input} id={id} value={typed} placeholder="Add a file type" autoComplete="off" spellCheck={false}
          aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-problem ${id}-hint` : `${id}-hint`}
          onChange={e => onTyped(e.target.value)} onKeyDown={onKeyDown}
        />
      </div>
      {/* The key makes the words new each time, so the same ones are read out again */}
      <p role="status" className="sr-only"><span key={said.n}>{said.words}</span></p>
      {/* The focus stays in the input when Enter adds nothing, so the reason is read out */}
      {problem && <p key={tries} id={`${id}-problem`} role="alert" className="fr-hint fr-hint-error"><CircleAlert className="fr-icon fr-icon-small" aria-hidden="true" /> {problem}</p>}
      <p id={`${id}-hint`} className="fr-hint">Type a file type such as .opus and press Enter.</p>
    </div>
  );
}
