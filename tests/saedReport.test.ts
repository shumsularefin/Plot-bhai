import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import scattering from '../data/reference/scattering-factors.json';
import { compareSpacings, samePhase } from '../src/core/saed/xrdCheck';
import { phaseFromCif } from '../src/core/xrd/reference/fromCif';
import type { FormFactors } from '../src/core/xrd/reference/powder';
import { ANODES } from '../src/core/xrd/radiation';
import type { RegionFit } from '../src/core/xrd/peaks/fit';
import { saedPart, saedResults, SAED_TOOL } from '../src/modules/report/saedPart';
import { saedXrdChecks } from '../src/modules/report/saedXrd';
import { phaseLines, scaleOf, type Profile, type Ring } from '../src/modules/saed/analysis';
import {
  initialSaedData,
  migrateSaedData,
  type RingSummary,
  type SaedData,
} from '../src/modules/saed/data';
import { saedSession } from '../src/modules/saed/session';
import { summariseRings } from '../src/modules/saed/summary';
import { DEFAULT_PEAK_STATE, initialXrdData, type XrdData } from '../src/modules/xrd/data';
import { sampleReportHtml, sampleReportMarkdown } from '../src/ui/report/sampleReport';
import { examplePhase } from './examplePhase';

const factors = (scattering as unknown as { factors: FormFactors }).factors;
const zno = examplePhase();
const read = phaseFromCif(
  readFileSync('scripts/cif-cache/9008463.cif', 'utf8'),
  'COD 9008463.cif',
  factors,
  'cod-9008463',
);
if (!read.ok) throw new Error(read.error);
const gold = read.phase;

/** A calibrated SAED analysis without an image whose rings are the phase's first lines, d × factor. */
function analysis(phase = zno, factor = 1, extra: Partial<SaedData> = {}): SaedData {
  const data: SaedData = {
    ...initialSaedData,
    image: {
      id: 'x',
      name: 'ring pattern.dm3',
      width: 1000,
      height: 1000,
      format: 'dm3',
      synthetic: false,
      notes: [],
      bytes: 1,
      sha256: 'abc',
    },
    centre: { x: 500, y: 500, method: 'auto' },
    calibration: { kind: 'pixel', perPixel: 0.02 },
    phases: [phase],
    shown: [phase.id],
    ...extra,
  };
  const scale = scaleOf(data) as NonNullable<ReturnType<typeof scaleOf>>;
  // Lines at least 2.5 % apart, so that each ring has one line within the 2 % tolerance.
  const lines = phaseLines(phase).lines.filter(
    (l, i, all) => l.d > 1.2 && all.every((m, j) => j === i || Math.abs(m.d - l.d) > 0.045 * l.d),
  );
  const rings: Ring[] = lines.map((l, i) => ({
    n: i + 1,
    radius: scale.toRadius(1 / (l.d * factor)),
    height: 10,
    fwhm: 5,
    source: 'auto',
  }));
  const r = Float64Array.from({ length: 500 }, (_, i) => 20 + i);
  const net = r.map((x) =>
    rings.reduce((s, ring) => s + 10 * Math.exp(-(((x - ring.radius) / 3) ** 2)), 0),
  );
  const profile: Profile = { r, value: net, background: new Float64Array(r.length), net };
  return { ...data, ringSummary: summariseRings(data, profile, rings) };
}

/** An XRD session with fitted peaks exactly at the phase's strongest Cu Kα1 lines. */
function powder(phase = zno): XrdData {
  const lambda = ANODES.Cu.kAlpha1;
  const regions = phase.peaks
    .filter((p) => p.i > 5 && lambda / (2 * p.d) < 0.7)
    .map((p): RegionFit => {
      const center = (2 * Math.asin(lambda / (2 * p.d)) * 180) / Math.PI;
      return {
        start: center - 1,
        end: center + 1,
        background: { intercept: 0, slope: 0, pivot: center },
        peaks: [
          {
            height: p.i,
            center,
            fwhm: 0.2,
            eta: 0.5,
            sigma: { height: 1, center: 0.002, fwhm: 0.002, eta: 0 },
            area: 1,
            areaSigma: 0,
            breadth: 1,
            breadthSigma: 0,
            messages: [],
          },
        ],
        rSquared: 1,
        reducedChiSquared: 1,
        noiseSd: 1,
        uncertaintiesOk: true,
        converged: true,
        iterations: 1,
        messages: [],
      };
    });
  return {
    ...initialXrdData,
    patterns: [
      {
        id: 'p',
        name: 'powder.xy',
        source: 'xy',
        twoTheta: new Float64Array(),
        intensity: new Float64Array(),
        intensityUnit: 'counts',
        unitOrigin: 'assumed',
        synthetic: false,
        notes: [],
      } as unknown as XrdData['patterns'][number],
    ],
    peaks: { p: { ...DEFAULT_PEAK_STATE, fit: { regions, inputKey: 'k' } } },
    material: {
      ...initialXrdData.material,
      candidates: [phase.id],
      phaseIds: [phase.id],
      userPhases: [phase],
    },
  };
}

