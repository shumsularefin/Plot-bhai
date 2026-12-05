import { act, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUIET_DAYS, SupportPrompt, supportPromptSnoozed } from '../src/ui/SupportPrompt';

const URL = 'https://www.buymeacoffee.com/example';
const DAY = 24 * 3600_000;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

const after = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('SupportPrompt', () => {
  it('appears after five seconds, with the link opening in a new tab', () => {
    render(<SupportPrompt url={URL} />);
    after(4900);
    expect(screen.queryByRole('dialog')).toBeNull();
    after(100);
    const dialog = screen.getByRole('dialog', { name: 'Enjoying Plot Bhai?' });
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    const link = screen.getByRole('link', { name: /Buy me a coffee/ });
    expect(link.getAttribute('href')).toBe(URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('stays hidden while there is no link', () => {
    render(<SupportPrompt url="" />);
    after(10_000);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Maybe later hides it and keeps it away for a week', () => {
    render(<SupportPrompt url={URL} delayMs={0} />);
    after(0);
    fireEvent.click(screen.getByRole('button', { name: 'Maybe later' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    sessionStorage.clear();
    expect(supportPromptSnoozed(Date.now() + (QUIET_DAYS.later - 1) * DAY)).toBe(true);
    expect(supportPromptSnoozed(Date.now() + (QUIET_DAYS.later + 1) * DAY)).toBe(false);
  });

  it('closes with the close button or Escape', () => {
    const { unmount } = render(<SupportPrompt url={URL} delayMs={0} />);
    after(0);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();

    localStorage.clear();
    sessionStorage.clear();
    render(<SupportPrompt url={URL} delayMs={0} />);
    after(0);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Maybe later' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows once per visit, and not at all after an answer', () => {
    const first = render(<SupportPrompt url={URL} delayMs={0} />);
    after(0);
    expect(screen.getByRole('dialog')).toBeTruthy();
    first.unmount();
    render(<SupportPrompt url={URL} delayMs={0} />);
    after(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not appear if the visitor leaves the home page first', () => {
    const { unmount } = render(<SupportPrompt url={URL} />);
    after(3000);
    unmount();
    after(5000);
    expect(sessionStorage.length).toBe(0);
  });
});
