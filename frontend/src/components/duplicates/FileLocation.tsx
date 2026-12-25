import { useState } from 'react';
import { showLabel } from '../../lib/copies';
import { visible } from '../../lib/format';
import { destinationText } from '../../lib/summary';

export interface FileActions {
  platform: string;
  /** Shows the file in its folder, or null in a browser, which cannot. Resolves to what went wrong, or null. */
  onShow: ((path: string) => Promise<string | null>) | null;
  /** Copies the full path. Resolves to what happened. */
  onCopyPath: (path: string) => Promise<string>;
}

interface Props extends FileActions {
  folder: string;  // the folder looked in: paths inside it are shown from it
  path: string;
}

/**
 * Where a file is, with the button that shows it in its folder. A browser offers the path instead.
 * What happened is said under the path, because the top of the page can be out of sight.
 */
export default function FileLocation({ folder, path, platform, onShow, onCopyPath }: Props) {
  const [note, setNote] = useState<string | null>(null);
  const shown = visible(destinationText(folder, path));
  const label = onShow ? showLabel(platform) : 'Copy path';
  const act = async () => {
    setNote(null);
    setNote(await (onShow ?? onCopyPath)(path));
  };
  return (
    <>
      <span className="where-file fr-path">{shown}</span>
      <button type="button" className="fr-button fr-button-quiet fr-button-small" aria-label={`${label}: ${shown}`} onClick={act}>{label}</button>
      {note && <p className="note">{note}</p>}
    </>
  );
}
