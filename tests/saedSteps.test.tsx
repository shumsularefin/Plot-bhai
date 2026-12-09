import { readFileSync } from 'node:fs';
import { fireEvent, render, screen } from '@testing-library/preact';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import scattering from '../data/reference/scattering-factors.json';
import { fccLines, ringPattern } from '../src/core/saed/synthetic';
import { phaseFromCif } from '../src/core/xrd/reference/fromCif';
import type { FormFactors } from '../src/core/xrd/reference/powder';
import { CalibrateStep } from '../src/modules/saed/CalibrateStep';
import { initialSaedData, type ImageInfo, type SaedData } from '../src/modules/saed/data';
import { ExportStep } from '../src/modules/saed/ExportStep';
import { CentreStep } from '../src/modules/saed/CentreStep';
import { PhasesStep } from '../src/modules/saed/PhasesStep';
import { RingsStep } from '../src/modules/saed/RingsStep';
import { saedSession } from '../src/modules/saed/session';
import { saedSteps } from '../src/modules/saed/steps';

const factors = (scattering as unknown as { factors: FormFactors }).factors;
const SIZE = 400;
const CENTRE = { x: 201.4, y: 197.8 };

// A synthetic gold pattern stands in for the decoded image (jsdom has no canvas).
const gray = ringPattern({
  width: SIZE,
  height: SIZE,
  cx: CENTRE.x,
  cy: CENTRE.y,
  gPerPixel: 0.006,
  rings: fccLines(4.07825, 'Au', factors, 0.9).map((l) => ({
    d: l.d,
    height: 1.2 * (l.intensity as number),
  })),
  sigma: 1.5,
  background: 300,
  backgroundRadius: 15,
  noise: 3,
  seed: 3,
});

vi.mock('../src/modules/particles/useImage', () => ({
  useImage: (info: ImageInfo | null) =>
    info
      ? {
          status: 'ready',
          image: {
            source: { width: info.width, height: info.height },
            width: info.width,
            height: info.height,
            workScale: 1,
            format: 'png',
            notes: [],
          },
        }
      : { status: 'none' },
  cacheImage: () => {},
  clearImageCache: () => {},
}));

vi.mock('../src/modules/particles/grayImage', () => ({
  grayOf: () => ({ gray, width: SIZE, height: SIZE }),
}));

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
  name: 'gold.png',
  width: SIZE,
  height: SIZE,
  format: 'png',
  synthetic: true,
  notes: [],
  bytes: null,
  sha256: null,
};

function gold() {
  const read = phaseFromCif(
    readFileSync('scripts/cif-cache/9008463.cif', 'utf8'),
    'COD 9008463.cif',
    factors,
    'cod-9008463',
  );
  if (!read.ok) throw new Error(read.error);
  return read.phase;
}

const ready: SaedData = {
  ...initialSaedData,
  image,
  centre: { ...CENTRE, method: 'typed' },
  calibration: { kind: 'pixel', perPixel: 0.06 },
};

