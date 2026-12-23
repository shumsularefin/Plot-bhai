// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { energyFromWavelength } from '../src/core/uvvis/conversions';
import { featurelessFit, noEdgeReason, returnAbove } from '../src/core/uvvis/edge';
import { importSpectraFile } from '../src/core/uvvis/import';
import {
  blankAbsorbance,
  directGapAbsorbance,
  directGapReflectance,
  seededNoise,
} from '../src/core/uvvis/synthetic';
import type { Spectrum } from '../src/core/uvvis/types';
import { cleanAll, fitMessages, resultRows } from '../src/modules/uvvis/analysis';
import { analyseBandGap } from '../src/modules/uvvis/bandGap';
import {
  DEFAULT_BAND_GAP,
  exampleSpectra,
  initialUvvisData,
  type BandGapChoice,
  type UvvisData,
} from '../src/modules/uvvis/data';
import { DEFAULT_CLEANING } from '../src/core/uvvis/process';
import { methodsText } from '../src/modules/uvvis/methodsText';
import { uvvisRecord } from '../src/modules/uvvis/record';

/** A band gap is given only where the spectrum has an absorption edge (src/core/uvvis/edge.ts). */

const grid = { startNm: 250, endNm: 800, stepNm: 1 };
const wavelength = Float64Array.from({ length: 551 }, (_, i) => 250 + i);
const absorbance = { kind: 'absorbance', scale: 'percent' } as const;
const analyse = (values: Float64Array, choice: Partial<BandGapChoice> = {}) =>
  analyseBandGap(
    absorbance,
    { wavelengthNm: wavelength, values },
    { ...DEFAULT_BAND_GAP, ...choice },
  );
const curve = (f: (nm: number, eV: number) => number, sd = 0, seed = 1) => {
  const noise = sd > 0 ? seededNoise(seed, sd) : () => 0;
  return wavelength.map((nm) => f(nm, energyFromWavelength(nm)) + noise());
};
/** A band, Gaussian in photon energy. */
const band = (centre: number, width: number) => (_: number, eV: number) =>
  0.02 + 0.8 * Math.exp(-((eV - centre) ** 2) / (2 * width ** 2));

describe('spectra without an absorption edge get no band gap', () => {
  const cases: [string, Float64Array, 'featureless' | 'band'][] = [
    ['a constant level', curve(() => 0.05), 'featureless'],
    ['a level with noise', curve(() => 0.05, 0.002), 'featureless'],
    ['noise around zero', curve(() => 0, 0.001, 7), 'featureless'],
    [
      'a level rounded to 0.001',
      curve(() => 0.05, 0.0005).map((v) => Math.round(v * 1e3) / 1e3),
      'featureless',
    ],
    [
      'a sloping blank',
      blankAbsorbance({ ...grid, offset: 0.05, slopePerNm: 0.0002 }).values,
      'featureless',
    ],
    ['a sloping blank with noise', curve((nm) => 0.16 - 0.0002 * nm, 0.002, 3), 'featureless'],
    ['Rayleigh scattering', curve((nm) => 0.02 + 0.3 * (300 / nm) ** 4), 'featureless'],
    [
      'scattering with noise',
      curve((nm) => 0.02 + 0.3 * (300 / nm) ** 2.3, 0.003, 5),
      'featureless',
    ],
    ['a dye band', curve(band(2.4, 0.15), 0.002, 2), 'band'],
    ['a broad plasmon band', curve(band(2.9, 0.3), 0.002, 4), 'band'],
  ];
  it.each(cases)('%s', (_, values, reason) => {
    const a = analyse(values);
    expect(a.noEdge).toBe(reason);
    expect(a.fit).toBeNull();
    expect(a.comparison.every((c) => c.fit === null)).toBe(true);
    expect(fitMessages(a)[0]?.text).toContain('No band gap is given');
  });

  it('keeps the answer for 200 noisy copies of a sloping blank, smoothed or not', () => {
    let wrong = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const raw = curve((nm) => 0.16 - 0.0002 * nm, 0.002, seed);
      const smooth = raw.map((_, i) => {
        const w = raw.slice(Math.max(0, i - 5), i + 6);
        return w.reduce((p, q) => p + q, 0) / w.length;
      });
      const e = wavelength.map(energyFromWavelength);
      for (const s of [raw, smooth]) if (noEdgeReason(e, s, null) !== 'featureless') wrong++;
    }
    expect(wrong).toBe(0);
  });
});

