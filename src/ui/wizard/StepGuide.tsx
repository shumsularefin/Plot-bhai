import { useId, useState } from 'preact/hooks';

/** Whether this browser's user keeps the tips open ('1') or closed ('0'); missing before a choice. */
const OPEN_KEY = 'step-guides-open';

function readChoice(): boolean | null {
  try {
    const stored = localStorage.getItem(OPEN_KEY);
    return stored === null ? null : stored === '1';
  } catch {
    return null;
  }
}

function writeChoice(open: boolean) {
  try {
    localStorage.setItem(OPEN_KEY, open ? '1' : '0');
  } catch {
    // Storage blocked: the choice lasts until the next step is opened.
  }
}

/**
 * How to do a wizard step: one line with the first tip, which opens to the numbered list. The line
 * is highlighted until it has been opened once, so a first-time user finds it. The choice to keep
 * the tips open or closed holds for every step and is remembered in this browser.
 */
export function StepGuide({ items }: { items: readonly string[] }) {
  const [choice, setChoice] = useState(readChoice);
  const open = choice === true;
  const listId = useId();
  const toggle = () => {
    writeChoice(!open);
    setChoice(!open);
  };

  return (
    <aside class={`step-guide${choice === null ? ' is-new' : ''}`} aria-label="How to do this step">
      <button
        type="button"
        class="step-guide-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={toggle}
      >
        <span class="step-guide-title">How to do this step</span>
        {/* A glimpse for the eye; screen readers get the tips from the list. */}
        {!open && (
          <span class="step-guide-first" aria-hidden="true">
            {items[0]}
          </span>
        )}
        <span class="step-guide-more">
          {open ? 'Hide' : items.length > 1 ? `Show all ${items.length}` : 'Show'}
        </span>
      </button>
      <ol id={listId} hidden={!open}>
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ol>
    </aside>
  );
}
