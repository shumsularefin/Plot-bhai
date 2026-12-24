/*
 * Phase identification (search/match) of a powder pattern against the identification library.
 *
 * The whole profile is used, not only a peak list, so overlapped lines still count. For one phase
 * with lines k at 2θ_k and relative intensities I_k (strongest = 100):
 *
 *  1. Lines are moved by a zero shift δ and an isotropic cell strain ε (Bragg's law at d(1 + ε)):
 *     x_k = 2θ_k(ε) + δ. The shift covers zero and sample-height errors, the strain a solid
 *     solution or a cell measured on another sample.
 *  2. The observed height at x_k is o_k = max_x y(x) · exp(−(x − x_k)² / 2τ²): the profile near the
 *     line, worth less the further it is from the expected position (τ is the tolerance).
 *  3. The scale s is a weighted low median of o_k / I_k. Another phase can only add intensity to a
 *     line, and preferred orientation raises some lines and lowers others, so a middle value is
 *     used and not a least-squares fit.
 *  4. Agreement A = Σ w_k min(1, o_k / (s I_k)) / Σ w_k with w_k = √I_k, over the lines that should
 *     stand above the noise. A missing strong line therefore costs most. A is corrected for the
 *     agreement A₀ that lines at random positions would reach in this pattern.
 *  5. Explained part E = the share of the line heights not yet explained that the phase accounts for.
 *  6. Figure of merit FoM = 100 · A_c^2.5 · E^0.35 · penalties for shift, strain and few lines.
 *
 * The exponents and tolerances are my own choices, tuned on simulated patterns that are not part
 * of the validation set (docs/validation.md). The scheme follows the published ideas of profile
 * search/match and of subtracting accepted phases before searching again: Altomare et al., QUALX2.0,
 * J. Appl. Cryst. 48 (2015) 598; Hanawalt, Rinn & Frevel, Ind. Eng. Chem. Anal. Ed. 10 (1938) 457.
 * The figure of merit ranks candidates; it is not a probability.
 */
import { detectPeaks, type DetectedPeak } from '../peaks/detect.ts';
import { localNoise } from '../peaks/noise.ts';
import { kAlpha2Position } from '../process/kAlpha2.ts';
import { linesAt, type LibraryPhase, type LineAt } from './library.ts';

export interface ElementFilter {
  /** Every one of these elements must be in the phase. */
  must: string[];
  /** None of these elements may be in the phase. */
  not: string[];
  /** When not empty, the phase may contain only these (and the must) elements. */
  only: string[];
}

export const NO_FILTER: ElementFilter = { must: [], not: [], only: [] };

export interface IdentifyOptions {
  /** Wavelength of the pattern (Kα1), Å. */
  wavelength: number;
  /** Wavelength for which the library's intensities are stored, Å. */
  storedWavelength: number;
  /** Kα2 still in the data: its wavelength (Å) and intensity relative to Kα1. */
  kAlpha2: { wavelength: number; ratio: number } | null;
  /** Largest zero shift tried, degrees 2θ. */
  maxShiftDeg: number;
  /** Largest cell strain tried, percent of the cell edges. */
  maxStrainPercent: number;
  /** Position tolerance τ, degrees 2θ; null uses the peak width of the pattern. */
  toleranceDeg: number | null;
  filter: ElementFilter;
}

export const DEFAULT_IDENTIFY = {
  maxShiftDeg: 0.3,
  maxStrainPercent: 0.6,
  toleranceDeg: null,
  filter: NO_FILTER,
} as const;

/** True when the elements of a phase satisfy the filter. */
export function passesFilter(elements: readonly string[], filter: ElementFilter): boolean {
  const { must, not, only } = filter;
  if (must.some((e) => !elements.includes(e))) return false;
  if (elements.some((e) => not.includes(e))) return false;
  return only.length === 0 || elements.every((e) => only.includes(e) || must.includes(e));
}

/** A phase placed on the pattern. */
export interface Placement {
  /** Zero shift, degrees 2θ. */
  shift: number;
  /** Cell strain, percent. */
  strain: number;
  /** Counts per percent of relative intensity. */
  scale: number;
}

