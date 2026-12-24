import {
  AMIDE_RANGE,
  STRUCTURE_NAMES,
  structureShares,
  type AmideSolvent,
} from '../../core/ftir/amide';
import { derivativeBands, derivativeNoise, secondDerivative } from '../../core/ftir/bands';
import type { RegionFit } from '../../core/xrd/peaks/fit';
import { formatWithSigma } from '../../ui/format';
import { useState } from 'preact/hooks';
import { HelpTip } from '../../ui/HelpTip';
import { downloadCsv } from '../xrd/csv';
import { noiseOf } from './analysis';
import type { BandContext } from './BandsStep';
import { processingFor } from './data';

export const AMIDE_SOURCE =
  'J. Kong and S. Yu, Acta Biochim. Biophys. Sin. 39 (2007) 549, doi:10.1111/j.1745-7270.2007.00320.x';

/** True when a fit covers the amide I band and little else. */
export const isAmideFit = (fit: RegionFit): boolean =>
  Math.abs(Math.min(fit.start, fit.end) - AMIDE_RANGE[0]) <= 10 &&
  Math.abs(Math.max(fit.start, fit.end) - AMIDE_RANGE[1]) <= 10;

/** Protein secondary structure from the band fit of amide I. */
export function AmideSection({
  data,
  spectrum,
  processed,
  settings,
  set,
  fit,
}: BandContext & { fit: RegionFit | null }) {
  const [none, setNone] = useState(false);
  const solvent = settings.amide?.solvent ?? 'h2o';
  const shares = fit && isAmideFit(fit) ? structureShares(fit.peaks, solvent) : [];
  const prepare = () => {
    const [fromCm, toCm] = AMIDE_RANGE;
    const { window, order, depthPercent } = settings.derivative;
    const d2 = secondDerivative(processed.wavenumber, processed.absorbance, window, order);
    const noise = noiseOf(spectrum, processingFor(data, spectrum.id));
    const found = d2
      ? derivativeBands(
          processed.wavenumber,
          d2,
          depthPercent,
          fromCm,
          toCm,
          derivativeNoise(processed.wavenumber, noise, window, order),
        )
      : [];
    setNone(found.length === 0);
    set({
      amide: { solvent },
      derivative: { used: found.length > 0 },
      fit: {
        fromCm,
        toCm,
        profile: 'gaussian',
        centres: found.map((b) => Number(b.wavenumber.toFixed(1))),
        result: null,
      },
    });
  };

  return (
    <details class="advanced">
      <summary>Protein secondary structure (amide I)</summary>
      <div class="advanced-body">
        <p>
          Estimates how much of a protein is helix, sheet and turn from its band between 1600 and
          1700 cm⁻¹.{' '}
          <HelpTip term="amide I analysis">
            <p>
              The button below puts one Gaussian band at every minimum of the second derivative.
              After the fit each band is given to the structure whose listed mean position is
              nearest (Kong and Yu 2007, Table 2). The share of a structure is its share of the
              fitted area.
            </p>
            <p>
              The positions differ between water and heavy water, because heavy water replaces the
              hydrogen of the peptide groups.
            </p>
          </HelpTip>
        </p>
        <p class="message is-warning">
          <strong>Estimate only:</strong> in the same source, shares from FTIR and from X-ray
          structures of the same proteins differ by up to 15 percentage points. Subtract the water
          or buffer spectrum and water vapour first, since water absorbs strongly near 1645 cm⁻¹.
          The source uses transmission spectra. Compare samples with each other rather than trusting
          one share.
        </p>
        <fieldset class="method-choice">
          <legend>Measured in</legend>
          {(
            [
              ['h2o', 'water, or dry'],
              ['d2o', 'heavy water (D₂O)'],
            ] as [AmideSolvent, string][]
          ).map(([value, name]) => (
            <label key={value} class="check">
              <input
                type="radio"
                name="ftir-amide-solvent"
                checked={solvent === value}
                onChange={() => set({ amide: { solvent: value } })}
              />
              {name}
            </label>
          ))}
        </fieldset>
        <div class="export-actions">
          <button type="button" class="btn" onClick={prepare}>
            Set up the fit for amide I
          </button>
        </div>
        {none && (
          <p class="message is-warning">
            <strong>Check:</strong> the second derivative shows no band between 1600 and 1700 cm⁻¹
            above the noise, so there is nothing to fit.
          </p>
        )}
        {shares.length === 0 ? (
          <p class="field-hint">
            Press the button, then Fit bands above. The shares appear here after the fit.
          </p>
        ) : (
          <>
            <div
              class="table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Secondary structure, scrolls sideways"
            >
              <table class="peak-table">
                <thead>
                  <tr>
                    <th scope="col">Structure</th>
                    <th scope="col">Share of area (%)</th>
                    <th scope="col">Bands at (cm⁻¹)</th>
                  </tr>
                </thead>
                <tbody>
                  {shares.map((s) => (
                    <tr key={s.structure ?? 'none'}>
                      <th scope="row">{nameOf(s.structure)}</th>
                      <td>{formatWithSigma(s.percent, Math.max(s.sigma, 1))}</td>
                      <td>{s.centres.map((c) => c.toFixed(0)).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p class="field-hint">
              The ± is that of the fit only, shown as at least 1. The real uncertainty is the
              difference of up to 15 percentage points named above.
            </p>
            <div class="export-actions">
              <button
                type="button"
                class="btn"
                onClick={() =>
                  downloadCsv(
                    `${spectrum.name}-secondary-structure`,
                    `Estimated secondary structure of ${spectrum.name} from the amide I band fit, positions for ${solvent === 'h2o' ? 'H2O' : 'D2O'} from ${AMIDE_SOURCE}, Table 2. Uncertainties are those of the fit only; the method can be off by 15 percentage points.`,
                    shares,
                    [
                      { header: 'Structure', value: (s) => nameOf(s.structure) },
                      { header: 'Share of area (%)', value: (s) => s.percent },
                      { header: 'Share uncertainty (%)', value: (s) => s.sigma },
                      {
                        header: 'Bands (cm-1)',
                        value: (s) => s.centres.map((c) => c.toFixed(1)).join(' '),
                      },
                    ],
                  )
                }
              >
                Secondary structure (CSV)
              </button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}

export const nameOf = (s: keyof typeof STRUCTURE_NAMES | null) =>
  s ? STRUCTURE_NAMES[s] : 'Not assigned';
