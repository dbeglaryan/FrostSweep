import { useEffect, useRef } from 'react';

/**
 * Opens a dialog over the page, which cannot be used behind it. `first` is the safe button, which gets
 * the focus. What had the focus gets it back when the dialog goes.
 */
export function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);

  // autoFocus does not work inside a dialog, so the safe button gets the focus here. React runs
  // effects twice in development, and showModal throws on an open dialog.
  useEffect(() => {
    opener.current ??= document.activeElement;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    first.current?.focus();
    // The dialog is taken off the page rather than closed, so the browser gives no focus back.
    return () => { if (opener.current instanceof HTMLElement) opener.current.focus(); };
  }, []);

  return { dialog, first };
}
