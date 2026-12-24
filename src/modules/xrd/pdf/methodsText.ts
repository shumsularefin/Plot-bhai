import type { PdfFit, PdfParameter } from '../../../core/xrd/pdf/fit';
import { formatWithSigma } from '../../../ui/format';
import { radiationText } from '../shared/RadiationFields';
import type { GofR } from './analysis';
import type { PdfData } from './data';

const UNITS: Record<string, string> = { qdamp: 'Å⁻¹', delta2: 'Å²', diameter: 'Å' };

/** Name and unit of a fitted value for tables and text. */
export function parameterLabel(name: string): { label: string; unit: string } {
  if (name === 'scale') return { label: 'Scale', unit: '' };
  if (name === 'qdamp') return { label: 'Qdamp', unit: 'Å⁻¹' };
  if (name === 'diameter') return { label: 'Particle diameter', unit: 'Å' };
  if (name.startsWith('U ')) return { label: `U(${name.slice(2)})`, unit: 'Å²' };
  if (['alpha', 'beta', 'gamma'].includes(name)) return { label: name, unit: '°' };
  return { label: name, unit: UNITS[name] ?? 'Å' };
}

/** A fitted value with its uncertainty, or why it has none. */
export const parameterText = (p: PdfParameter): string =>
  p.atBound
    ? `${Number(p.value.toPrecision(4))} (at its limit)`
    : p.sigma === 0
      ? `${Number(p.value.toPrecision(5))} (held)`
      : Number.isFinite(p.sigma)
        ? formatWithSigma(p.value, p.sigma)
        : `${Number(p.value.toPrecision(4))} (no uncertainty)`;

/** Methods paragraph of a pair distribution analysis. */
export function pdfMethodsText(data: PdfData, gr: GofR, fit: PdfFit | null): string {
  const made =
    data.source === 'gr'
      ? `The pair distribution function G(r) was read from the file ${gr.name} (Qmax = ${gr.qmax} Å⁻¹).`
      : `Total scattering was measured with ${radiationText(data.radiation)}. ${
          data.container
            ? `The pattern of the empty container was subtracted (scale ${data.containerScale ?? 0}).`
            : 'No container pattern was subtracted.'
        } The intensity was corrected for ${
          [
            data.tube && 'polarisation',
            data.muR && `absorption in a capillary (μR = ${data.muR})`,
            data.compton && 'Compton scattering (approximately)',
          ]
            .filter(Boolean)
            .join(', ') || 'nothing else'
        } and normalised with the X-ray scattering factors of ${data.composition}. The remaining smooth part of F(Q) was removed with the ad hoc polynomial correction of Juhás et al. (J. Appl. Cryst. 46 (2013) 560) with rpoly = ${data.rpoly} Å. G(r) is the sine transform of F(Q) from ${gr.qmin} to ${gr.qmax} Å⁻¹${gr.lorch ? ' with a Lorch function' : ''}.`;
  const fitted =
    fit && data.structure
      ? ` The structure ${data.structure.name} was fitted to G(r) from ${data.fit.rmin} to ${data.fit.rmax} Å by least squares${data.fit.particle ? ', with the envelope of a sphere for the particle shape' : ''} (Rw = ${(100 * fit.rw).toFixed(1)} %, ${fit.refined} refined values). Result: ${fit.parameters
          .map((p) => {
            const { label, unit } = parameterLabel(p.name);
            return `${label} = ${parameterText(p)}${unit ? ` ${unit}` : ''}`;
          })
          .join(
            ', ',
          )}. The uncertainties are estimates from the misfit, because neighbouring points of G(r) are not independent. Pairs were weighted with the scattering factors at Q = 0, which makes U of light atoms beside heavy ones too large.`
      : '';
  return `${made}${fitted}${gr.synthetic ? ' The data are synthetic example data, not a measurement.' : ''}`;
}
