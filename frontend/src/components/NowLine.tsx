interface Props {
  id: string;           // the dialog is described by this line
  words: string;        // "Now moving Lease.pdf to Downloads\\Documents."
  name: string | null;  // the name in it, which stands out
}

/** The line that names the file in hand. It keeps room for two lines, so that a longer name does not move the squares. */
export default function NowLine({ id, words, name }: Props) {
  const at = name ? words.indexOf(name) : -1;
  return (
    <p id={id} className="now-line wrap-anywhere">
      {name && at >= 0 ? <>{words.slice(0, at)}<span>{name}</span>{words.slice(at + name.length)}</> : words}
    </p>
  );
}