describe('SAED wizard', () => {
  it('asks for a pattern and a centre before going on', () => {
    expect(saedSteps[0]?.validate?.(initialSaedData)).toMatch(/Load a pattern/);
    expect(saedSteps[1]?.validate?.({ ...initialSaedData, image })).toMatch(/centre/);
    expect(saedSteps[1]?.validate?.(ready)).toBeNull();
  });

  it('lists the gold rings with their d-spacings', () => {
    render(<RingsStep data={ready} update={() => {}} />);
    expect(screen.getByRole('heading', { name: /Rings \(\d+\)/ })).toBeTruthy();
    // (111) and (200) of gold: 2.3546 and 2.0391 Å, to 0.05 % (the halo filter moves them a little).
    expect(screen.getByText(/^2\.35[45]\d$/)).toBeTruthy();
    expect(screen.getByText(/^2\.03[89]\d$/)).toBeTruthy();
  });

  it('removes a ring and brings it back', () => {
    let data = ready;
    const update = (patch: Partial<SaedData>) => {
      data = { ...data, ...patch };
    };
    const view = render(<RingsStep data={data} update={update} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove ring 1' }));
    expect(data.removedRings).toHaveLength(1);
    view.rerender(<RingsStep data={data} update={update} />);
    expect(screen.queryByText(/^2\.35[45]\d$/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Bring back/ }));
    view.rerender(<RingsStep data={data} update={update} />);
    expect(screen.getByText(/^2\.35[45]\d$/)).toBeTruthy();
  });

  it('selects a ring, moves it out by half a pixel, and undoes the edits', () => {
    let data = ready;
    const update = (patch: Partial<SaedData>) => {
      data = { ...data, ...patch };
    };
    const view = render(<RingsStep data={data} update={update} />);
    fireEvent.click(screen.getByRole('button', { name: 'Select ring 1' }));
    view.rerender(<RingsStep data={data} update={update} />);
    const title = screen.getByRole('heading', { name: /Ring 1 selected: radius/ });
    const before = Number(/radius ([\d.]+) px/.exec(title.textContent ?? '')?.[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Move out →' }));
    expect(data.exactRings).toHaveLength(1);
    expect(data.exactRings?.[0]).toBeCloseTo(before + 0.5, 2);
    view.rerender(<RingsStep data={data} update={update} />);
    expect(screen.getByRole('heading', { name: /Ring 1 selected: radius/ }).textContent).toContain(
      (before + 0.5).toFixed(2),
    );
    expect(screen.getAllByText('placed by hand')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Undo all ring edits' }));
    expect(data.exactRings).toEqual([]);
    expect(data.removedRings).toEqual([]);
  });

  it('moves the centre with the arrow buttons', () => {
    let data = ready;
    const update = (patch: Partial<SaedData>) => {
      data = { ...data, ...patch };
    };
    render(<CentreStep data={data} update={update} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move the centre right' }));
    expect(data.centre?.x).toBeCloseTo(CENTRE.x + 0.5, 6);
    expect(data.centre?.y).toBeCloseTo(CENTRE.y, 6);
  });

  it('shows the electron wavelength for a camera-length calibration', () => {
    render(
      <CalibrateStep
        data={{
          ...ready,
          calibration: { kind: 'camera', cameraLengthMm: 500, kV: 200, pixelUm: 30 },
        }}
        update={() => {}}
      />,
    );
    expect(screen.getByText(/0\.02508 Å/)).toBeTruthy();
    expect(screen.getByText(/Camera constant λL = 12\.540 Å·mm/)).toBeTruthy();
  });

  it('matches every ring to gold and refines its cell', () => {
    const phase = gold();
    render(
      <PhasesStep data={{ ...ready, phases: [phase], shown: [phase.id] }} update={() => {}} />,
    );
    const row = screen.getByRole('checkbox', { name: 'Show Gold' }).closest('tr') as HTMLElement;
    expect(row.textContent).toMatch(/(\d+) of \1 \(100 %\)/);
    expect(screen.getByText(/Gold, cell from the rings:/).closest('p')?.textContent).toMatch(
      /a = 4\.07/,
    );
    expect(screen.getAllByText(/\(111\) 2\.3546/).length).toBeGreaterThan(0);
  });

  it('offers to correct a calibration 4 % off, and applies it', () => {
    const phase = gold();
    let data: SaedData = {
      ...ready,
      // The pattern was drawn at 0.06 1/nm per pixel; a scale 4 % too large makes every d 4 % small.
      calibration: { kind: 'pixel', perPixel: 0.06 * 1.04 },
      phases: [phase],
      shown: [phase.id],
    };
    const update = (patch: Partial<SaedData>) => {
      data = { ...data, ...patch };
    };
    const view = render(<PhasesStep data={data} update={update} />);
    expect(screen.getByText(/Gold fits much better with d scaled by 1\.04/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Correct the calibration with Gold' }));
    expect(data.calibrationCorrection?.factor).toBeCloseTo(1.04, 2);
    view.rerender(<PhasesStep data={data} update={update} />);
    const row = screen.getByRole('checkbox', { name: 'Show Gold' }).closest('tr') as HTMLElement;
    expect(row.textContent).toMatch(/(\d+) of \1 \(100 %\)/);
    expect(screen.getByRole('button', { name: 'Undo the correction' })).toBeTruthy();
  });

  it('writes a methods text from the settings used', () => {
    const phase = gold();
    render(
      <ExportStep data={{ ...ready, phases: [phase], shown: [phase.id] }} update={() => {}} />,
    );
    const text = (document.querySelector('textarea.methods-text') as HTMLTextAreaElement).value;
    expect(text).toMatch(/synthetic example pattern/);
    expect(text).toMatch(/0\.06 nm⁻¹ per pixel/);
    expect(text).toMatch(/Gold accounts for (\d+) of the \1 rings/);
    expect(text).toMatch(/Mott–Bethe/);
  });

  it('saves and reopens a session', () => {
    const phase = gold();
    const state = { step: 3, furthest: 4, data: { ...ready, phases: [phase], shown: [phase.id] } };
    const parsed = saedSession.parse(saedSession.serialise(state));
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.state.data.centre).toEqual(ready.centre);
    expect(parsed.state.data.phases[0]?.name).toBe('Gold');
  });
});
