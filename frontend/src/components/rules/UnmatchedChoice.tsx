import { useId } from 'react';

interface Props {
  move: boolean;
  to: string;  // where they go if they move, such as "a folder called Other"
  onChange: (move: boolean) => void;
}

/** What to do with files that fit no rule: one choice, which Rules and the options of Tidy both show. */
export default function UnmatchedChoice({ move, to, onChange }: Props) {
  const id = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="fr-label">Files that fit no rule</legend>
      <label className="fr-option">
        <input type="radio" className="fr-check" name={`${id}-unmatched`} checked={!move} onChange={() => onChange(false)} />
        <span className="option-words">
          Leave them where they are
          <span className="fr-small fr-quiet block">Recommended. You can add a rule for them later.</span>
        </span>
      </label>
      <label className="fr-option">
        <input type="radio" className="fr-check" name={`${id}-unmatched`} checked={move} onChange={() => onChange(true)} />
        <span className="option-words wrap-anywhere">Move them to {to}</span>
      </label>
    </fieldset>
  );
}
