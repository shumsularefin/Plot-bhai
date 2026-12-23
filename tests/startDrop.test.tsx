import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { savedTechnique } from '../src/modules/thermal/technique';
import { xrdStore } from '../src/modules/xrd/xrdStore';
import { serialiseSession } from '../src/modules/xrd/session';
import { FileDrop } from '../src/ui/FileDrop';
import { handOver, takeOver, waitingFor, type DropTarget } from '../src/ui/handoff';
import { Home } from '../src/ui/Home';
import { guardFileDrops } from '../src/ui/start/dropGuard';
import { clearWaitingFiles } from '../src/ui/start/StartDrop';

const TARGETS: DropTarget[] = [
  ...(['xrd', 'cif', 'uvvis', 'ftir', 'tga', 'dsc', 'kinetics'] as const),
  ...(['particles', 'saed', 'digitize'] as const),
];

beforeEach(() => {
  window.location.hash = '/';
});
afterEach(() => {
  clearWaitingFiles();
  TARGETS.forEach(takeOver);
  localStorage.clear();
  vi.restoreAllMocks();
  xrdStore.reset();
});

const fixture = (path: string) =>
  new File([readFileSync(`tests/${path}`)], path.split('/').at(-1) as string);
const file = (name: string, content: string | Uint8Array<ArrayBuffer>) => new File([content], name);
const rising = (name = 'unknown.csv') =>
  file(name, Array.from({ length: 901 }, (_, i) => `${400 + 4 * i},0.5`).join('\n'));
const tga = (name: string) =>
  file(
    name,
    `Temperature (°C),Weight (%)\n${Array.from({ length: 100 }, (_, i) => `${30 + 5 * i},${100 - i / 4}`).join('\n')}`,
  );
const png = (name: string) =>
  file(name, Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]));

const drop = (...files: File[]) =>
  fireEvent.drop(screen.getByRole('region', { name: 'Open your files' }), {
    dataTransfer: { files, types: ['Files'] },
  });
const wentTo = (path: string) => waitFor(() => expect(window.location.hash).toBe(`#${path}`));
const taken = (target: DropTarget) => takeOver(target)?.map((f) => f.name);

describe('dropping files on the start page', () => {
  it('opens the tool at once for a sure match, at the step that takes files', async () => {
    await xrdStore.ready;
    xrdStore.set((s) => ({ ...s, step: 4, furthest: 4 }));
    render(<Home />);
    drop(fixture('fixtures/xrd/single.ras'), fixture('fixtures/xrd/header-row.csv'));
    await wentTo('/xrd');
    expect(taken('xrd')).toEqual(['single.ras', 'header-row.csv']);
    expect(xrdStore.get()).toMatchObject({ step: 0, furthest: 4 });
  });

  it('takes files from the picker too, and sets the part of the thermal tool', async () => {
    const { container } = render(<Home />);
    fireEvent.change(container.querySelector('input[type=file]') as Element, {
      target: { files: [tga('run.csv')] },
    });
    await wentTo('/thermal');
    expect(savedTechnique()).toBe('tga');
    expect(taken('tga')).toEqual(['run.csv']);
  });

  it('asks when it is not sure, with reasons, and opens only what is chosen', async () => {
    render(<Home />);
    drop(rising());
    const title = await screen.findByRole('heading', { name: 'Where should this file go?' });
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(window.location.hash).toBe('#/');
    expect(
      screen.getByText('The x values run from 400 to 4000, as an infrared spectrum in cm⁻¹ does.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open in FTIR & ATR' }));
    await wentTo('/ftir');
    expect(taken('ftir')).toEqual(['unknown.csv']);
  });

  it('asks what a picture shows', async () => {
    render(<Home />);
    drop(png('image.png'));
    fireEvent.click(await screen.findByRole('button', { name: 'Digitize a UV-Vis spectrum' }));
    await wentTo('/uvvis/image');
    expect(taken('digitize')).toEqual(['image.png']);
  });

  it('explains mixed kinds and keeps the others for later', async () => {
    const { unmount } = render(<Home />);
    drop(fixture('fixtures/xrd/single.ras'), fixture('fixtures-real/spectra/omnic_sample1.spa'));
    await screen.findByText(/not all of one kind/);
    fireEvent.click(screen.getByRole('button', { name: 'Open in XRD Analysis' }));
    await wentTo('/xrd');
    expect(taken('xrd')).toEqual(['single.ras']);
    unmount();
    // Back on the start page: the spectrum still waits.
    render(<Home />);
    expect(screen.getByText('omnic_sample1.spa', { selector: 'strong' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Remove/ }));
    expect(screen.queryByText('omnic_sample1.spa', { selector: 'strong' })).toBeNull();
  });

  it('offers several TGA runs together to Kinetics, or one at a time', async () => {
    render(<Home />);
    drop(tga('5.csv'), tga('10.csv'));
    await screen.findByText(/different heating rates/);
    expect(screen.getByRole('button', { name: 'Open in TGA: 10.csv' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open all in Kinetics' }));
    await wentTo('/thermal');
    expect(savedTechnique()).toBe('kinetics');
    expect(taken('kinetics')).toEqual(['5.csv', '10.csv']);
  });

  it('keeps a file no tool reads on the page and says why', async () => {
    render(<Home />);
    drop(file('notes.txt', 'Dear all'));
    await screen.findByRole('heading', { name: 'This file cannot be opened here' });
    expect(screen.getByText(/No table of numbers/)).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Open your files' })).queryByRole('button', {
        name: /^Open/,
      }),
    ).toBeNull();
  });
});

