import { levenbergMarquardt } from '../../math/levenbergMarquardt';
import type { Cell, Crystal, FormFactors } from '../reference/powder';
import {
  cellFromParameters,
  cellParameterNames,
  parametersFromCell,
  type CellKind,
} from '../rietveld/cell';
import {
  bareG,
  envelope,
  limitRange,
  listPairs,
  MAX_PAIRS,
  pairEstimate,
  rangeKernel,
  rippleMargin,
} from './calc';
import { interpolate } from './reduce';

/** Settings and starting values of a small-box fit. */
export interface PdfModel {
  factors: FormFactors;
  crystal: Crystal;
  kind: CellKind;
  scale: number;
  qdamp: number;
  delta2: number;
  /** Diameter of spherical particles, Å, or null for a large crystal. */
  diameter: number | null;
  /** Å², per element; null takes the values of the CIF. */
  u: Record<string, number> | null;
  /** What is refined besides the scale. */
  refine: { cell: boolean; u: boolean; qdamp: boolean; delta2: boolean; diameter: boolean };
  qmin: number;
  qmax: number;
  lorch: boolean;
  /** Fitted distances, Å. */
  rmin: number;
  rmax: number;
}

export interface PdfParameter {
  /** 'scale', 'qdamp', 'delta2', 'diameter', a cell parameter, or 'U Ni'. */
  name: string;
  value: number;
  /** 0 when held, NaN when it ended on a limit. */
  sigma: number;
  atBound: boolean;
}

export interface PdfFit {
  parameters: PdfParameter[];
  cell: Cell;
  r: Float64Array;
  observed: Float64Array;
  calculated: Float64Array;
  /** √(Σ(obs − calc)²/Σ obs²). */
  rw: number;
  covarianceOk: boolean;
  /** Independent data, (rmax − rmin)·Qmax/π, against the refined parameters. */
  independent: number;
  refined: number;
}

const STEP = 0.02;
/** Used when a CIF gives no displacement parameter, Å². */
const DEFAULT_U = 0.005;

/** Mean U of each element in the CIF, or the default. */
export function startingU(crystal: Crystal): Record<string, number> {
  const out: Record<string, number> = {};
  for (const element of new Set(crystal.atoms.map((a) => a.element))) {
    const known = crystal.atoms.filter((a) => a.element === element && (a.uIso ?? 0) > 0);
    out[element] = known.length
      ? known.reduce((sum, a) => sum + (a.uIso ?? 0), 0) / known.length
      : DEFAULT_U;
  }
  return out;
}