describe('SAED part of the sample report', () => {
  it('lists the rings with d, hkl and deviation, the calibration and the cell, without the image', () => {
    const data = analysis(zno, 1.005);
    const part = saedPart(data, saedResults(data));
    if (!part) throw new Error('no part');
    expect(part.tool).toBe(SAED_TOOL);
    expect(part.missing).toEqual([]);
    const rings = part.results[0];
    expect(rings?.table?.header[1]).toBe('d measured (Å)');
    expect(rings?.table?.rows.length).toBeGreaterThan(3);
    for (const row of rings?.table?.rows ?? [])
      expect(row[2]).toMatch(/^\(.+\) \d\.\d{3}, \+0\.5 %$/);
    const text = part.results.flatMap((r) => r.lines).join('\n');
    expect(text).toContain('0.02 nm⁻¹ per pixel');
    expect(text).toContain('usually good to about 1 to 2 %');
    expect(part.methods).toContain('SAED');
    expect(part.figure?.svg).toContain('<svg');
    // The profile and the rings survive the session file.
    const session = saedSession.parse(saedSession.serialise({ step: 5, furthest: 5, data }));
    if (!session.ok) throw new Error(session.reason);
    expect(saedPart(session.state.data, saedResults(session.state.data))).toEqual(part);
  });

  it('says what is missing instead of showing stale or uncalibrated numbers', () => {
    const say = (data: SaedData) => {
      const part = saedPart(data, saedResults(data));
      return { missing: part?.missing?.join(' ') ?? '', results: part?.results ?? [] };
    };
    expect(saedPart(initialSaedData, null)).toBeNull();
    const data = analysis();
    expect(say({ ...data, centre: null }).missing).toContain('centre');
    // A session from before the rings were saved, and one whose settings changed since.
    const old = migrateSaedData(
      { step: 5, furthest: 5, data: { ...data, ringSummary: undefined } },
      1,
    );
    expect(say(old?.data as SaedData).missing).toContain('Export step');
    const changed = say({ ...data, removedRings: [100] });
    expect(changed.missing).toContain('a setting changed');
    expect(changed.results).toEqual([]);
    const uncalibrated = say({ ...data, calibration: { kind: 'none' } });
    expect(uncalibrated.missing).toContain('not calibrated');
    expect(uncalibrated.results[0]?.table?.header).toEqual(['Ring', 'Radius (pixels)']);
    expect(say({ ...data, shown: [] }).missing).toContain('No candidate phase');
  });

  it('says when an elliptical distortion was corrected or a beam stop left out, and only then', () => {
    const plain = saedPart(analysis(), saedResults(analysis()));
    expect(JSON.stringify(plain)).not.toMatch(/elliptical|beam stop was left out/);
    const distortion = { ratio: 1.0203, ratioError: 0.0004, azimuth: 34.8, azimuthError: 0.6 };
    const base = analysis(zno, 1, { distortion });
    const data = {
      ...base,
      ringSummary: { ...(base.ringSummary as RingSummary), beamStop: true },
    };
    const part = saedPart(data, saedResults(data));
    expect(part?.results[0]?.lines?.join(' ')).toContain('1.0203 ± 0.0004');
    expect(part?.methods).toContain('1.0203 ± 0.0004');
    expect(part?.methods).toContain('beam stop was left out');
    // Switched off after the rings were saved: they are out of date.
    expect(saedResults({ ...data, distortion: null })).toBeNull();
  });

  it('does not report rings saved by the version that found one beside the beam stop', () => {
    const data = analysis();
    const summary = data.ringSummary as RingSummary;
    const key = JSON.stringify((JSON.parse(summary.key) as unknown[]).slice(1, -1));
    const old = { ...data, ringSummary: { ...summary, key } };
    expect(saedResults(old)).toBeNull();
    expect(saedPart(old, null)?.missing?.join(' ')).toContain('Export step');
  });

  it('reports nothing for a kind of pattern it does not know', () => {
    const other = { ...analysis(), mode: 'other' } as unknown as SaedData;
    expect(saedResults(other)).toBeNull();
    expect(saedPart(other, null)).toBeNull();
    const rings = { ...analysis(), mode: 'rings' } as SaedData;
    expect(saedPart(rings, saedResults(rings))?.results.length).toBeGreaterThan(0);
  });

  it('warns that a corrected calibration is no independent evidence', () => {
    const data = analysis(zno, 1, { calibrationCorrection: { factor: 1.03, phase: zno.name } });
    const text = JSON.stringify(saedPart(data, saedResults(data)));
    expect(text).toContain('multiplied by 1.030');
    expect(text).toContain('not independent evidence');
  });

  it('is written to the Markdown and the printable HTML, with the example mark', () => {
    const data = analysis();
    const marked = { ...data, image: data.image && { ...data.image, synthetic: true } };
    const part = saedPart(marked, saedResults(marked));
    if (!part) throw new Error('no part');
    const checks = [{ title: 'SAED and XRD', lines: ['a < b'] }];
    const md = sampleReportMarkdown('S', [part], 'now', checks);
    expect(md).toContain('| Ring | d measured (Å) |');
    expect(md).toContain('Warning: SAED ring patterns used generated example data');
    expect(md).toContain('## Checks between techniques\n\n### SAED and XRD\n\n- a < b');
    const html = sampleReportHtml('S <1>', [part], 'now', checks);
    expect(html).toContain('Sample report: S &lt;1&gt;');
    expect(html).toContain('used generated example data');
    expect(html).toContain('<li>a &lt; b</li>');
    expect(html).toContain('<figure><svg');
    expect(html).not.toContain('<?xml');
  });
});

