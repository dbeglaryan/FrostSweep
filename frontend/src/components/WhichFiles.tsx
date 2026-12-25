import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { showingLine } from '../lib/plan';
import PagedList from './duplicates/PagedList';

interface Props {
  label: string;     // what the button says, such as "Show which"
  list: string[];    // one line for each file
  about: string;     // what the list holds, for screen readers
  link?: boolean;    // under a sentence it is a link, else a button
}

/** A button that opens a list of files with what there is to say about each, under a sentence that only counts them. */
export default function WhichFiles({ label, list, about, link = false }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="which">
      <button type="button" className={link ? 'btn-link' : 'fr-button fr-button-small'} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {label}
        <ChevronDown className="fr-icon fr-icon-small chevron" aria-hidden="true" />
      </button>
      <div id={id} hidden={!open}>
        {open && (
          <PagedList items={list.map((line, i) => ({ line, i }))} keyOf={x => String(x.i)} className="locs" label={about} showing={showingLine}>
            {x => <span className="where-file">{x.line}</span>}
          </PagedList>
        )}
      </div>
    </div>
  );
}
