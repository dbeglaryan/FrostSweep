import { useRef } from 'react';
import { Undo2 } from 'lucide-react';
import type { Found } from '../../hooks/useHistory';
import type { HistoryFile } from '../../types';
import { showLabel } from '../../lib/copies';
import { formatCount, visible } from '../../lib/format';
import { fileKey, fileLines, FOUND_PAGE, foundLine } from '../../lib/history';
import PathText from '../PathText';
import PathButton, { type PathActions } from '../PathButton';
import { ruleIcon } from '../ruleIcons';

interface Props extends Omit<PathActions, 'onOpenFolder'> {
  found: Found | null;                                   // null while nothing was looked for
  waiting: boolean;                                      // the search goes on once the file service runs
  locked: boolean;                                       // a request is running
  notes: ReadonlyMap<string, string>;                    // why a file did not go back, by fileKey
  onPutBack: (file: HistoryFile, row: HTMLElement | null) => void;
  onMore: () => Promise<void>;
}

/**
 * The moved files whose name holds what was typed: where each is now, and where it was. It is on the
 * page with the field, also with nothing found: a screen reader reads the new words of a region that
 * is there already.
 */
export default function MovedFileList({ found, waiting, locked, notes, onPutBack, onMore, ...paths }: Props) {
  const list = useRef<HTMLUListElement>(null);
  const { files, total, more } = found ?? { files: [], total: 0, more: false };
  const show = paths.onShow ?? paths.onCopyPath;
  const showMore = async () => {
    const at = files.length;
    await onMore();
    // The new rows are on the page a moment later. Reading goes on at the first of them.
    window.setTimeout(() => (list.current?.children[at] as HTMLElement | undefined)?.focus());
  };
  return (
    <section aria-labelledby={found ? 'found-title' : undefined} className="found">
      {/* Read out when it changes: the person goes on typing meanwhile */}
      <div role="status">
        {found && <h2 id="found-title" className="wrap-anywhere">{foundLine(found.query, total, more)}</h2>}
        {waiting && <p className="fr-quiet">The search goes on when the file service is running.</p>}
      </div>
      {found && files.length === 0 && (
        <p className="fr-quiet">Check the spelling, or type a shorter part of the name.</p>
      )}
      {files.length > 0 && (
        <ul ref={list} role="list" aria-labelledby="found-title" className="fr-list items">
          {files.map(file => {
            const Icon = ruleIcon(file.category);
            const name = visible(file.name);
            const [where, was] = fileLines(file);
            const note = notes.get(fileKey(file));
            const here = file.state !== 'missing' && file.now;
            return (
              <li key={fileKey(file)} tabIndex={-1}>
                <Icon className="fr-icon" aria-hidden="true" />
                <div className="min-w-0">
                  <b className="fr-medium wrap-anywhere">{name}</b>
                  <div className="fr-note fr-quiet wrap-anywhere"><PathText {...where} /></div>
                  <div className="fr-small fr-faint wrap-anywhere"><PathText {...was} /></div>
                  {note && <p className="note">{note}</p>}
                </div>
                <div className="acts">
                  {here && <PathButton label={paths.onShow ? showLabel(paths.platform) : 'Copy path'} name={name} act={() => show(here)} small />}
                  {file.state === 'moved' && (
                    <button
                      type="button" className="fr-button fr-button-small" disabled={locked} aria-label={`Put back ${name}`}
                      onClick={e => onPutBack(file, e.currentTarget.closest('li'))}
                    >
                      <Undo2 className="fr-icon fr-icon-small" aria-hidden="true" /> Put back
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {(files.length < total || more) && files.length > 0 && (
        <p className="more">
          Showing {formatCount(files.length)}{more ? '' : ` of ${formatCount(total)}`} files.{' '}
          <button type="button" className="btn-link" onClick={showMore}>
            Show {formatCount(more ? FOUND_PAGE : Math.min(FOUND_PAGE, total - files.length))} more
          </button>
        </p>
      )}
    </section>
  );
}