describe('SAED against XRD', () => {
  const check = (saed: SaedData, xrd: XrdData, phases = [zno]) =>
    saedXrdChecks(saed, saedResults(saed), xrd, phases);

  it('finds the calibration error as the mean difference of the d-spacings', () => {
    const [good] = check(analysis(zno, 1.01), powder());
    expect(good?.title).toContain('by both');
    expect(good?.lines[0]).toMatch(
      /\+1\.0 % on average \(largest 1\.0 %, standard deviation 0\.0 %\)/,
    );
    expect(good?.lines[0]).toContain('agree within the 2 % tolerance');
    expect(good?.lines[1]).toMatch(/^a = .+ from SAED and .+ from XRD \(\+1\.0 %/);
    expect(good?.lines.join(' ')).toContain('does not prove the phase');
  });

  it('does not call a corrected calibration an agreement', () => {
    const [tied] = check(
      analysis(zno, 1, { calibrationCorrection: { factor: 1.02, phase: zno.name } }),
      powder(),
    );
    expect(tied?.lines.join(' ')).toContain('this agreement was built in');
  });

  it('names the phases when the techniques share none, without calling it a contradiction', () => {
    const [none] = check(analysis(gold), powder());
    expect(none?.title).toContain('no phase in common');
    expect(none?.lines[0]).toContain('no contradiction');
  });

  it('stays silent when either technique has no phase', () => {
    expect(check({ ...analysis(), shown: [] }, powder())).toEqual([]);
    expect(check(analysis(), initialXrdData)).toEqual([]);
    expect(saedXrdChecks(analysis(), null, powder(), [zno])).toEqual([]);
  });

  it('recognises the same structure from another source, and only that', () => {
    const other = { ...zno, id: 'cif-1', codId: null, formula: 'O2 Zn2' };
    expect(samePhase(zno, other)).toBe(true);
    expect(samePhase(zno, { ...other, formula: 'ZnS' })).toBe(false);
    expect(samePhase(zno, { ...other, cell: { ...zno.cell, c: zno.cell.c * 1.1 } })).toBe(false);
    expect(samePhase(zno, { ...other, spaceGroup: { hm: 'P1', number: 1 } })).toBe(false);
    expect(samePhase(zno, gold)).toBe(false);
  });

  it('pairs lines by hkl only', () => {
    const result = compareSpacings(
      [
        { d: 2.02, hkl: [[1, 0, 0]] },
        { d: 1.0, hkl: [[2, 0, 0]] },
      ],
      [{ d: 2.0, hkl: [[1, 0, 0]] }],
    );
    expect(result?.common).toHaveLength(1);
    expect(result?.mean).toBeCloseTo(1, 10);
    expect(result?.sd).toBeNull();
    expect(compareSpacings([{ d: 1, hkl: [[1, 1, 1]] }], [])).toBeNull();
  });
});
