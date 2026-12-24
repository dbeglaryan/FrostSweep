import { useRef } from 'react';
import { Undo2 } from 'lucide-react';
import type { Found } from '../../hooks/useHistory';
import type { HistoryFile } from '../../types';
import { showLabel } from '../../lib/copies';
import { formatCount } from '../../lib/format';
import { fileKey, fileLines, FOUND_PAGE, foundLine } from '../../lib/history';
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
        {found && <h2 id="found-title" className="t-section wrap-anywhere">{foundLine(found.query, total, more)}</h2>}
        {waiting && <p className="text-text-2">The search goes on when the file service is running.</p>}
      </div>
      {found && files.length === 0 && (
        <p className="text-text-2">Check the spelling, or type a shorter part of the name.</p>
      )}
      {files.length > 0 && (
        <ul ref={list} role="list" aria-labelledby="found-title" className="list card runs">
          {files.map(file => {
            const Icon = ruleIcon(file.category);
            const [where, was] = fileLines(file);
            const note = notes.get(fileKey(file));
            const here = file.state !== 'missing' && file.now;
            return (
              <li key={fileKey(file)} tabIndex={-1}>
                <Icon size={16} aria-hidden="true" className="list-icon" />
                <div className="min-w-0">
                  <b className="wrap-anywhere">{file.name}</b>
                  <div className="meta">{where}</div>
                  <div className="meta">{was}</div>
                  {note && <p className="note">{note}</p>}
                </div>
                <div className="acts">
                  {here && <PathButton label={paths.onShow ? showLabel(paths.platform) : 'Copy path'} name={file.name} act={() => show(here)} />}
                  {file.state === 'moved' && (
                    <button
                      type="button" className="btn" disabled={locked} aria-label={`Put back ${file.name}`}
                      onClick={e => onPutBack(file, e.currentTarget.closest('li'))}
                    >
                      <Undo2 size={16} aria-hidden="true" /> Put back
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
