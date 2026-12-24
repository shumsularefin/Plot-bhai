import { fireEvent, render, screen } from '@testing-library/preact';
import { beforeAll, describe, expect, it } from 'vitest';
import { readScans, tiltOf } from '../src/core/xrd/parsers/scans';
import { stressFromTilts } from '../src/core/xrd/stress/sin2psi';
import {
  fitTilts,
  parseTiltTable,
  stressOf,
  tiltsProblem,
} from '../src/modules/xrd/stress/analysis';
import { initialStressData, type StressData } from '../src/modules/xrd/stress/data';
import { EXAMPLE_STRESS, exampleTilts } from '../src/modules/xrd/stress/example';
import { StressResultsStep } from '../src/modules/xrd/stress/ResultsStep';
import { stressSession } from '../src/modules/xrd/stress/session';
import { TiltsStep } from '../src/modules/xrd/stress/TiltsStep';

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const example: StressData = {
  ...initialStressData,
  tilts: exampleTilts(),
  constants: {
    ...initialStressData.constants,
    by: 'typed',
    s1: EXAMPLE_STRESS.s1,
    halfS2: EXAMPLE_STRESS.halfS2,
  },
};
const constants = { s1: -1.3, halfS2: 5.8 };
const point = (psiDeg: number, d: number, dSigma: number | null = 2e-5) => ({ psiDeg, d, dSigma });
const s2 = (psi: number) => Math.sin((psi * Math.PI) / 180) ** 2;