export interface PlacedLine {
  /** Expected position with shift and strain, degrees 2θ. */
  twoTheta: number;
  hkl: [number, number, number];
  /** Relative intensity, strongest = 100. */
  intensity: number;
  /** Observed over expected height at the line (1 = as calculated), or null below the noise. */
  ratio: number | null;
}

export type Strength = 'strong' | 'fair' | 'weak';

export interface PhaseMatch extends Placement {
  phase: LibraryPhase;
  /** Figure of merit, 0 to 100. */
  fom: number;
  /** Agreement of the lines, 0 to 1 (chance not removed). */
  agreement: number;
  /** Share of the unexplained peak height this phase accounts for, 0 to 1. */
  explained: number;
  /** Expected lines above the noise, and how many of them are there. */
  expected: number;
  found: number;
  strength: Strength;
  lines: PlacedLine[];
  /** COD IDs of listed phases with practically the same calculated lines. */
  alike: number[];
}

/** The pattern prepared for searching. */
export interface PreparedPattern {
  x: Float64Array;
  /** Background-free intensity, negative values set to 0. */
  y: Float64Array;
  /** Smoothed noise level. */
  noise: Float64Array;
  peaks: DetectedPeak[];
  /** Typical peak width, degrees. */
  fwhm: number;
}

/** Smallest peak, as a percentage of the strongest, that the search tries to explain. */
const PROMINENCE_PERCENT = 1.5;
/** Fewer peaks than this cannot identify a phase. */
export const MIN_PEAKS = 2;

/** Peaks, noise and typical width of a background-free profile (x in degrees 2θ, increasing). */
export function preparePattern(
  x: Float64Array,
  intensity: Float64Array,
  kAlpha2: { wavelength: number; ratio: number } | null,
  wavelength: number,
): PreparedPattern {
  const y = Float64Array.from(intensity, (v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const noise = localNoise(intensity);
  const found = detectPeaks(x, y, {
    prominencePercent: PROMINENCE_PERCENT,
    minSeparationDeg: 0.08,
    minSnr: 6,
    minWidthSteps: 2,
  });
  const strongest = [...found].sort((a, b) => b.height - a.height).slice(0, 12);
  const widths = strongest.map((p) => p.width).sort((a, b) => a - b);
  const fwhm = widths.length > 0 ? (widths[widths.length >> 1] as number) : 0.2;
  // A Kα2 peak is part of its Kα1 peak, not a line to explain.
  const peaks = kAlpha2
    ? found.filter(
        (p) =>
          !found.some((q) => {
            const second = kAlpha2Position(q.center, wavelength, kAlpha2.wavelength);
            return (
              second - q.center > 0.04 &&
              Math.abs(second - p.center) < 0.04 &&
              p.height < 0.85 * q.height
            );
          }),
      )
    : found;
  return { x, y, noise, peaks, fwhm };
}

/** Index of the point nearest to t on an increasing axis. */
function nearestIndex(x: Float64Array, t: number): number {
  let lo = 0;
  let hi = x.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((x[mid] as number) <= t) lo = mid;
    else hi = mid;
  }
  return t - (x[lo] as number) <= (x[hi] as number) - t ? lo : hi;
}

/** A curve on an even grid, for fast lookup by position. */
interface Grid {
  start: number;
  step: number;
  values: Float64Array;
}

const at = (g: Grid, t: number) => g.values[Math.round((t - g.start) / g.step)] ?? 0;

/** o(t) = max_x y(x) exp(−(x − t)² / 2τ²) on an even grid (step 2 of the header). */
function reachGrid(x: Float64Array, y: Float64Array, tau: number): Grid {
  const start = x[0] as number;
  const end = x[x.length - 1] as number;
  const step = Math.max(0.005, Math.min(0.02, tau / 4));
  const n = Math.floor((end - start) / step) + 1;
  // The profile on the grid first (largest point of each cell, linear in between).
  const even = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = start + i * step;
    while (j + 1 < x.length && (x[j + 1] as number) < t) j++;
    const x0 = x[j] as number;
    const x1 = x[Math.min(j + 1, x.length - 1)] as number;
    const y0 = y[j] as number;
    const y1 = y[Math.min(j + 1, x.length - 1)] as number;
    even[i] = x1 > x0 ? y0 + ((y1 - y0) * (t - x0)) / (x1 - x0) : y0;
  }
  const reach = Math.ceil((2.5 * tau) / step);
  const weight = Float64Array.from({ length: reach + 1 }, (_, k) =>
    Math.exp(-((k * step) ** 2) / (2 * tau * tau)),
  );
  const values = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let best = 0;
    for (let k = -reach; k <= reach; k++) {
      const v = even[i + k];
      if (v === undefined) continue;
      const w = v * (weight[Math.abs(k)] as number);
      if (w > best) best = w;
    }
    values[i] = best;
  }
  return { start, step, values };
}

