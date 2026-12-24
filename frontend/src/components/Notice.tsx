import type { ReactNode } from 'react';
import { CircleCheck, Info, OctagonAlert, TriangleAlert } from 'lucide-react';

export type NoticeTone = 'info' | 'ok' | 'warn' | 'danger';

const ICONS = { info: Info, ok: CircleCheck, warn: TriangleAlert, danger: OctagonAlert };

interface Props {
  tone: NoticeTone;
  title: string;       // one bold sentence: what happened
  text?: string;       // one plain sentence: what to do
  children?: ReactNode; // at most one action
}

/**
 * The notice of section 3.9 of the design, as plain text. Each view has its own copy, so it has no
 * live role: the page reads an error out once, from the alert region that stays in place (App).
 */
export default function Notice({ tone, title, text, children }: Props) {
  const Icon = ICONS[tone];
  return (
    <div className={`notice notice-${tone}`}>
      <Icon size={16} className="notice-icon" aria-hidden="true" />
      <b>{title}</b>
      {text && <p>{text}</p>}
      {children && <div className="notice-acts">{children}</div>}
    </div>
  );
}