describe('dropping a saved session', () => {
  const pattern = (name: string) => ({ id: name, name }) as never;
  const holding = (name: string) => ({
    ...xrdStore.get(),
    data: { ...xrdStore.get().data, patterns: [pattern(name)] },
  });

  it('asks before it replaces an analysis, and keeps both when the answer is no', async () => {
    await xrdStore.ready;
    const session = { ...xrdStore.get(), step: 0, furthest: 1 };
    const saved = file('my.json', serialiseSession(session));
    xrdStore.set(holding('present.xy'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<Home />);
    drop(saved);
    await screen.findByText(/Not opened. The analysis you have now is unchanged/);
    expect(confirm.mock.calls[0]?.[0]).toContain('present.xy');
    expect(xrdStore.describe()?.names).toEqual(['present.xy']);
    expect(window.location.hash).toBe('#/');

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Open the session' }));
    await wentTo('/xrd');
    expect(xrdStore.describe()).toBeNull();
    expect(xrdStore.get().furthest).toBe(1);
  });

  it('says why a damaged session is not opened', async () => {
    render(<Home />);
    drop(file('bad.json', '{"app":"xrd-toolkit","kind":"ftir-session","version":1,'));
    await screen.findByText('Problem:');
    expect(window.location.hash).toBe('#/');
  });
});

describe('files dropped beside a drop zone', () => {
  const send = (type: string, types: string[]) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', {
      value: { types, files: [], dropEffect: 'copy' },
    });
    document.body.dispatchEvent(event);
    return event as DragEvent;
  };
  it('do not make the browser leave the page', async () => {
    // Preact lets go of the last test's start page a moment after it is gone.
    await waitFor(() => expect(send('drop', ['Files']).defaultPrevented).toBe(false));
    const stop = guardFileDrops();
    expect(send('dragover', ['Files']).dataTransfer?.dropEffect).toBe('none');
    expect(send('drop', ['Files']).defaultPrevented).toBe(true);
    // Dragged text still works, for example into a text field.
    expect(send('drop', ['text/plain']).defaultPrevented).toBe(false);
    stop();
    expect(send('drop', ['Files']).defaultPrevented).toBe(false);
  });
});

describe('a drop zone that has no room yet', () => {
  it('says which files wait and takes them once, when it can', () => {
    const onFiles = vi.fn();
    handOver('xrd', [file('a.xy', '1 1')]);
    handOver('ftir', [file('b.dpt', '1 1')]);
    handOver('xrd', [file('c.xy', '1 1')]);
    const zone = (disabled: boolean) => (
      <FileDrop formats="" onFiles={onFiles} target="xrd" disabled={disabled} />
    );
    const { rerender } = render(zone(true));
    expect(screen.getByText(/a\.xy, c\.xy are waiting/)).toBeTruthy();
    expect(onFiles).not.toHaveBeenCalled();
    rerender(zone(false));
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0]?.[0].map((f: File) => f.name)).toEqual(['a.xy', 'c.xy']);
    expect(waitingFor('ftir')).toEqual(['b.dpt']);
  });
});
