import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { Dock } from '../src/ui/Dock';
import { parseMarkdown } from '../src/ui/markdown';
import { VALIDATION_CHECKS } from '../src/ui/software';
import { validationCounts } from '../src/ui/validationCounts';
import { PaneSplitter, readSplit } from '../src/ui/wizard/PaneSplitter';
import { StepGuide } from '../src/ui/wizard/StepGuide';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Validation counts', () => {
  it('counts the rows of tables of checks and the open items, and nothing else', () => {
    const blocks = parseMarkdown(
      [
        '| Check | Source |\n| --- | --- |\n| a | x |\n| b | y |',
        '| Method | Check |\n| --- | --- |\n| m | c |',
        '| Source | Licence |\n| --- | --- |\n| s | MIT |',
        '- not an open item',
        'Open:\n\n- one\n- two',
      ].join('\n\n'),
    );
    expect(validationCounts(blocks)).toEqual({ checks: 3, open: 2 });
  });

  it('gives the status bar the number the validation page shows', () => {
    const record = readFileSync('docs/validation.md', 'utf8');
    expect(VALIDATION_CHECKS).toBe(validationCounts(parseMarkdown(record)).checks);
    expect(VALIDATION_CHECKS).toBeGreaterThan(0);
  });
});

describe('Step tips', () => {
  const toggle = () => screen.getByRole('button', { name: /How to do this step/ });
  const list = () => document.querySelector('.step-guide ol') as HTMLOListElement;

  it('are one line until opened, and the choice holds for the next step', () => {
    const first = render(<StepGuide items={['Press Try with example data.', 'Press Next.']} />);
    expect(list().hidden).toBe(true);
    // The glimpse of the first tip is not part of the name, which would copy a button's name.
    expect(screen.queryByRole('button', { name: /example data/ })).toBeNull();
    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    first.unmount();
    render(<StepGuide items={['Choose a peak.']} />);
    expect(list().hidden).toBe(false);
    fireEvent.click(toggle());
    cleanup();
    render(<StepGuide items={['Choose a peak.']} />);
    expect(list().hidden).toBe(true);
  });
});

describe('Width of the panes', () => {
  function Panes() {
    const [split, setSplit] = useState(readSplit);
    return <PaneSplitter value={split} onChange={setSplit} />;
  }
  const bar = () => screen.getByRole('separator');

  it('changes with the keyboard within its limits, is remembered, and can be reset', () => {
    render(<Panes />);
    expect(bar().getAttribute('aria-valuenow')).toBe('44');
    fireEvent.keyDown(bar(), { key: 'ArrowRight' });
    expect(bar().getAttribute('aria-valuenow')).toBe('46');
    fireEvent.keyDown(bar(), { key: 'End' });
    fireEvent.keyDown(bar(), { key: 'ArrowRight' });
    expect(bar().getAttribute('aria-valuenow')).toBe('72');
    cleanup();
    render(<Panes />);
    expect(bar().getAttribute('aria-valuenow')).toBe('72');
    fireEvent.dblClick(bar());
    expect(readSplit()).toBe(44);
  });

  it('starts at the usual width when the stored one cannot be read', () => {
    localStorage.setItem('workbench-split', 'wide');
    expect(readSplit()).toBe(44);
  });
});

describe('An image and a plot in one step', () => {
  it('are switched in the bar of the figure kept in view', () => {
    render(
      <>
        <Dock label="Diffraction pattern" tab="Image">
          <p>the image</p>
        </Dock>
        <Dock label="Interactive plot" mode="manual" tab="Radial profile">
          <p>the profile</p>
        </Dock>
      </>,
    );
    const shown = () => document.querySelector('.dock-frame')?.textContent;
    expect(shown()).toContain('the image');
    expect(screen.getByRole('button', { name: 'Image' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Radial profile' }));
    expect(shown()).toContain('the profile');
    // The other figure stays in the step.
    expect(screen.getByText('the image')).toBeTruthy();
  });
});
