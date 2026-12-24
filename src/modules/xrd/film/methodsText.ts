import type { EpitaxyResult, PeriodResult } from '../../../core/xrd/film/epitaxy';
import type { FilmFit } from '../../../core/xrd/film/fit';
import { formatWithSigma } from '../../../ui/format';
import { radiationText } from '../shared/RadiationFields';
import { xrrCurve, type FittedLayer, type Quantity, type RockingResult } from './analysis';
import type { FilmData } from './data';

const SYNTHETIC = ' The data are synthetic example data, not a measurement.';
const value = (q: Quantity) =>
  q.sigma === 0 || q.atBound
    ? `${Number(q.value.toPrecision(4))}${q.atBound ? ' (limit)' : ' (fixed)'}`
    : formatWithSigma(q.value, q.sigma);

/** Methods paragraph of a reflectivity fit, from the settings and the fitted values. */
export function xrrMethodsText(data: FilmData, fit: FilmFit, layers: FittedLayer[]): string {
  const { xrr } = data;
  const curve = xrrCurve(data);
  const range = curve
    ? ` from 2θ = ${(2 * (curve.theta[curve.fromIndex] as number)).toFixed(2)}° to ${(2 * (curve.theta[curve.toIndex - 1] as number)).toFixed(2)}°`
    : '';
  const footprint =
    xrr.beamWidth && xrr.sampleLength
      ? `, a footprint correction for a beam of ${xrr.beamWidth} mm on a sample of ${xrr.sampleLength} mm`
      : ', no footprint correction';
  const resolution = xrr.resolution
    ? ` and a Gaussian resolution of ${xrr.resolution}° FWHM in 2θ`
    : '';
  const list = layers
    .map(
      (l) =>
        `${l.name.toLowerCase()} ${l.formula}: ${l.thickness ? `thickness ${value(l.thickness)} nm, ` : ''}density ${value(l.density)} g/cm³, roughness ${value(l.roughness)} nm`,
    )
    .join('; ');
  const dispersion =
    data.radiation.customWavelengthA === undefined
      ? 'atomic numbers and Cromer–Liberman anomalous-dispersion terms'
      : 'atomic numbers alone (anomalous dispersion and absorption left out)';
  const others =
    fit.others.length > 0
      ? ` ${fit.others.length} other solution${fit.others.length === 1 ? '' : 's'} fitted almost as well (within 15 % of the misfit).`
      : ' Repeated searches found no other solution of similar quality.';
  return `The X-ray reflectivity measured with ${radiationText(data.radiation)}${range} was fitted with a model of flat layers using the recursion of Parratt (Phys. Rev. 95 (1954) 359) and the roughness factor of Névot and Croce (Rev. Phys. Appl. 15 (1980) 761). Optical constants came from the composition and density with ${dispersion}. The model included a constant background${footprint}${resolution}. The mean square difference of log10(intensity) was minimised by differential evolution (Storn and Price, J. Global Optim. 11 (1997) 341) from three random starts followed by Levenberg–Marquardt least squares (${fit.points} points, rms difference ${fit.rms.toFixed(3)}). Result, ${list}. The uncertainties are standard errors at the solution and assume that the layer model is right.${others}${xrr.scan?.synthetic ? SYNTHETIC : ''}`;
}

/** Methods paragraph for rocking curves. */
export function rockingMethodsText(data: FilmData, results: readonly RockingResult[]): string {
  const { instrument, screwA, edgeA } = data.rocking;
  const list = results
    .map(
      (r) =>
        `${r.scan.pattern.name}: ${formatWithSigma(r.fwhm, r.fwhmSigma)}°${r.density ? `, ${r.scan.role === 'tilt' ? 'screw' : 'edge'} dislocation density ${r.density.density.toExponential(1)} cm⁻²` : ''}`,
    )
    .join('; ');
  const dense = results.some((r) => r.density)
    ? ` Dislocation densities were estimated from ρ = β²/(4.35 b²) (P. Gay, P. B. Hirsch and A. Kelly, Acta Metall. 1 (1953) 315)${screwA ? `, with b = ${screwA} Å for screw dislocations from the tilt width` : ''}${edgeA ? `, with b = ${edgeA} Å for edge dislocations from the twist width` : ''}. The formula assumes a mosaic of slightly misoriented blocks and does not strictly hold for randomly placed dislocations (V. M. Kaganer et al., Phys. Rev. B 72 (2005) 045423), so the values serve for comparison.`
    : '';
  return `Rocking curves (ω scans) were fitted with a pseudo-Voigt function on a straight background by least squares. The full width at half maximum was ${list}.${instrument ? ` The instrument width of ${instrument}° was removed in quadrature, β² = B² − b², before further use.` : ' No instrument width was removed.'}${dense}${data.rocking.scans.some((s) => s.pattern.synthetic) ? SYNTHETIC : ''}`;
}

/** Methods paragraph for the epitaxial strain and the superlattice period. */
export function epitaxyMethodsText(
  data: FilmData,
  r: EpitaxyResult | null,
  period: PeriodResult | null,
): string {
  const e = data.epitaxy;
  const a = e.asymmetric;
  const parts: string[] = [];
  if (r) {
    const both =
      r.inPlane !== null && r.relaxed !== null
        ? ` The in-plane parameter of ${r.inPlane.toFixed(4)} Å followed from the ${a.h}${a.k}${a.l} reflection. With Poisson's ratio ν = ${e.poisson} the parameter without strain is a0 = [(1 − ν) a⊥ + 2ν a∥]/(1 + ν) = ${r.relaxed.toFixed(4)} Å${r.relaxation !== null ? `, and the relaxation (a∥ − a_s)/(a0 − a_s) is ${(100 * r.relaxation).toFixed(1)} %` : ''}.`
        : ` Without an asymmetric reflection only the limits are known: ${r.ifStrained.toFixed(4)} Å without strain for a fully strained film and ${r.ifRelaxed.toFixed(4)} Å for a relaxed one.`;
    parts.push(
      `The strain of the cubic film on the (001) substrate (a_s = ${e.substrateA} Å) was found from peak positions measured with ${radiationText(data.radiation)}. The 00${e.l} substrate peak set the zero of 2θ (offset ${r.offset.toFixed(4)}°). The film peak at ${e.filmTwoTheta}° gives a lattice parameter of ${r.normal.toFixed(4)} Å normal to the surface.${both}`,
    );
  }
  if (period)
    parts.push(
      `The period from ${e.satellites.length} neighbouring satellites or fringes, by a straight-line fit of 2 sin θ/λ against their order, is ${formatWithSigma(period.period / 10, period.sigma / 10)} nm (standard error of the fit).`,
    );
  return parts.join(' ');
}
