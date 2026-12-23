import { fireEvent, render, screen } from '@testing-library/preact';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ringPattern } from '../src/core/saed/synthetic';
import { brightnessOf } from '../src/modules/particles/display';
import { computeProfile, ringsOf } from '../src/modules/saed/analysis';
import { initialSaedData, type SaedData } from '../src/modules/saed/data';
import { ExportStep } from '../src/modules/saed/ExportStep';
import { RingsStep } from '../src/modules/saed/RingsStep';
import { saedSession } from '../src/modules/saed/session';

const SIZE = 400;
const CENTRE = { x: 201.4, y: 197.8 };

// One decoded image, a pattern stretched by 2 % along 35° (jsdom has no canvas).
const shared = vi.hoisted(() => ({
  image: {
    source: { width: 400, height: 400 },
    width: 400,
    height: 400,
    workScale: 1,
    format: 'png',
    notes: [],
  },
  gray: new Uint8Array(0) as Uint8Array,
}));
shared.gray = ringPattern({
  width: SIZE,
  height: SIZE,
  cx: CENTRE.x,
  cy: CENTRE.y,
  gPerPixel: 0.006,
  rings: [
    { d: 2.355, height: 120 },
    { d: 2.039, height: 60 },
    { d: 1.442, height: 45 },
    { d: 1.23, height: 50 },
  ],
  sigma: 1.6,
  background: 300,
  backgroundRadius: 15,
  noise: 3,
  seed: 3,
  distortion: { ratio: 1.02, azimuth: 35 },
});

vi.mock('../src/modules/particles/useImage', () => ({
  useImage: (info: unknown) =>
    info ? { status: 'ready', image: shared.image } : { status: 'none' },
  cacheImage: () => {},
  clearImageCache: () => {},
}));
vi.mock('../src/modules/particles/grayImage', () => ({
  grayOf: () => ({ gray: shared.gray, width: 400, height: 400 }),
}));

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const ready: SaedData = {
  ...initialSaedData,
  image: {
    id: 'img',
    name: 'rings.png',
    width: SIZE,
    height: SIZE,
    format: 'png',
    synthetic: true,
    notes: [],
    bytes: null,
    sha256: null,
  },
  centre: { ...CENTRE, method: 'typed' },
  calibration: { kind: 'pixel', perPixel: 0.06 },
};

const correction = { ratio: 1.02, azimuth: 35, ratioError: 0.0002, azimuthError: 0.3 };
const image = shared.image as unknown as Parameters<typeof computeProfile>[0];
const methods = () =>
  (document.querySelector('textarea.methods-text') as HTMLTextAreaElement).value;

describe('elliptical distortion in the Rings step', () => {
  it('is off until chosen, and is measured, applied and taken back', async () => {
    let data = ready;
    const update = (patch: Partial<SaedData>) => {
      data = { ...data, ...patch };
    };
    const view = render(<RingsStep data={data} update={update} />);
    await screen.findByText(/measurably elliptical/, {}, { timeout: 8000 });
    const box = () =>
      screen.getByRole('checkbox', { name: 'Correct elliptical distortion' }) as HTMLInputElement;
    expect(box().checked).toBe(false);
    expect(data.distortion ?? null).toBeNull();
    fireEvent.click(box());
    expect(data.distortion?.ratio).toBeCloseTo(1.02, 2);
    expect(data.distortion?.azimuth).toBeGreaterThan(33);
    expect(data.distortion?.azimuth).toBeLessThan(37);
    view.rerender(<RingsStep data={data} update={update} />);
    await screen.findByText(/round now/, {}, { timeout: 8000 });
    expect(box().checked).toBe(true);
    fireEvent.click(box());
    expect(data.distortion).toBeNull();
  }, 30_000);

  it('narrows the rings and leaves their mean radius', () => {
    const plain = ringsOf(ready, computeProfile(image, ready));
    const data = { ...ready, distortion: correction };
    const round = ringsOf(data, computeProfile(image, data));
    expect(round[0]?.radius).toBeCloseTo(1 / 2.355 / 0.006, 0);
    expect(Math.abs((round[0]?.radius ?? 0) - (plain[0]?.radius ?? 0))).toBeLessThan(0.3);
    expect(round[0]?.fwhm ?? 99).toBeLessThan((plain[0]?.fwhm ?? 0) - 0.1);
  });
});

describe('the methods text and saved sessions', () => {
  it('names the correction only when it is used', () => {
    const view = render(<ExportStep data={ready} update={() => {}} />);
    expect(methods()).not.toMatch(/elliptical/i);
    view.unmount();
    render(<ExportStep data={{ ...ready, distortion: correction }} update={() => {}} />);
    expect(methods()).toMatch(/1\.0200 ± 0\.0002/);
  });

  it('opens a session saved before the correction existed, with it off', () => {
    const old: Partial<SaedData> = { ...ready, profile: { ...ready.profile } };
    delete old.distortion;
    delete old.display;
    delete old.profile?.maskBeamStop;
    const parsed = saedSession.parse(
      saedSession.serialise({ step: 2, furthest: 2, data: old as SaedData }),
    );
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.state.data.distortion ?? null).toBeNull();
    expect(ringsOf(parsed.state.data, computeProfile(image, parsed.state.data)).length).toBe(4);
  });

  it('keeps the correction in a saved session', () => {
    const data = { ...ready, distortion: correction };
    const parsed = saedSession.parse(saedSession.serialise({ step: 2, furthest: 2, data }));
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.state.data.distortion).toEqual(correction);
  });
});

describe('brightness on screen', () => {
  it('changes no ring', () => {
    const radii = (display: 'normal' | 'logarithmic') => {
      const data: SaedData = { ...ready, display };
      return ringsOf(data, computeProfile(image, data)).map((r) => r.radius);
    };
    expect(radii('logarithmic')).toEqual(radii('normal'));
  });

  it('keeps black black and the order of the levels', () => {
    const levels = Float32Array.from({ length: 5000 }, (_, i) => i / 2);
    for (const mode of ['brighter', 'logarithmic'] as const) {
      const b = brightnessOf(mode, levels);
      expect(b(0)).toBe(0);
      expect(b(20)).toBeGreaterThan(20 / 255);
      expect(b(100)).toBeGreaterThan(b(50));
    }
    // An image deeper than 8 bits still shows differences above 255.
    const log = brightnessOf('logarithmic', levels);
    expect(log(2000)).toBeGreaterThan(log(1000));
    expect(log(2499)).toBeCloseTo(1, 2);
  });
});