/** Fits (or, without `observed`, only calculates) G(r) of a structure. */
export function fitPdf(
  observed: { r: Float64Array; g: Float64Array } | null,
  model: PdfModel,
  onProgress: (fraction: number) => void = () => {},
): { ok: true; fit: PdfFit } | { ok: false; error: string } {
  const margin = rippleMargin(model.qmax);
  if (!(model.rmin >= 0 && model.rmax > model.rmin + 1))
    return { ok: false, error: 'The fitted range must be at least 1 Å long.' };
  // Room for a cell that grows during the fit.
  const reach = (model.rmax + margin) * 1.05;
  if (pairEstimate(model.crystal, reach) > MAX_PAIRS)
    return {
      ok: false,
      error: 'This cell has too many atoms for this range. Lower the largest r.',
    };
  const n = Math.ceil((model.rmax + margin) / STEP);
  const first = Math.max(1, Math.ceil(model.rmin / STEP - 1e-9));
  const last = Math.floor(model.rmax / STEP + 1e-9);
  const r = Float64Array.from({ length: last - first + 1 }, (_, i) => (first + i) * STEP);
  const y = observed ? r.map((v) => interpolate(observed.r, observed.g, v)) : r.map(() => 0);
  if (y.some((v) => !Number.isFinite(v)))
    return { ok: false, error: 'The measured G(r) does not cover the fitted range.' };

  const pairs = listPairs(model.crystal, model.kind, model.factors, reach);
  const kernel = rangeKernel(model, STEP, n);
  const cellNames = cellParameterNames(model.kind);
  const cellStart = parametersFromCell(model.kind, model.crystal.cell);
  const u0 = model.u ?? startingU(model.crystal);
  const names = [
    'scale',
    'qdamp',
    'delta2',
    'diameter',
    ...cellNames,
    ...pairs.elements.map((e) => `U ${e}`),
  ];
  const c = 4;
  const uAt = c + cellNames.length;
  const { refine } = model;
  const particle = model.diameter !== null;
  const initial = Float64Array.from([
    model.scale,
    model.qdamp,
    model.delta2,
    model.diameter ?? 1,
    ...cellStart,
    ...pairs.elements.map((e) => u0[e] ?? DEFAULT_U),
  ]);
  const lower = initial.map((v, i) => (i >= uAt ? 2e-4 : i >= c ? 0.95 * v : i === 3 ? 5 : 0));
  const upper = initial.map((v, i) =>
    i >= uAt ? 0.2 : i >= c ? 1.04 * v : i === 3 ? 2000 : i === 2 ? 12 : i === 1 ? 0.3 : Infinity,
  );
  const free = names.map((_, i) =>
    i >= uAt
      ? refine.u
      : i >= c
        ? refine.cell
        : i === 3
          ? particle && refine.diameter
          : i === 2
            ? refine.delta2
            : i === 1
              ? refine.qdamp
              : true,
  );

  let cached: { key: string; g: Float64Array } = { key: '', g: new Float64Array(0) };
  /** The curve at scale 1. */
  const shape = (p: Float64Array): Float64Array => {
    const key = p.slice(c).join() + p[2];
    if (key !== cached.key) {
      const cell = cellFromParameters(model.kind, [...p.slice(c, uAt)], model.crystal.cell);
      cached = {
        key,
        g: bareG(pairs, cell, [...p.slice(uAt)], p[2] as number, STEP, n),
      };
    }
    const damped = cached.g.map(
      (v, i) => v * envelope((i + 1) * STEP, p[1] as number, particle ? (p[3] as number) : null),
    );
    return limitRange(damped, kernel, STEP, last).subarray(first - 1);
  };
  const step = (i: number, v: number) =>
    i >= uAt ? 1e-5 : i >= c ? 1e-5 * v : i === 3 ? 1e-3 * v : i === 2 ? 1e-3 : 1e-4;

  if (!observed) {
    const calculated = shape(initial).map((v) => v * model.scale);
    return {
      ok: true,
      fit: {
        parameters: names.map((name, i) => ({
          name,
          value: initial[i] as number,
          sigma: 0,
          atBound: false,
        })),
        cell: model.crystal.cell,
        r,
        observed: y,
        calculated,
        rw: NaN,
        covarianceOk: true,
        independent: 0,
        refined: 0,
      },
    };
  }
  const refined = free.filter(Boolean).length;
  const independent = Math.floor(((model.rmax - model.rmin) * model.qmax) / Math.PI);
  if (independent <= 2 * refined)
    return {
      ok: false,
      error: `The range holds about ${independent} independent data for ${refined} parameters. Fit a longer range or fewer parameters.`,
    };
  // The best scale for the starting structure is a linear problem.
  const start = shape(initial);
  let top = 0;
  let bottom = 0;
  start.forEach((v, i) => {
    top += v * (y[i] as number);
    bottom += v * v;
  });
  if (!(top > 0))
    return {
      ok: false,
      error: 'The structure has nothing in common with this G(r). Check the CIF and the cell.',
    };
  initial[0] = top / bottom;
  const limit = 40;
  let rounds = 0;
  const result = levenbergMarquardt({
    y,
    initial,
    lower,
    upper,
    free,
    maxIterations: limit,
    evaluate(p, out, jacobian) {
      const base = shape(p);
      const s = p[0] as number;
      base.forEach((v, i) => (out[i] = s * v));
      if (!jacobian) return;
      const m = p.length;
      onProgress(Math.min(0.99, ++rounds / 15));
      for (let j = 0; j < m; j++) {
        if (!free[j]) continue;
        if (j === 0) {
          base.forEach((v, i) => (jacobian[i * m] = v));
          continue;
        }
        const h = step(j, p[j] as number);
        const moved = p.slice();
        moved[j] = (p[j] as number) + h;
        const next = shape(moved);
        base.forEach((v, i) => (jacobian[i * m + j] = (s * ((next[i] as number) - v)) / h));
      }
    },
  });
  // Neighbouring points of G(r) are not independent: the errors are those for the number of
  // independent data, not for the number of points drawn.
  const wider = Math.sqrt((y.length - refined) / (independent - refined));
  const squares = y.reduce((sum, v) => sum + v * v, 0);
  return {
    ok: true,
    fit: {
      parameters: names.map((name, i) => ({
        name,
        value: result.parameters[i] as number,
        sigma: free[i] ? (result.standardErrors[i] as number) * wider : 0,
        atBound: result.atBound[i] ?? false,
      })),
      cell: cellFromParameters(
        model.kind,
        [...result.parameters.slice(c, uAt)],
        model.crystal.cell,
      ),
      r,
      observed: y,
      calculated: result.model,
      rw: Math.sqrt(result.ssr / squares),
      covarianceOk: result.covarianceOk,
      independent,
      refined,
    },
  };
}