describe('spectra with an edge keep their band gap', () => {
  const edge = (bandGapEv: number, baseline = 0, noiseSd = 0.004) =>
    directGapAbsorbance({ ...grid, bandGapEv, baseline, noiseSeed: 21, noiseSd }).values;

  it.each([2.0, 2.4, 2.8, 3.2, 3.6, 4.0, 4.4])('direct edge at %s eV', (eg) => {
    const a = analyse(edge(eg));
    expect(a.noEdge).toBeNull();
    expect(Math.abs((a.fit?.egEv as number) - eg)).toBeLessThan(0.03);
  });

  // An indirect gap rises slowly from its onset, so a smooth law follows it far more closely.
  const indirect = (eg: number, sd: number, seed: number) => {
    const alpha = curve((_, eV) => (eV > eg ? (eV - eg) ** 2 / eV : 0));
    const top = Math.max(...alpha);
    const noise = seededNoise(seed, sd);
    return alpha.map((v) => 0.05 + (1.5 * v) / top + noise());
  };
  it.each([1.8, 2.2, 2.6, 3.0, 3.4])('indirect edge at %s eV, also in noise', (eg) => {
    const e = wavelength.map(energyFromWavelength);
    for (const sd of [0.0005, 0.005, 0.02])
      for (let seed = 1; seed <= 20; seed++)
        expect(noEdgeReason(e, indirect(eg, sd, seed), null)).toBeNull();
  });

  it('an indirect edge below the measured range counts as none', () => {
    // 800 nm is 1.55 eV: the sample absorbs everywhere, and no background was measured.
    expect(analyse(indirect(1.2, 0.002, 1)).noEdge).toBe('featureless');
  });

  it('an edge on the sloping blank, on scattering and next to a dye band', () => {
    const own = edge(3.2);
    const add = (f: (nm: number, eV: number) => number) => {
      const extra = curve(f);
      return own.map((v, i) => v + (extra[i] as number));
    };
    for (const values of [
      add((nm) => 0.25 - 0.0002 * nm),
      add((nm) => 0.02 + 0.1 * (300 / nm) ** 4),
      add((nm, eV) => 0.2 * band(2.2, 0.1)(nm, eV)),
    ])
      expect(analyse(values).noEdge).toBeNull();
  });

  it('diffuse reflectance', () => {
    const r = directGapReflectance({ ...grid, bandGapEv: 3.2, noiseSeed: 12, noiseSd: 0.05 });
    const a = analyseBandGap({ kind: 'reflectance', scale: 'percent' }, r, DEFAULT_BAND_GAP);
    expect(a.noEdge).toBeNull();
    expect(Math.abs((a.fit?.egEv as number) - 3.2)).toBeLessThan(0.03);
  });

  const dir = new URL('./fixtures-real/uvvis/', import.meta.url);
  it.each(readdirSync(dir).filter((f) => f.endsWith('.csv')))('the measured file %s', (name) => {
    const file = importSpectraFile(name, new Uint8Array(readFileSync(new URL(name, dir))));
    if (!file.ok) throw new Error(file.error);
    const s = file.spectra[0] as (typeof file.spectra)[number];
    const a = analyseBandGap({ kind: 'reflectance', scale: 'percent' }, s, DEFAULT_BAND_GAP);
    expect(a.noEdge).toBeNull();
    expect(a.fit).not.toBeNull();
    // Far from the limits (0.002 and 0.25).
    const f = featurelessFit(a.signal.energyEv, a.signal.signal);
    expect(f?.unexplained).toBeGreaterThan(0.05);
    expect(
      returnAbove(a.signal.energyEv, a.signal.signal, a.region?.[0] as number),
    ).toBeGreaterThan(0.5);
  });
});

describe('in the module', () => {
  const spectra = exampleSpectra();
  const data: UvvisData = { ...initialUvvisData, spectra };
  const [sample, blank, powder] = spectra as [Spectrum, Spectrum, Spectrum];

  it('the example blank has no band gap in the table, the methods text or the record', async () => {
    const rows = resultRows(data);
    const by = (s: Spectrum) => rows.find((r) => r.spectrum.id === s.id);
    expect(by(blank)?.analysis.fit).toBeNull();
    expect(by(blank)?.edgeNm).toBeNull();
    expect(by(sample)?.analysis.fit).not.toBeNull();
    expect(by(powder)?.analysis.fit?.egEv).toBeCloseTo(3.2, 1);
    const text = methodsText(data, rows);
    expect(text).not.toContain('for all spectra');
    expect(text).toContain(
      'No band gap is given for Example blank (synthetic), which shows no absorption edge.',
    );
    expect(JSON.stringify(await uvvisRecord(data))).toContain('No band gap: no absorption edge');
  });

  it('a region set by hand is used, with a warning', () => {
    const [clean] = cleanAll([blank], {});
    const a = analyseBandGap(absorbance, clean as NonNullable<typeof clean>, {
      ...DEFAULT_BAND_GAP,
      regions: { 'direct-allowed': [3, 4] },
    });
    expect(a.fit).not.toBeNull();
    expect(a.noEdge).toBe('featureless');
    expect(fitMessages(a)[0]?.text).toContain('only from the region you set');
  });

  it('a spectrum used as the blank of another has none, whatever its shape', () => {
    const cleaning = {
      [sample.id]: { ...DEFAULT_CLEANING, blank: { enabled: true, blankId: powder.id } },
    };
    const row = resultRows({ ...data, cleaning }).find((r) => r.spectrum.id === powder.id);
    expect(row?.analysis.noEdge).toBe('blank');
    expect(row?.analysis.fit).toBeNull();
  });
});
