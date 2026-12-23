import { useRef, useState } from 'preact/hooks';

/** Browser-only record of the share of the window the step's pane takes, in percent. */
const KEY = 'workbench-split';
export const DEFAULT_SPLIT = 44;
const MIN = 28;
const MAX = 72;
const STEP = 2;

const clamp = (percent: number) => Math.min(MAX, Math.max(MIN, percent));

export function readSplit(): number {
  try {
    const stored = Number(localStorage.getItem(KEY) ?? DEFAULT_SPLIT);
    return Number.isFinite(stored) ? clamp(stored) : DEFAULT_SPLIT;
  } catch {
    return DEFAULT_SPLIT;
  }
}

function writeSplit(percent: number) {
  try {
    localStorage.setItem(KEY, String(percent));
  } catch {
    // Blocked storage: the width lasts until the page is reloaded.
  }
}

interface PaneSplitterProps {
  /** Share of the width the step's pane takes, in percent. */
  value: number;
  onChange: (percent: number) => void;
}

/**
 * The bar between the step and its figure: drag it, or focus it and use the arrow keys, to make
 * either side wider; double-click or Enter puts it back. The width is remembered in this browser.
 */
export function PaneSplitter({ value, onChange }: PaneSplitterProps) {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(value);
  const set = (percent: number, save: boolean) => {
    latest.current = Math.round(clamp(percent) * 10) / 10;
    onChange(latest.current);
    if (save) writeSplit(latest.current);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const bar = event.currentTarget as HTMLElement;
    bar.focus();
    bar.setPointerCapture(event.pointerId);
    latest.current = value;
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!dragging) return;
    const area = (event.currentTarget as HTMLElement).parentElement;
    if (!area) return;
    // The panes share the area inside its padding (wizard.css).
    const style = getComputedStyle(area);
    const left = area.getBoundingClientRect().left + parseFloat(style.paddingLeft);
    const width = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (width > 0) set(((event.clientX - left) / width) * 100, false);
  };
  const onPointerUp = () => {
    if (!dragging) return;
    setDragging(false);
    writeSplit(latest.current);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const target: Record<string, number> = {
      ArrowLeft: value - STEP,
      ArrowRight: value + STEP,
      Home: MIN,
      End: MAX,
      Enter: DEFAULT_SPLIT,
    };
    const next = target[event.key];
    if (next === undefined) return;
    event.preventDefault();
    set(next, true);
  };

  return (
    <div
      class={`wb-splitter${dragging ? ' is-dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the step beside its figure"
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={Math.round(value)}
      aria-valuetext={`${Math.round(value)} %`}
      tabIndex={0}
      title="Drag to make either side wider. Double-click to reset."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDblClick={() => set(DEFAULT_SPLIT, true)}
      onKeyDown={onKeyDown}
    />
  );
}
