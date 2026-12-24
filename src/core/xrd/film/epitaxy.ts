import { linearFit } from '../../math/linearFit';

/*
 * Strain and relaxation of a cubic film grown on a cubic (001) substrate, and the period of a
 * superlattice.
 *
 * The substrate peak sets the zero of the angle: the offset between its measured and its expected
 * Bragg angle is taken off the film peaks. A symmetric 00l peak gives the film's spacing normal to
 * the surface, a⊥ = l d. An asymmetric hkl peak gives the in-plane parameter from
 *   1/d² = (h² + k²)/a∥² + l²/a⊥².
 * For a film under equal in-plane stress, with Poisson's ratio ν along the cube axes, the lattice
 * parameter without strain is
 *   a0 = [(1 − ν) a⊥ + 2ν a∥] / (1 + ν),
 * the relaxation R = (a∥ − a_s)/(a0 − a_s) (0: fully strained to the substrate, 1: relaxed).
 *
 * Satellites of order n of a superlattice of period Λ lie at 2 sin θ_n/λ = const + n/Λ; Λ comes
 * from a straight-line fit. Laue fringes of a single film follow the same rule with its thickness.
 * (P. F. Fewster, X-ray Scattering from Semiconductors, Imperial College Press.)
 */

const RAD = Math.PI / 180;

export interface EpitaxyInput {
  wavelengthA: number;
  /** Substrate lattice parameter, Å. */
  substrateA: number;
  /** Index l of the symmetric 00l reflection of film and substrate. */
  l: number;
  /** Measured 2θ of the substrate and the film for 00l, degrees. */
  substrateTwoTheta: number;
  filmTwoTheta: number;
  /** An asymmetric film reflection and its 2θ, when measured. */
  asymmetric: { hkl: readonly [number, number, number]; twoTheta: number } | null;
  poisson: number;
}

export interface EpitaxyResult {
  /** Offset taken off every measured 2θ, degrees. */
  offset: number;
  normal: number;
  /** In-plane parameter from the asymmetric peak, or null. */
  inPlane: number | null;
  /** Parameter without strain: from both peaks, or null without an asymmetric one. */
  relaxed: number | null;
  relaxation: number | null;
  /** (a0 − a_s)/a_s. */
  mismatch: number | null;
  /** The two limits when only the symmetric peak is known. */
  ifStrained: number;
  ifRelaxed: number;
}

export function epitaxy(
  input: EpitaxyInput,
): { ok: true; result: EpitaxyResult } | { ok: false; error: string } {
  const { wavelengthA: w, substrateA: as, l, poisson: nu } = input;
  if (!(nu > 0 && nu < 0.5))
    return { ok: false, error: 'Poisson’s ratio must lie between 0 and 0.5.' };
  const s = (w * l) / (2 * as);
  if (!(s > 0 && s < 1))
    return { ok: false, error: 'The substrate has no such reflection at this wavelength.' };
  const offset = input.substrateTwoTheta - (2 * Math.asin(s)) / RAD;
  if (Math.abs(offset) > 1)
    return {
      ok: false,
      error: `The substrate peak lies ${Math.abs(offset).toFixed(2)}° from where it is expected. Check the substrate parameter, the index l and the wavelength.`,
    };
  const spacing = (tt: number) => w / (2 * Math.sin(((tt - offset) / 2) * RAD));
  const normal = l * spacing(input.filmTwoTheta);
  const free = (inPlane: number) => ((1 - nu) * normal + 2 * nu * inPlane) / (1 + nu);
  let inPlane: number | null = null;
  if (input.asymmetric) {
    const [h, k, m] = input.asymmetric.hkl;
    const rest = 1 / spacing(input.asymmetric.twoTheta) ** 2 - (m / normal) ** 2;
    if (h * h + k * k === 0 || !(rest > 0))
      return {
        ok: false,
        error:
          'The asymmetric reflection does not fit these peaks. It needs h or k other than 0; check its hkl and 2θ.',
      };
    inPlane = Math.sqrt((h * h + k * k) / rest);
    if (Math.abs(inPlane / normal - 1) > 0.1)
      return {
        ok: false,
        error: `The asymmetric peak gives an in-plane parameter of ${inPlane.toFixed(3)} Å, more than 10 % from the normal one. Check its hkl and 2θ.`,
      };
  }
  const relaxed = inPlane === null ? null : free(inPlane);
  const room = relaxed === null ? 0 : relaxed - as;
  return {
    ok: true,
    result: {
      offset,
      normal,
      inPlane,
      relaxed,
      // Without a mismatch the relaxation is 0/0 and means nothing.
      relaxation:
        relaxed !== null && inPlane !== null && Math.abs(room) > 2e-4 * as
          ? (inPlane - as) / room
          : null,
      mismatch: relaxed === null ? null : room / as,
      ifStrained: free(as),
      ifRelaxed: normal,
    },
  };
}

export interface PeriodResult {
  /** Å. */
  period: number;
  sigma: number;
  /** Largest distance of a peak from the line, degrees 2θ. */
  worst: number;
}

/** Superlattice period from satellites of consecutive orders, 2θ in degrees, in rising order. */
export function periodFromSatellites(
  twoTheta: readonly number[],
  wavelengthA: number,
): PeriodResult | null {
  const sorted = [...twoTheta].sort((a, b) => a - b);
  if (sorted.length < 3 || sorted.some((t) => !(t > 0 && t < 180))) return null;
  const s = sorted.map((t) => (2 * Math.sin((t / 2) * RAD)) / wavelengthA);
  const line = linearFit(
    s.map((_, i) => i),
    s,
  );
  if (!line || !(line.slope > 0)) return null;
  const worst = Math.max(
    ...s.map((v, i) => {
      const at = (2 * Math.asin(((line.intercept + line.slope * i) * wavelengthA) / 2)) / RAD;
      return Math.abs(at - (2 * Math.asin((v * wavelengthA) / 2)) / RAD);
    }),
  );
  return { period: 1 / line.slope, sigma: line.slopeSigma / line.slope ** 2, worst };
}
