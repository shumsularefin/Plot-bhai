/*
 * Composition of a solid solution A(1−x)B(x) from a lattice parameter.
 *
 * Vegard's law (L. Vegard, Z. Phys. 5 (1921) 17–26) takes the parameter as linear in x. With a
 * bowing parameter b for alloys that deviate from the line:
 *   a(x) = (1 − x) a_A + x a_B − b x (1 − x).
 * b > 0 means that the measured parameter lies below the line. For Si(1−x)Ge(x) the measured
 * a = 5.431 + 0.20 x + 0.027 x² Å (J. P. Dismukes, L. Ekstrom and R. J. Paff, J. Phys. Chem. 68
 * (1964) 3021–3027) is b = 0.027 Å.
 */

import type { Estimate } from '../reference/lattice.ts';

export interface VegardInput {
  /** Measured lattice parameter (Å) or volume (Å³), and the values of the two end members. */
  measured: Estimate;
  a: Estimate;
  b: Estimate;
  /** Bowing in the unit of the parameter, 0 for Vegard's straight line. */
  bowing: number;
}

export type VegardOutcome =
  | {
      ok: true;
      /** Fraction x of end member B. */
      x: Estimate;
      /** Change of x for a bowing of 1 % of the difference between the end members. */
      perPercentBowing: number;
    }
  | { ok: false; reason: string };

/** x and its uncertainty; refuses values that no mixture of the two end members can have. */
export function vegardComposition({ measured, a, b, bowing }: VegardInput): VegardOutcome {
  const span = b.value - a.value;
  if (![measured.value, a.value, b.value].every((v) => v > 0) || !Number.isFinite(bowing))
    return { ok: false, reason: 'Type the lattice parameter of both end members.' };
  const known = (s: number) => (Number.isFinite(s) ? s : 0);
  if (Math.abs(span) <= 3 * Math.hypot(known(measured.sigma), known(a.sigma), known(b.sigma)))
    return {
      ok: false,
      reason:
        'The end members differ by no more than the uncertainty, so this parameter cannot tell the composition.',
    };
  if (Math.abs(bowing) >= Math.abs(span))
    return {
      ok: false,
      reason:
        'With a bowing this large the parameter is the same at two compositions, so x is not unique.',
    };
  // b x² + (span − b) x + (a_A − a) = 0, written to stay exact as b → 0.
  const q = span - bowing;
  const c = a.value - measured.value;
  const disc = q * q - 4 * bowing * c;
  if (disc < 0) return { ok: false, reason: 'No composition gives this lattice parameter.' };
  const x = (-2 * c) / (q + Math.sign(q) * Math.sqrt(disc));
  const slope = Math.abs(q + 2 * bowing * x);
  const sigma =
    Math.sqrt(measured.sigma ** 2 + ((1 - x) * known(a.sigma)) ** 2 + (x * known(b.sigma)) ** 2) /
    slope;
  const margin = 2 * known(sigma) + 1e-9;
  if (x < -margin || x > 1 + margin)
    return {
      ok: false,
      reason: `The measured value lies outside the two end members (x would be ${x.toFixed(3)}). It is not a mixture of these two, or strain, a third element or a systematic peak shift changed the cell.`,
    };
  return {
    ok: true,
    x: { value: x, sigma },
    perPercentBowing: (0.01 * Math.abs(span) * Math.abs(x * (1 - x))) / slope,
  };
}
