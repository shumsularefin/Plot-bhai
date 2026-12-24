import { useEffect, useState } from 'preact/hooks';

interface CellNumberProps {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  /** Values outside [min, max] are not taken over. */
  min?: number;
  max?: number;
}

/** A number typed in a table cell; the column heading is its visible label. */
export function CellNumber({
  label,
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
}: CellNumberProps) {
  const [text, setText] = useState(value === null ? '' : String(value));
  // Follows changes made elsewhere (undo, a fit) without fighting what is being typed.
  useEffect(() => {
    setText((now) =>
      (now.trim() === '' ? null : Number(now)) === value
        ? now
        : value === null
          ? ''
          : String(value),
    );
  }, [value]);
  const typed = Number(text);
  const invalid = text.trim() !== '' && !(Number.isFinite(typed) && typed >= min && typed <= max);
  return (
    <div class="cell-input">
      <input
        type="text"
        inputMode="text"
        aria-label={label}
        aria-invalid={invalid}
        value={text}
        onInput={(e) => {
          const next = e.currentTarget.value;
          setText(next);
          const v = Number(next.replace('−', '-'));
          if (next.trim() === '') onChange(null);
          else if (Number.isFinite(v) && v >= min && v <= max) onChange(v);
        }}
      />
    </div>
  );
}