/** Position of a line after shift (degrees) and strain (percent): Bragg's law at d(1 + ε). */
function placed(twoTheta: number, shift: number, strain: number): number {
  if (strain === 0) return twoTheta + shift;
  const s = Math.sin((twoTheta * Math.PI) / 360) / (1 + strain / 100);
  return (Math.asin(Math.min(s, 1)) * 360) / Math.PI + shift;
}

/** Lines closer than this many τ are seen as one line and their intensities are added. */
function mergeLines(lines: readonly LineAt[], tau: number): LineAt[] {
  const out: LineAt[] = [];
  for (const line of lines) {
    const last = out.at(-1);
    if (last && line.twoTheta - last.twoTheta < tau) {
      const sum = last.intensity + line.intensity;
      last.twoTheta = (last.twoTheta * last.intensity + line.twoTheta * line.intensity) / sum;
      if (line.intensity > last.intensity) last.line = line.line;
      last.intensity = sum;
    } else out.push({ ...line });
  }
  const max = out.reduce((m, l) => Math.max(m, l.intensity), 0);
  return out.map((l) => ({ ...l, intensity: (100 * l.intensity) / max }));
}

/** What is left to explain, as lookup curves. */
interface Target {
  /** All intensity. */
  total: Grid;
  /** Intensity no accepted phase explains; the same as total when nothing is accepted. */
  open: Grid;
  noise: Grid;
  /** Average of min(1, o / level) over the pattern, for the chance agreement, by level. */
  chance: (level: number) => number;
  /** Heights of the open peaks, with their positions. */
  openPeaks: { x: number; height: number }[];
  /** Sum of the heights of all peaks. */
  allHeight: number;
  range: [number, number];
  tau: number;
}

interface Score {
  placement: Placement;
  agreement: number;
  corrected: number;
  explained: number;
  expected: number;
  found: number;
  /** Lines found on peaks no accepted phase explains, and their share of all lines found. */
  fresh: number;
  freshShare: number;
  /** Newly explained height as a share of all peak heights of the pattern. */
  part: number;
}

/**
 * A line counts as new evidence when at least this share of the intensity there is unexplained.
 * Preferred orientation can double a line of an accepted phase, which leaves half of it open.
 */
const FRESH = 0.65;

/** Share of the weights below the middle value used for the scale: a low median. */
const SCALE_QUANTILE = 0.45;

