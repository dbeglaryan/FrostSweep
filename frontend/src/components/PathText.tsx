import { visible } from '../lib/format';
import type { PathWords } from '../lib/summary';

/** A few words with a path in them. Only the path is in the font for paths, and it begins beside the words. */
export default function PathText({ before, path, after }: PathWords) {
  return <>{before}{path && <span className="fr-path break-all">{visible(path)}</span>}{after}</>;
}
