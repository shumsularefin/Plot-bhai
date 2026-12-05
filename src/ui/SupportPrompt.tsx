import { useEffect, useId, useState } from 'preact/hooks';
import './support-prompt.css';

/** The author's Buy Me a Coffee page. The prompt stays hidden while this is empty. */
export const SUPPORT_URL = 'https://www.buymeacoffee.com/';

/** How long the home page is open before the prompt appears. */
export const SUPPORT_DELAY_MS = 5000;

const KEY = 'plot-support-prompt';
const SEEN_KEY = 'plot-support-prompt-seen';
const DAY = 24 * 3600_000;

/** How long each answer keeps the prompt away. */
export const QUIET_DAYS = { later: 7, close: 30, supported: 180 } as const;
type Answer = keyof typeof QUIET_DAYS;

/** True when the visitor answered the prompt recently, or already saw it in this tab. */
export function supportPromptSnoozed(now = Date.now()): boolean {
  try {
    if (sessionStorage.getItem(SEEN_KEY)) return true;
    const raw = localStorage.getItem(KEY);
    if (!raw) return false;
    const until = (JSON.parse(raw) as { until?: unknown }).until;
    return typeof until === 'number' && until > now;
  } catch {
    // Storage can be blocked; then the prompt shows at most once per page load.
    return false;
  }
}

function remember(answer: Answer, now = Date.now()): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ until: now + QUIET_DAYS[answer] * DAY }));
  } catch {
    // Storage can be full or blocked; the prompt is only a reminder.
  }
}

function markSeen(): void {
  try {
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // As above.
  }
}

function CoffeeIcon() {
  return (
    <svg class="support-cup" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4 8h10v4.5A3.5 3.5 0 0 1 10.5 16h-3A3.5 3.5 0 0 1 4 12.5V8Z" />
      <path d="M14 9h1.2a2 2 0 0 1 0 4H14" />
      <path d="M7 3.5c-.6.8.6 1.4 0 2.3M10.5 3.5c-.6.8.6 1.4 0 2.3" />
    </svg>
  );
}

interface SupportPromptProps {
  url?: string;
  delayMs?: number;
}

/**
 * A small card in the corner of the home page asking for support on Buy Me a Coffee. It
 * appears once the page has been open a few seconds, does not take focus or block the page,
 * and stays away for a while after any answer (Maybe later, close, or the link itself).
 */
export function SupportPrompt({
  url = SUPPORT_URL,
  delayMs = SUPPORT_DELAY_MS,
}: SupportPromptProps) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const textId = useId();

  useEffect(() => {
    if (!url || supportPromptSnoozed()) return;
    const timer = setTimeout(() => {
      markSeen();
      setOpen(true);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [url, delayMs]);

  if (!open) return null;

  const answer = (a: Answer) => {
    remember(a);
    setOpen(false);
  };

  return (
    <section
      class="support-prompt"
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={textId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') answer('later');
      }}
    >
      <div class="support-head">
        <span class="support-badge">
          <CoffeeIcon />
        </span>
        <h2 id={titleId} class="support-title">
          Enjoying Plot Bhai?
        </h2>
        <button
          type="button"
          class="btn btn-quiet support-close"
          aria-label="Close"
          onClick={() => answer('close')}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <p id={textId} class="support-text">
        If it saves you time, you can support it on Buy Me a Coffee. That keeps it free for
        everyone, with no account and no uploads.
      </p>
      <div class="support-actions">
        <a
          class="btn btn-primary"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => answer('supported')}
        >
          <CoffeeIcon />
          Buy me a coffee
          <span class="visually-hidden"> (opens in a new tab)</span>
        </a>
        <button type="button" class="btn" onClick={() => answer('later')}>
          Maybe later
        </button>
      </div>
    </section>
  );
}
