import type { ReactNode } from 'react';
import { CircleCheck, Info, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react';

export type NoticeTone = 'info' | 'ok' | 'warn' | 'danger';

const ICONS = { info: Info, ok: CircleCheck, warn: TriangleAlert, danger: OctagonAlert };

interface Props {
  tone: NoticeTone;
  title: string;       // one bold sentence: what happened
  text?: string;       // one plain sentence: what to do
  icon?: LucideIcon;   // instead of the icon of the tone, as the lock of a protected folder
  children?: ReactNode; // at most one action
}

/**
 * A notice on the page, as plain text. Each view has its own copy, so it has no
 * live role: the page reads an error out once, from the alert region that stays in place (App).
 */
export default function Notice({ tone, title, text, icon, children }: Props) {
  const Icon = icon ?? ICONS[tone];
  return (
    <div className={tone === 'info' ? 'fr-notice' : `fr-notice fr-notice-${tone}`}>
      <Icon className="fr-icon" aria-hidden="true" />
      <div className="fr-grow wrap-anywhere">
        <b className="block font-strong">{title}</b>
        {text && <p>{text}</p>}
      </div>
      {children && <div className="notice-acts">{children}</div>}
    </div>
  );
}
