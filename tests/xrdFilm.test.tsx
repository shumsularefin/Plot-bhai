import { render, screen } from '@testing-library/preact';
import { beforeAll, describe, expect, it } from 'vitest';
import { fitFilm } from '../src/core/xrd/film/fit';
import {
  currentFit,
  epitaxyOf,
  filmModel,
  firstEstimates,
  fitKey,
  fittedLayers,
  rockingResult,
  setupProblem,
  thetaOf,
  xrrCurve,
} from '../src/modules/xrd/film/analysis';
import { initialFilmData, type FilmData } from '../src/modules/xrd/film/data';
import { EXAMPLE_ROCKING, EXAMPLE_XRR, exampleData } from '../src/modules/xrd/film/example';
import { FilmResultsStep } from '../src/modules/xrd/film/ResultsStep';
import { filmSession } from '../src/modules/xrd/film/session';
import { FilmSetupStep } from '../src/modules/xrd/film/SetupStep';

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function fitted(data: FilmData): FilmData {
  const curve = xrrCurve(data);
  const model = filmModel(data);
  if (!curve || !model.ok) throw new Error('no model');
  const fit = fitFilm(
    curve.theta.slice(curve.fromIndex, curve.toIndex),
    curve.intensity.slice(curve.fromIndex, curve.toIndex),
    model.model,
    { starts: 2, generations: 60 },
  );
  if (!fit) throw new Error('no fit');
  return { ...data, xrr: { ...data.xrr, result: { key: fitKey(data), fit } } };
}

describe('thin film wizard: reflectivity', () => {
  const example = exampleData('xrr');
  const done = fitted(example);

  it('finds the fringe thickness of the example', () => {
    const t = firstEstimates(example)?.fringes?.peaks[0]?.thickness ?? 0;
    expect(Math.abs(t / 10 - EXAMPLE_XRR.thickness)).toBeLessThan(2);
  });

  it('recovers the example film', () => {
    const fit = currentFit(done);
    if (!fit) throw new Error('fit is out of date');
    const film = fittedLayers(done, fit)[0];
    const near = (q: { value: number; sigma: number } | null | undefined, truth: number) => {
      if (!q) throw new Error('missing');
      expect(Math.abs(q.value - truth)).toBeLessThan(4 * q.sigma);
      expect(q.sigma).toBeLessThan(0.05 * truth);
    };
    near(film?.thickness, EXAMPLE_XRR.thickness);
    near(film?.density, EXAMPLE_XRR.density);
    near(film?.roughness, EXAMPLE_XRR.roughness);
  });

  it('shows the result and drops a fit made with other settings', () => {
    render(<FilmResultsStep data={done} update={() => {}} />);
    expect(screen.getAllByRole('note')[0]?.textContent).toContain('TiO2');
    const text = (screen.getByLabelText('Methods paragraph') as HTMLTextAreaElement).value;
    expect(text).toContain('Parratt');
    expect(text).toContain('synthetic example data');
    const changed = { ...done, xrr: { ...done.xrr, beamWidth: 0.2 } };
    expect(currentFit(changed)).toBeNull();
    expect(setupProblem(changed)).toContain('Fit');
  });

  it('saves and reads back a session', () => {
    const back = filmSession.parse(filmSession.serialise({ step: 2, furthest: 2, data: done }));
    if (!back.ok) throw new Error(back.reason);
    expect(currentFit(back.state.data)?.rms).toBe(done.xrr.result?.fit.rms);
  });

  it('refuses a model it cannot calculate', () => {
    const set = (patch: Partial<FilmData['xrr']['substrate']>) =>
      filmModel({
        ...example,
        xrr: { ...example.xrr, substrate: { ...example.xrr.substrate, ...patch } },
      });
    expect(set({ formula: 'Qq' }).ok).toBe(false);
    expect(set({ density: null }).ok).toBe(false);
    expect(filmModel(initialFilmData).ok).toBe(false);
  });

  it('reads the curve as 2θ, θ or q', () => {
    const scan = example.xrr.scan;
    if (!scan) throw new Error('no scan');
    const theta = thetaOf(scan, '2theta', 1.5406);
    const q = theta.map((t) => (4 * Math.PI * Math.sin((t * Math.PI) / 180)) / 1.5406);
    const back = thetaOf({ ...scan, twoTheta: q }, 'q', 1.5406);
    expect(back[100]).toBeCloseTo(theta[100] as number, 10);
  });
});

describe('thin film wizard: rocking curves and epitaxy', () => {
  it('finds the widths of the example and the dislocation density', () => {
    const { rocking } = exampleData('rocking');
    const [tilt, twist] = rocking.scans.map((s) => rockingResult(s, rocking));
    expect(Math.abs((tilt?.fwhm ?? 0) - EXAMPLE_ROCKING.tilt)).toBeLessThan(0.002);
    expect(Math.abs((twist?.fwhm ?? 0) - EXAMPLE_ROCKING.twist)).toBeLessThan(0.002);
    // By hand: b² = 0.075² − 0.01² in degrees, then b²/(4.35 · (5.185e-8 cm)²).
    const beta2 = (0.075 ** 2 - 0.01 ** 2) * (Math.PI / 180) ** 2;
    const byHand = beta2 / (4.35 * 5.185e-8 ** 2);
    expect((tilt?.density?.density ?? 0) / byHand).toBeCloseTo(1, 1);
  });

  it('refuses a scan that holds no peak', () => {
    const { rocking } = exampleData('rocking');
    const scan = rocking.scans[0];
    if (!scan) throw new Error('no scan');
    const flat = {
      ...scan.pattern,
      intensity: scan.pattern.intensity.map((_v, i) => 100 + (i % 7)),
    };
    expect(rockingResult({ ...scan, pattern: flat }, rocking).problem).not.toBeNull();
  });

  it('gives the relaxation of the example, and limits without the asymmetric peak', () => {
    const data = exampleData('epitaxy');
    const full = epitaxyOf(data);
    if (!full?.ok) throw new Error('no result');
    expect(full.result.relaxation as number).toBeCloseTo(0.35, 2);
    const half = {
      ...data,
      epitaxy: { ...data.epitaxy, asymmetric: { h: null, k: null, l: null, twoTheta: null } },
    };
    const limits = epitaxyOf(half);
    if (!limits?.ok) throw new Error('no result');
    expect(limits.result.relaxation).toBeNull();
    render(<FilmResultsStep data={half} update={() => {}} />);
    expect(screen.getAllByText(/the strain is not known/).length).toBeGreaterThan(0);
  });

  it('renders the settings of each method', () => {
    for (const method of ['xrr', 'rocking', 'epitaxy'] as const) {
      const { unmount } = render(<FilmSetupStep data={exampleData(method)} update={() => {}} />);
      expect(
        screen.queryAllByRole('textbox').length + screen.queryAllByRole('spinbutton').length,
      ).toBeGreaterThan(1);
      unmount();
    }
  });
});