function scoreAt(
  lines: readonly LineAt[],
  shift: number,
  strain: number,
  target: Target,
  ratios: { r: number; w: number }[],
): Score | null {
  const { total, open, noise, range } = target;
  ratios.length = 0;
  let weights = 0;
  const xs: number[] = [];
  for (const line of lines) {
    const x = placed(line.twoTheta, shift, strain);
    xs.push(x);
    if (x < range[0] || x > range[1]) continue;
    const all = at(total, x);
    const left = at(open, x);
    // A line an accepted phase already covers says little about this phase's amount.
    const covered = all > 0 && left < 0.5 * all;
    const w = Math.sqrt(line.intensity) * (covered ? 0.15 : 1);
    ratios.push({ r: left / line.intensity, w });
    weights += w;
  }
  if (ratios.length === 0) return null;
  ratios.sort((a, b) => a.r - b.r);
  let sum = 0;
  let scale = 0;
  for (const { r, w } of ratios) {
    sum += w;
    scale = r;
    if (sum >= SCALE_QUANTILE * weights) break;
  }
  // A phase whose middle line is at the noise is judged on its strongest lines instead.
  let strongestVisible = 0;
  for (let k = 0; k < lines.length; k++) {
    const x = xs[k] as number;
    if (x < range[0] || x > range[1]) continue;
    const line = lines[k] as LineAt;
    if (line.intensity > 60) strongestVisible = Math.max(strongestVisible, at(open, x) / 100);
  }
  scale = Math.max(scale, 0.25 * strongestVisible);
  if (!(scale > 0)) return null;

  let agree = 0;
  let chance = 0;
  let sumW = 0;
  let expected = 0;
  let found = 0;
  let takes = 0;
  let fresh = 0;
  let freshW = 0;
  let foundW = 0;
  for (let k = 0; k < lines.length; k++) {
    const x = xs[k] as number;
    if (x < range[0] || x > range[1]) continue;
    const line = lines[k] as LineAt;
    const height = scale * line.intensity;
    if (height < 4 * at(noise, x)) continue;
    const w = Math.sqrt(line.intensity);
    const part = Math.min(1, at(total, x) / height);
    agree += w * part;
    chance += w * target.chance(height);
    sumW += w;
    expected++;
    if (part > 0.35) {
      found++;
      foundW += w;
      if (at(open, x) >= FRESH * at(total, x)) {
        fresh++;
        freshW += w;
      }
    }
    takes += Math.min(height * 1.25, at(open, x));
  }
  if (sumW === 0) return null;
  const agreement = agree / sumW;
  const random = Math.min(chance / sumW, 0.95);
  let openHeight = 0;
  for (const p of target.openPeaks) openHeight += p.height;
  return {
    placement: { shift, strain, scale },
    agreement,
    corrected: Math.max(0, (agreement - random) / (1 - random)),
    explained: openHeight > 0 ? Math.min(1, takes / openHeight) : 0,
    expected,
    found,
    fresh,
    freshShare: foundW > 0 ? freshW / foundW : 0,
    part: Math.min(1, takes / target.allHeight),
  };
}

/** The figure of merit of the header, 0 to 100. */
function figureOfMerit(s: Score, publications: number, options: IdentifyOptions): number {
  const { shift, strain } = s.placement;
  const position =
    Math.exp(-0.5 * (strain / Math.max(options.maxStrainPercent, 0.3)) ** 2) *
    Math.exp(-0.25 * (shift / Math.max(options.maxShiftDeg, 0.1)) ** 2);
  const evidence = 1 - Math.exp(-s.found / 1.6);
  // Of two phases that fit equally well, the more often published one is listed first.
  const common = 1 + 0.02 * Math.min(Math.log2(Math.max(publications, 1)), 4);
  return Math.min(
    100,
    (100 * s.corrected ** 2.5 * s.explained ** 0.35 * position * evidence * common) / 1.08,
  );
}

/**
 * Besides fitting, a phase must explain peaks that the accepted phases leave open, and enough of
 * them: what texture and peak shape leave behind is about 2 % of the peak heights and can look like
 * a phase, so a true phase below about 5 % is at best called fair.
 */
function strengthOf(s: Score): Strength {
  const { corrected, found, fresh, freshShare, part } = s;
  if (corrected >= 0.8 && found >= 4 && fresh >= 3 && freshShare >= 0.5 && part >= 0.04)
    return 'strong';
  if (corrected >= 0.6 && found >= 3 && fresh >= 2 && freshShare >= 0.3 && part >= 0.02)
    return 'fair';
  return 'weak';
}

