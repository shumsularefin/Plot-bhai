import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import scattering from '../data/reference/scattering-factors.json';
import { phaseFromCif } from '../src/core/xrd/reference/fromCif';
import type { FormFactors } from '../src/core/xrd/reference/powder';
import { CalibrateStep } from '../src/modules/saed/CalibrateStep';
import { CentreStep } from '../src/modules/saed/CentreStep';
import {
  DEFAULT_SPOT_DATA,
  initialSaedData,
  migrateSaedData,
  type ImageInfo,
  type SaedData,
} from '../src/modules/saed/data';
import { spotExampleGray, SPOT_EXAMPLE_CENTRE } from '../src/modules/saed/example';
import { IndexStep } from '../src/modules/saed/IndexStep';
import { saedSession } from '../src/modules/saed/session';
import { SpotExportStep } from '../src/modules/saed/SpotExportStep';
import { spotSteps } from '../src/modules/saed/spotSteps';
import { SpotsStep } from '../src/modules/saed/SpotsStep';
import { saedSteps } from '../src/modules/saed/steps';
import { saedStore } from '../src/modules/saed/store';
import { saedPart } from '../src/modules/report/saedPart';
import type { StepContext } from '../src/ui/wizard/types';

const factors = (scattering as unknown as { factors: FormFactors }).factors;
const SIZE = 900;

function phase(cod: string) {
  const text = readFileSync(`scripts/cif-cache/${cod}.cif`, 'utf8');
  const read = phaseFromCif(text, `COD ${cod}.cif`, factors, `cod-${cod}`);
  if (!read.ok) throw new Error(read.error);
  return read.phase;
}
const silicon = phase('2104737');
const gold = phase('9008463');

// The spot example stands in for the decoded image (jsdom has no canvas).
const gray = spotExampleGray(silicon);

vi.mock('../src/modules/particles/useImage', () => ({
  useImage: (info: ImageInfo | null) =>
    info ? { status: 'ready', image: decoded } : { status: 'none' },
  cacheImage: () => {},
  clearImageCache: () => {},
}));
vi.mock('../src/modules/particles/grayImage', () => ({
  grayOf: () => ({ gray, width: SIZE, height: SIZE }),
}));
// One object, as the real cache returns, so the search runs once.
const decoded = {
  source: { width: SIZE, height: SIZE },
  width: SIZE,
  height: SIZE,
  workScale: 1,
  format: 'png',
  notes: [],
};

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const image: ImageInfo = {
  id: 'img',
  name: 'silicon.png',
  width: SIZE,
  height: SIZE,
  format: 'png',
  synthetic: true,
  notes: [],
  bytes: null,
  sha256: null,
};

const ready: SaedData = {
  ...initialSaedData,
  mode: 'spots',
  image,
  centre: { ...SPOT_EXAMPLE_CENTRE, method: 'typed' },
  calibration: { kind: 'pixel', perPixel: 0.027 },
  phases: [silicon],
  shown: [silicon.id],
};

/** Renders a step with live state and gives the state back. */
function show(Step: (context: StepContext<SaedData>) => preact.JSX.Element, start: SaedData) {
  const state = { data: start };
  function Host() {
    const [data, setData] = useState(start);
    state.data = data;
    return <Step data={data} update={(patch) => setData((d) => ({ ...d, ...patch }))} />;
  }
  render(<Host />);
  return state;
}

