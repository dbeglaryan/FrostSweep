import type { ReactNode } from 'react';
import ThemeToggle from '../components/ThemeToggle';

interface Props {
  notice: ReactNode;
  status: ReactNode;
}

/**
 * Settings (section 5.16). History, keyboard shortcuts, the settings folder, Report a problem and
 * About come with the steps that make them work; until then the view has the appearance choice.
 */
export default function SettingsView({ notice, status }: Props) {
  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1} className="t-title">Settings</h1>
      </div>
      {notice}
      {status}
      <section className="card p-4">
        <ThemeToggle />
      </section>
    </>
  );
}
