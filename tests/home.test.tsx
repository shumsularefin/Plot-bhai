import { fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { Home } from '../src/ui/Home';
import { recordSession } from '../src/ui/lastSession';
import { searchItems } from '../src/ui/catalog';
import { savedTechnique } from '../src/modules/thermal/technique';
import { readWork, recordWork } from '../src/ui/workInProgress';

afterEach(() => localStorage.clear());

describe('Home', () => {
  it('shows every tool with what it takes and gives, with a real exported figure and the credit', () => {
    render(<Home />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Tools',
      'What you get',
      'How it works',
    ]);
    const names = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(names.slice(0, 8)).toEqual([
      'XRD Analysis',
      'SAED Rings',
      'UV-Vis & Tauc',
      'FTIR & ATR',
      'Thermal TGA & DSC',
      'Particle Size SEM/TEM',
      'Plot Digitizer',
      'Sample Report',
    ]);
    expect(screen.getAllByText('Takes')).toHaveLength(8);
    expect(screen.getAllByText('Gives')).toHaveLength(8);
    expect(screen.getAllByText('Diffraction')).toHaveLength(2);
    const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    for (const href of ['#/xrd', '#/xrd/image', '#/ftir/image', '#/uvvis', '#/ftir', '#/thermal']) {
      expect(links).toContain(href);
    }
    expect(links).toContain('#/particles');
    expect(links).toContain('#/saed');
    expect(links).toContain('#/report');
    expect(screen.getByRole('img').getAttribute('alt')).toContain('COD entry 1577381');
    expect(
      screen.getByText(/calculated from the zinc oxide structure COD 1577381, not/),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Plot Bhai');
  });

  it('offers to resume the tool used last', () => {
    recordSession('/ftir', Date.now() - 2 * 3600_000);
    render(<Home />);
    expect(screen.getByText('FTIR analysis')).toBeTruthy();
    expect(screen.getByText('(opened 2 hours ago)')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Quick launch' }).getAttribute('href')).toBe('#/ftir');
  });
});

describe('Continue your work', () => {
  it('lists what each tool holds, the last changed first, and opens the right part of a tool', () => {
    recordSession('/ftir');
    recordWork('dsc-session', { names: ['pet.txt'], step: 2 }, Date.now() - 3 * 3600_000);
    recordWork('xrd-session', { names: ['a.xy', 'b.xy', 'c.xy'], step: 0 }, Date.now() - 60_000);
    render(<Home />);
    const list = screen.getByRole('region', { name: 'Continue your work' });
    const rows = within(list).getAllByRole('link');
    expect(rows.map((r) => r.getAttribute('href'))).toEqual(['#/xrd', '#/thermal']);
    expect(rows[0]?.textContent).toContain('a.xy, b.xy and 1 more');
    expect(rows[1]?.textContent).toContain('Step 3, changed 3 hours ago');
    fireEvent.click(rows[1] as HTMLElement);
    expect(savedTechnique()).toBe('dsc');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Plot Bhai');
  });

  it('forgets an analysis that was cleared, and ignores a damaged list', () => {
    recordWork('xrd-session', { names: ['a.xy'], step: 0 });
    recordWork('xrd-session', null);
    expect(readWork()).toEqual([]);
    localStorage.setItem('plot-work', '{"xrd-session":{"names":3},"other":1}');
    expect(readWork()).toEqual([]);
    localStorage.setItem('plot-work', 'not JSON');
    render(<Home />);
    expect(screen.queryByText('Continue your work')).toBeNull();
  });
});

describe('Quick search', () => {
  it('finds tools by method names they do not show', () => {
    expect(searchItems('kissinger')[0]?.href).toBe('#/thermal');
    expect(searchItems('band gap')[0]?.href).toBe('#/uvvis');
    expect(searchItems('williamson hall')[0]?.href).toBe('#/xrd');
    expect(searchItems('ftir graph')[0]?.href).toBe('#/ftir/image');
    expect(searchItems('')).toEqual([]);
    expect(searchItems('zzzz')).toEqual([]);
  });
});
