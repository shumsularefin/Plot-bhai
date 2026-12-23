import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';

/** True for a plain press of `key` while no text field has the focus. */
export function pressedOutsideText(event: KeyboardEvent, key: string): boolean {
  if (event.key !== key || event.ctrlKey || event.metaKey || event.altKey) return false;
  const target = event.target as HTMLElement | null;
  return !target?.closest?.('input, textarea, select, [contenteditable="true"]');
}

interface PopoverProps {
  /** Button content (text, optionally with an icon). */
  label: ComponentChildren;
  /** Accessible name of the panel, for example "Settings". */
  title: string;
  /** Extra class on the button. */
  buttonClass?: string;
  /** A key that opens the panel from anywhere but a text field, for example "/". */
  shortcut?: string;
  /** Which edge of the button the panel lines up with. */
  align?: 'start' | 'end';
  children: ComponentChildren | ((close: () => void) => ComponentChildren);
}

/**
 * A header button that opens a small panel below it (Settings, Help). Closes with Escape, a
 * click outside, or the button again; focus returns to the button on Escape.
 */
export function Popover(props: PopoverProps) {
  const { label, title, buttonClass, shortcut, align = 'end', children } = props;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (event: KeyboardEvent) => {
      if (!pressedOutsideText(event, shortcut)) return;
      event.preventDefault();
      setOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shortcut]);

  return (
    <div class="popover" ref={root}>
      <button
        ref={button}
        type="button"
        class={`btn${buttonClass ? ` ${buttonClass}` : ''}`}
        aria-expanded={open}
        aria-controls={id}
        title={title}
        aria-keyshortcuts={shortcut}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && (
        <div id={id} class={`popover-panel is-${align}`} role="dialog" aria-label={title}>
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  );
}
