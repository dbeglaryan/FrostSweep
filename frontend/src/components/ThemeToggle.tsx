import { useState, type ReactNode } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { currentPlatform, readThemeChoice, setThemeChoice, systemChoiceLabel, type ThemeChoice } from '../lib/theme';

// Section 5.16 of the design: follow the system, or always light or always dark.
export default function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>(readThemeChoice);
  const options: { value: ThemeChoice; label: string; icon: ReactNode }[] = [
    { value: 'system', label: systemChoiceLabel(currentPlatform()), icon: <Monitor size={16} /> },
    { value: 'light', label: 'Light', icon: <Sun size={16} /> },
    { value: 'dark', label: 'Dark', icon: <Moon size={16} /> },
  ];

  const choose = (next: ThemeChoice) => {
    setChoice(next);
    setThemeChoice(next);
  };

  return (
    <fieldset>
      <legend className="mb-2 font-semibold">Appearance</legend>
      <div className="flex flex-col gap-1">
        {options.map(o => (
          <label key={o.value} className="check">
            <input
              type="radio" name="theme" value={o.value}
              checked={choice === o.value} onChange={() => choose(o.value)}
            />
            <span className="flex items-center gap-2">{o.icon} {o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
