import { ANODES } from '../../../core/xrd/radiation';
import { lpaFactor } from '../../../core/xrd/stress/lpa';
import { generatePattern } from '../../../core/xrd/synthetic';
import type { StressTilt } from './data';

/**
 * Made-up tilts of the ferrite 211 line (Cr Kα) with a known answer, for the example button and
 * the tests: a normal stress of −350 MPa and a shear stress of +40 MPa with S1 = −1.231 and
 * ½S2 = 5.689 TPa⁻¹ (the Kröner values of α-Fe) and d0 = 1.1702 Å, the same stress across the
 * measured direction, counting noise and the LPA factor of side inclination. Not a measurement.
 */
export const EXAMPLE_STRESS = { normal: -350, shear: 40, s1: -1.231, halfS2: 5.689, d0: 1.1702 };

const PSI = [-45, -39.2, -33.2, -26.6, -18.4, 0, 18.4, 26.6, 33.2, 39.2, 45];

export function exampleTilts(): StressTilt[] {
  const { normal, shear, s1, halfS2, d0 } = EXAMPLE_STRESS;
  const lines = ANODES.Cr;
  return PSI.map((psi, i) => {
    const r = (psi * Math.PI) / 180;
    const strain =
      1e-6 *
      (halfS2 * normal * Math.sin(r) ** 2 + halfS2 * shear * Math.sin(2 * r) + s1 * 2 * normal);
    const theta = Math.asin(lines.kAlpha1 / (2 * d0 * (1 + strain)));
    const data = generatePattern({
      start: 148,
      end: 164,
      step: 0.1,
      peaks: [{ center: (theta * 360) / Math.PI, fwhm: 2.6, height: 6000, eta: 0.4 }],
      background: { constant: 900, amplitude: 0, decay: 1 },
      kAlpha2: { lambda1: lines.kAlpha1, lambda2: lines.kAlpha2, ratio: 0.5 },
      noiseSeed: 100 + i,
    });
    const lpa = (tt: number) => lpaFactor(tt, psi, 'chi') / lpaFactor(156, psi, 'chi');
    const intensity = data.intensity.map((v, k) => Math.round(v * lpa(data.twoTheta[k] as number)));
    const name = `Example ψ = ${psi}°`;
    return {
      id: `example-${i}`,
      name,
      pattern: {
        id: `example-${i}`,
        name,
        source: 'synthetic',
        twoTheta: data.twoTheta,
        intensity,
        intensityUnit: 'counts',
        unitOrigin: 'generated',
        synthetic: true,
        notes: [],
      },
      typedTwoTheta: null,
      typedSigma: null,
      psiDeg: psi,
      psiFromFile: false,
    };
  });
}
