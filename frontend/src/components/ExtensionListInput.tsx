import { useState } from 'react';
import { parseExtensions } from '../lib/filters';

interface Props {
  value: string[];
  onChange: (exts: string[]) => void;
  label: string;
  id?: string;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
}

/** Keeps the text as typed. The parent gets the parsed list on every change, so it is never stale. */
export default function ExtensionListInput({ value, onChange, label, ...rest }: Props) {
  const joined = value.join(', ');
  const [text, setText] = useState(joined);
  const [known, setKnown] = useState(joined);

  // The list changed from outside, for example after Save or Discard: show the new list.
  if (joined !== known) {
    setKnown(joined);
    setText(joined);
  }

  return (
    <input
      {...rest}
      aria-label={label}
      value={text}
      onChange={e => {
        const list = parseExtensions(e.target.value);
        setText(e.target.value);
        // The list just sent is not an outside change. Without this, a typed comma would vanish.
        setKnown(list.join(', '));
        onChange(list);
      }}
      onBlur={() => setText(joined)}
    />
  );
}