const spotCount = () =>
  Number(
    /\((\d+)\)/.exec(screen.getByRole('heading', { name: /^Spots \(/ }).textContent ?? '')?.[1],
  );

describe('SAED spot wizard', () => {
  it('has its steps at the same positions as the ring analysis', () => {
    expect(spotSteps.map((s) => s.tab ?? s.title)).toEqual([
      'Upload',
      'Centre',
      'Spots',
      'Calibrate',
      'Index',
      'Export',
    ]);
    expect(spotSteps.length).toBe(saedSteps.length);
  });

  it('lists the spots and their lattice, with the three strays off it', () => {
    show(SpotsStep, ready);
    const n = spotCount();
    expect(n).toBeGreaterThan(35);
    expect(
      screen.getByText(`${n - 3} of ${n} spots lie on one lattice`, { exact: false }),
    ).toBeTruthy();
    expect(screen.getAllByRole('cell', { name: 'no' })).toHaveLength(3);
  });

  it('removes a spot, brings it back, and adds one by its position', () => {
    const state = show(SpotsStep, ready);
    const n = spotCount();
    fireEvent.click(screen.getByRole('button', { name: 'Remove spot 1' }));
    expect(state.data.spots?.removed).toHaveLength(1);
    expect(spotCount()).toBe(n - 1);
    fireEvent.click(screen.getByRole('button', { name: 'Bring back 1 removed spot' }));
    expect(spotCount()).toBe(n);
    fireEvent.input(screen.getByLabelText('Add a spot at x (pixels)'), { target: { value: '80' } });
    fireEvent.input(screen.getByLabelText('and y (pixels)'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add this spot' }));
    expect(spotCount()).toBe(n + 1);
    expect(screen.getByRole('cell', { name: 'added by hand' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo all spot edits' }));
    expect(spotCount()).toBe(n);
  });

  it('indexes the example as silicon [011]', () => {
    show(IndexStep, ready);
    expect(screen.getByRole('heading', { name: /Best fit: Silicon, zone axis \[0/ })).toBeTruthy();
    const row = screen.getByRole('row', { name: /Show Silicon/ });
    expect(within(row).getByText('fits best')).toBeTruthy();
    expect(screen.getAllByRole('cell', { name: 'by double diffraction' }).length).toBeGreaterThan(
      1,
    );
    expect(screen.getAllByRole('cell', { name: 'not explained' })).toHaveLength(3);
  });

  it('offers to correct a scale that is 3 % off, and undoes it', () => {
    const state = show(IndexStep, { ...ready, calibration: { kind: 'pixel', perPixel: 0.02781 } });
    expect(screen.getByText(/measured distances are 3\.0 % larger/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Correct the calibration with Silicon' }));
    expect(state.data.calibrationCorrection?.factor).toBeCloseTo(1.03, 3);
    expect(screen.getByText(/every d is multiplied by 1\.030/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo the correction' }));
    expect(state.data.calibrationCorrection).toBeNull();
  });

  it('says what fits equally well without a calibration, and can take the implied scale', () => {
    const state = show(IndexStep, {
      ...ready,
      calibration: { kind: 'none' },
      phases: [silicon, gold],
      shown: [silicon.id, gold.id],
    });
    expect(screen.getAllByRole('radio').length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole('radio', { name: /Show Silicon \[0/ }));
    expect(screen.getByText(/implies 0\.02700 1\/nm per\s+pixel/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use this as the calibration' }));
    expect(state.data.calibration).toMatchObject({ kind: 'pixel' });
    expect((state.data.calibration as { perPixel: number }).perPixel).toBeCloseTo(0.027, 4);
  });

  it('says when no zone fits', () => {
    show(IndexStep, { ...ready, phases: [gold], shown: [gold.id] });
    expect(screen.getByText(/No zone axis fits/)).toBeTruthy();
  });

  it('speaks of spots in the shared steps', () => {
    show(CentreStep, ready);
    expect(screen.queryByRole('button', { name: 'Click points on one ring' })).toBeNull();
    show(CalibrateStep, {
      ...ready,
      calibration: { kind: 'ring', radiusPx: null, d: 3.1356, label: '' },
    });
    expect(screen.getByRole('radio', { name: 'A spot of known spacing' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Spot'), {
      target: {
        value: (screen.getByRole('option', { name: /^Spot 1,/ }) as HTMLOptionElement).value,
      },
    });
    expect(screen.getByText(/^0\.0270\d* 1\/nm per pixel/)).toBeTruthy();
  });

  it('writes a methods text that names the example as synthetic', () => {
    show(SpotExportStep, ready);
    const text = (screen.getByRole('textbox') as HTMLTextAreaElement).value;
    expect(text).toContain('synthetic example pattern');
    expect(text).toContain('Silicon (Si, COD 2104737)');
    expect(text).toMatch(/along the zone axis \[0/);
  });

  it('keeps the zone axis, its misfit and its ambiguities for the sample report', async () => {
    const say = (data: SaedData) => JSON.stringify(saedPart(data, null));
    expect(say(ready)).toContain('Open the Index step');
    saedStore.set((s) => ({ ...s, data: ready }));
    show(IndexStep, ready);
    await waitFor(() => expect(saedStore.get().data.spotSummary).toBeTruthy());
    const { data } = saedStore.get();
    const text = say(data);
    expect(text).toMatch(/Zone axis \[0.*\] of Silicon \(Si, COD 2104737\)/);
    expect(text).toContain('mean misfit');
    expect(text).toContain('turn by 180°');
    expect(text).toContain('3 spots are not explained');
    expect(text).toContain('synthetic example pattern');
    // A changed setting makes the saved result out of date.
    expect(say({ ...data, calibration: { kind: 'none' } })).toContain('Open the Index step');
  });

  it('saves and reopens a session, and opens an old one as rings', () => {
    const kept: SaedData = {
      ...ready,
      spots: { ...DEFAULT_SPOT_DATA, removed: [{ x: 1, y: 2 }], solution: 'x 0 1 1' },
    };
    const parsed = saedSession.parse(saedSession.serialise({ step: 4, furthest: 4, data: kept }));
    expect(parsed.ok && parsed.state.data).toEqual(kept);
    const old: Partial<SaedData> = { ...ready };
    delete old.mode;
    delete old.spots;
    const opened = migrateSaedData({ step: 0, furthest: 0, data: old }, 1);
    expect(opened?.data.mode).toBe('rings');
    expect(opened?.data.spots).toEqual(initialSaedData.spots);
  });
});