describe('residual stress wizard', () => {
  it('recovers the stress of the example from the raw patterns', () => {
    const outcome = stressOf(example, fitTilts(example.tilts, example));
    if (!outcome.ok) throw new Error(outcome.error);
    const r = outcome.result;
    expect(Math.abs(r.normal - EXAMPLE_STRESS.normal)).toBeLessThan(3 * r.normalSigma);
    expect(Math.abs((r.shear as number) - EXAMPLE_STRESS.shear)).toBeLessThan(
      3 * (r.shearSigma as number),
    );
    expect(r.normalSigma).toBeLessThan(15);
    expect(Math.abs(r.d0Biaxial - EXAMPLE_STRESS.d0)).toBeLessThan(5e-5);
    expect(r.reducedChi2 as number).toBeLessThan(3);
  });

  it('shows the result and writes the methods text', () => {
    render(<StressResultsStep data={example} update={() => {}} />);
    expect(screen.getAllByRole('note')[0]?.textContent).toContain('compressive');
    const text = (screen.getByLabelText('Methods paragraph') as HTMLTextAreaElement).value;
    expect(text).toContain('sin²ψ');
    expect(text).toContain('synthetic example data');
  });

  it('refuses too few or too similar tilts', () => {
    const few = stressFromTilts([point(0, 1.17), point(45, 1.171)], constants, null);
    expect(few.ok).toBe(false);
    const narrow = stressFromTilts(
      [0, 5, 8, 12, 15].map((p) => point(p, 1.17 + 1e-3 * s2(p))),
      constants,
      null,
    );
    expect(narrow.ok).toBe(false);
  });

  it('warns about curvature and about oscillation, and leaves shear out for one side', () => {
    const psi = [0, 10, 18, 27, 33, 39, 45, 51];
    const text = (points: ReturnType<typeof point>[]) => {
      const o = stressFromTilts(points, constants, null);
      if (!o.ok) throw new Error(o.error);
      expect(o.result.shear).toBeNull();
      return o.result.messages.map((m) => m.text).join(' ');
    };
    const line = (p: number) => 1.17 + 2e-3 * s2(p);
    expect(text(psi.map((p) => point(p, line(p))))).not.toMatch(/curve away|Oscillation/);
    expect(text(psi.map((p) => point(p, line(p) + 3e-3 * s2(p) ** 2)))).toContain('curve away');
    expect(text(psi.map((p, i) => point(p, line(p) + (i % 2 ? 2e-4 : -2e-4))))).toContain(
      'Oscillation',
    );
  });

  it('reads typed rows and refuses damaged ones', () => {
    expect(parseTiltTable('psi 2theta\n0, 156.1, 0.02\n-20 156.2')).toEqual([
      { psi: 0, twoTheta: 156.1, sigma: 0.02 },
      { psi: -20, twoTheta: 156.2, sigma: null },
    ]);
    expect(parseTiltTable('0, abc')).toBeNull();
    expect(parseTiltTable('95, 156')).toBeNull();
    expect(tiltsProblem(initialStressData)).toContain('Load the patterns');
  });

  it('reports a tilt without a peak instead of guessing', () => {
    const [first] = exampleTilts();
    const pattern = first?.pattern;
    if (!first || !pattern) throw new Error('no example');
    const flat = {
      ...first,
      pattern: { ...pattern, intensity: pattern.intensity.map((_, i) => 100 + (i % 3)) },
    };
    expect(fitTilts([flat], example)[0]?.problem).toBeTruthy();
  });

  it('takes every scan and ψ from an XRDML and a RAS file', () => {
    const list = Array.from({ length: 20 }, (_, i) => 100 + i).join(' ');
    const scan = (axes: string) =>
      `<scan scanAxis="Gonio" status="Completed"><dataPoints><positions axis="2Theta" unit="deg"><startPosition>150</startPosition><endPosition>160</endPosition></positions>${axes}<intensities unit="counts">${list}</intensities></dataPoints></scan>`;
    const psi = (v: number) =>
      `<positions axis="Psi" unit="deg"><commonPosition>${v}</commonPosition></positions>`;
    const xml = `<xrdMeasurements><xrdMeasurement><kAlpha1 unit="Angstrom">2.2897</kAlpha1>${scan(psi(0))}${scan(psi(30.5))}</xrdMeasurement></xrdMeasurements>`;
    const read = readScans('stress.xrdml', new TextEncoder().encode(xml));
    if (!read?.ok) throw new Error('not read');
    expect(read.scans.map((s) => tiltOf(s)?.psiDeg)).toEqual([0, 30.5]);
    expect(read.scans[1]?.pattern.twoTheta).toHaveLength(20);
    expect(read.scans[1]?.pattern.wavelengthFromFileA).toBe(2.2897);

    const omega = `<positions axis="Omega" unit="deg"><startPosition>95</startPosition><endPosition>100</endPosition></positions>`;
    const tilted = readScans(
      'w.xrdml',
      new TextEncoder().encode(`<xrdMeasurement>${scan(omega)}</xrdMeasurement>`),
    );
    if (!tilted?.ok) throw new Error('not read');
    expect(tiltOf(tilted.scans[0] as never)).toEqual({ psiDeg: 20, mode: 'omega' });

    const data = Array.from({ length: 20 }, (_, i) => `${150 + i / 2} ${100 + i} 1`).join('\n');
    const ras = `*RAS_DATA_START\n${[0, 25].map((v) => `*RAS_HEADER_START\n*MEAS_COND_AXIS_NAME_INTERNAL-3 "Chi"\n*MEAS_COND_AXIS_POSITION-3 "${v}"\n*MEAS_SCAN_AXIS_X_INTERNAL "TwoThetaTheta"\n*RAS_HEADER_END\n*RAS_INT_START\n${data}\n*RAS_INT_END`).join('\n')}\n*RAS_DATA_END`;
    const rigaku = readScans('stress.ras', new TextEncoder().encode(ras));
    if (!rigaku?.ok) throw new Error('not read');
    expect(rigaku.scans.map((s) => tiltOf(s)?.psiDeg)).toEqual([0, 25]);
  });

  it('keeps the session file and loads the example with a click', () => {
    const text = stressSession.serialise({ step: 3, furthest: 3, data: example });
    const back = stressSession.parse(text);
    if (!back.ok) throw new Error(back.reason);
    expect(back.state.data.tilts[0]?.pattern?.intensity).toEqual(
      example.tilts[0]?.pattern?.intensity,
    );
    let data = initialStressData;
    render(<TiltsStep data={data} update={(p) => (data = { ...data, ...p })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try with example data' }));
    expect(tiltsProblem(data)).toBeNull();
  });
});