function targetOf(pattern: PreparedPattern, open: Float64Array, tau: number): Target {
  const { x, y, noise } = pattern;
  const total = reachGrid(x, y, tau);
  const openGrid = open === y ? total : reachGrid(x, open, tau);
  const noiseGrid: Grid = { ...total, values: new Float64Array(total.values.length) };
  for (let i = 0; i < noiseGrid.values.length; i++)
    noiseGrid.values[i] = noise[nearestIndex(x, total.start + i * total.step)] as number;
  const sorted = [...total.values].sort((a, b) => a - b);
  const sums = [0];
  for (const v of sorted) sums.push((sums.at(-1) as number) + v);
  const chance = (level: number) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((sorted[mid] as number) < level) lo = mid + 1;
      else hi = mid;
    }
    return ((sums[lo] as number) / level + (sorted.length - lo)) / sorted.length;
  };
  const openPeaks = pattern.peaks.flatMap((p) => {
    const height = open[p.index] as number;
    return height > 0.3 * p.height ? [{ x: p.center, height }] : [];
  });
  return {
    total,
    open: openGrid,
    noise: noiseGrid,
    chance,
    openPeaks,
    allHeight: pattern.peaks.reduce((sum, p) => sum + p.height, 0),
    range: [x[0] as number, x[x.length - 1] as number],
    tau,
  };
}

const steps = (max: number, n: number) =>
  max > 0 ? Array.from({ length: 2 * n + 1 }, (_, k) => ((k - n) * max) / n) : [0];

/** Tolerance τ used when the user sets none: from the peak width, within sensible limits. */
export const automaticTolerance = (fwhm: number) => Math.min(0.2, Math.max(0.05, 0.45 * fwhm));

function bestPlacement(
  phase: LibraryPhase,
  target: Target,
  options: IdentifyOptions,
  fine: boolean,
  start?: Placement,
): { score: Score; fom: number; lines: LineAt[] } | null {
  const lines = mergeLines(
    linesAt(phase.lines, options.wavelength, options.storedWavelength),
    target.tau,
  );
  const inside = lines.filter(
    (l) => l.twoTheta > target.range[0] + 0.05 && l.twoTheta < target.range[1] - 0.05,
  );
  const max = inside.reduce((m, l) => Math.max(m, l.intensity), 0);
  // The strongest line in range must be a real line of the phase, not one of its weak ones.
  if (max < 15) return null;
  const used = inside.filter((l) => l.intensity >= Math.max(3, max * 0.03));
  let best: { score: Score; fom: number } | null = null;
  const buffer: { r: number; w: number }[] = [];
  const attempt = (shift: number, strain: number) => {
    const score = scoreAt(used, shift, strain, target, buffer);
    if (!score) return;
    const fom = figureOfMerit(score, phase.publications, options);
    if (!best || fom > best.fom) best = { score, fom };
  };
  if (!fine || !start) {
    const n = Math.max(1, Math.ceil(options.maxShiftDeg / Math.max(0.03, target.tau * 0.6)));
    for (const shift of steps(options.maxShiftDeg, n))
      for (const strain of steps(options.maxStrainPercent, options.maxStrainPercent > 1 ? 8 : 4))
        attempt(shift, strain);
  } else {
    attempt(start.shift, start.strain);
    let ds = Math.max(0.03, target.tau * 0.6) / 2;
    let de = options.maxStrainPercent / 8;
    let centre = { shift: start.shift, strain: start.strain };
    for (let round = 0; round < 4; round++) {
      for (const a of [-1, 0, 1])
        for (const b of [-1, 0, 1]) {
          const shift = Math.max(
            -options.maxShiftDeg,
            Math.min(options.maxShiftDeg, centre.shift + a * ds),
          );
          const strain = Math.max(
            -options.maxStrainPercent,
            Math.min(options.maxStrainPercent, centre.strain + b * de),
          );
          attempt(shift, strain);
        }
      const now = best as { score: Score } | null;
      if (now) centre = now.score.placement;
      ds /= 2;
      de /= 2;
    }
  }
  return best ? { ...(best as { score: Score; fom: number }), lines: used } : null;
}

