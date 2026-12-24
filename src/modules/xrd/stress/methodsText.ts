import {
  CUBIC_MATERIALS,
  MATERIALS_SOURCE,
  type AveragingModel,
  type ElasticConstants,
} from '../../../core/xrd/stress/elastic';
import type { StressResult } from '../../../core/xrd/stress/sin2psi';
import { formatWithSigma } from '../../../ui/format';
import { radiationText } from '../shared/RadiationFields';
import type { TiltResult } from './analysis';
import type { StressData } from './data';

const MODEL_TEXT: Record<AveragingModel, string> = {
  kroner: 'the Kröner model (E. Kröner, Z. Phys. 151 (1958) 504)',
  hill: 'the Hill average (R. Hill, Proc. Phys. Soc. A 65 (1952) 349) of the Reuss and Voigt limits',
  reuss: 'the Reuss model (equal stress in all grains)',
  voigt: 'the Voigt model (equal strain in all grains)',
};
const PROFILE_TEXT = {
  gaussian: 'Gaussian',
  lorentzian: 'Lorentzian',
  'pseudo-voigt': 'pseudo-Voigt',
};

/** Methods paragraph of the residual stress analysis, from the settings and the results. */
export function stressMethodsText(
  data: StressData,
  r: StressResult,
  constants: ElasticConstants,
  used: readonly TiltResult[],
): string {
  const psi = used.map((t) => t.tilt.psiDeg as number);
  const hkl = data.hkl.join(' ');
  const c = data.constants;
  const material = CUBIC_MATERIALS.find((m) => m.id === c.material);
  const measured = used.some((t) => t.fit);
  const doublet =
    !data.radiation.kAlpha1Only && data.radiation.customWavelengthA === undefined
      ? ' as Kα1 and Kα2 pairs'
      : '';
  const mode = data.mode === 'chi' ? 'side inclination (χ)' : 'ω';
  const fitted = measured
    ? ` Peak positions came from least-squares fits of one ${PROFILE_TEXT[data.profile]} line${doublet} on a straight background${data.lpa ? `, after division by the Lorentz, polarisation and absorption factors for ${mode} tilting` : ', without a Lorentz, polarisation and absorption correction'}.`
    : ' Peak positions were typed in.';
  const elastic =
    c.by === 'typed'
      ? 'given by the user'
      : `calculated with ${MODEL_TEXT[c.model]} from the single-crystal stiffnesses C11 = ${c.stiffness.c11}, C12 = ${c.stiffness.c12} and C44 = ${c.stiffness.c44} GPa${material ? ` of ${material.name} (${MATERIALS_SOURCE})` : ''}`;
  const reflection = c.by === 'crystal' ? `the ${hkl} reflection` : 'one reflection';
  const synthetic = data.tilts.some((t) => t.pattern?.synthetic)
    ? ' The patterns are synthetic example data, not a measurement.'
    : '';
  return `Residual stress was determined by the sin²ψ method (I. C. Noyan and J. B. Cohen, Residual Stress, Springer, 1987) from ${reflection} measured with ${radiationText(data.radiation)} at ${used.length} tilts from ψ = ${Math.min(...psi)}° to ${Math.max(...psi)}°.${fitted} The spacing d was fitted by weighted least squares with d = a + b sin²ψ${r.shear !== null ? ' + c sin 2ψ' : ''}, and the stress follows from σ = b/(d0 ½S2)${r.shear !== null ? ' and τ = c/(d0 ½S2)' : ''}, with ${r.d0Typed ? `d0 = ${r.d0} Å` : 'd at ψ = 0 in place of d0'}. The elastic constants S1 = ${constants.s1.toFixed(3)} and ½S2 = ${constants.halfS2.toFixed(3)} × 10⁻⁶ MPa⁻¹ were ${elastic}. The normal stress is ${formatWithSigma(r.normal, r.normalSigma)} MPa${r.shear !== null ? ` and the shear stress ${formatWithSigma(r.shear, r.shearSigma as number)} MPa` : ''}. The uncertainties are standard errors of the fit and do not include the elastic constants. A biaxial stress state (no normal stress perpendicular to the surface) was assumed.${synthetic}`;
}
