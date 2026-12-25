import { useId, useState } from 'react';
import { currentPlatform, readThemeChoice, setThemeChoice, systemChoiceLabel, type ThemeChoice } from '../lib/theme';

/**
 * The appearance: the same as the system, or always light or always dark. It looks like tabs, and is
 * three round choices, so the arrow keys pick one and a screen reader says which of the three it is.
 */
export default function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>(readThemeChoice);
  const id = useId();
  const options: { value: ThemeChoice; label: string }[] = [
    { value: 'system', label: systemChoiceLabel(currentPlatform()) },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];

  const choose = (next: ThemeChoice) => {
    setChoice(next);
    setThemeChoice(next);
  };

  return (
    <div role="group" aria-labelledby={id} className="fr-setting">
      <div id={id}>Appearance</div>
      <div className="fr-tabs">
        {options.map(o => (
          <label key={o.value} className="fr-tab" data-state={choice === o.value ? 'active' : undefined}>
            <input
              type="radio" name="theme" value={o.value} className="fr-hidden-text"
              checked={choice === o.value} onChange={() => choose(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}