/** How alike two phases' calculated lines are at their placements: cosine of √I, 0 to 1. */
function likeness(a: PhaseMatch, b: PhaseMatch, tau: number): number {
  let cross = 0;
  let aa = 0;
  let bb = 0;
  for (const l of a.lines) aa += l.intensity;
  for (const l of b.lines) bb += l.intensity;
  for (const l of a.lines) {
    let best = 0;
    for (const m of b.lines) {
      const near = Math.exp(-((l.twoTheta - m.twoTheta) ** 2) / (2 * tau * tau));
      best = Math.max(best, near * Math.sqrt(l.intensity * m.intensity));
    }
    cross += best;
  }
  return cross / Math.sqrt(aa * bb);
}

/** Likeness above which two phases cannot be told apart by their lines. */
const ALIKE = 0.93;

export interface IdentifyResult {
  matches: PhaseMatch[];
  /** Phases that passed the element filter. */
  searched: number;
  /** Peaks of the pattern used by the search. */
  peaks: number;
  /** Peaks (degrees 2θ) that no accepted phase explains. */
  open: number[];
  toleranceDeg: number;
}

/**
 * Ranks the library phases against the pattern. `explained` is the calculated intensity of the
 * phases accepted so far (explainedBy), or null at the start.
 */
export function identify(
  pattern: PreparedPattern,
  library: readonly LibraryPhase[],
  options: IdentifyOptions,
  explained: Float64Array | null = null,
  exclude: ReadonlySet<number> = new Set(),
  onProgress: (fraction: number) => void = () => {},
  keep = 25,
): IdentifyResult {
  const tau = options.toleranceDeg ?? automaticTolerance(pattern.fwhm);
  const open = explained
    ? pattern.y.map((v, i) => {
        const left = v - (explained[i] as number);
        // Where an accepted phase gives most of the intensity, the rest is within its error.
        return left > 0.35 * v ? left : 0;
      })
    : pattern.y;
  const target = targetOf(pattern, open, tau);
  const candidates = library.filter(
    (p) => !exclude.has(p.codId) && passesFilter(p.elements, options.filter),
  );
  const result: IdentifyResult = {
    matches: [],
    searched: candidates.length,
    peaks: pattern.peaks.length,
    open: target.openPeaks.map((p) => p.x),
    toleranceDeg: tau,
  };
  if (target.openPeaks.length === 0) return result;

  const first: { phase: LibraryPhase; fom: number; placement: Placement }[] = [];
  candidates.forEach((phase, i) => {
    if (i % 50 === 0) onProgress((0.9 * i) / candidates.length);
    const best = bestPlacement(phase, target, options, false);
    if (best) first.push({ phase, fom: best.fom, placement: best.score.placement });
  });
  first.sort((a, b) => b.fom - a.fom);
  const matches: PhaseMatch[] = [];
  for (const { phase, placement } of first.slice(0, 3 * keep)) {
    const best = bestPlacement(phase, target, options, true, placement);
    if (!best) continue;
    const { score } = best;
    matches.push({
      phase,
      ...score.placement,
      fom: best.fom,
      agreement: score.agreement,
      explained: score.explained,
      expected: score.expected,
      found: score.found,
      strength: strengthOf(score),
      lines: best.lines.map((l) => {
        const x = placed(l.twoTheta, score.placement.shift, score.placement.strain);
        const height = score.placement.scale * l.intensity;
        return {
          twoTheta: x,
          hkl: l.line.hkl,
          intensity: l.intensity,
          ratio: height < 4 * at(target.noise, x) ? null : at(target.total, x) / height,
        };
      }),
      alike: [],
    });
  }
  matches.sort((a, b) => b.fom - a.fom);
  result.matches = matches.slice(0, keep);
  for (const m of result.matches)
    m.alike = result.matches
      .filter((o) => o !== m && o.fom > 0.75 * m.fom && likeness(m, o, tau) > ALIKE)
      .map((o) => o.phase.codId);
  onProgress(1);
  return result;
}
