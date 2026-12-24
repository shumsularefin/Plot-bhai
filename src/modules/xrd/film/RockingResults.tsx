import { useMemo, useState } from 'preact/hooks';
import { regionValue } from '../../../core/xrd/peaks/fit';
import { formatWithSigma } from '../../../ui/format';
import { PlotPanel } from '../../../ui/plot/PlotPanel';
import type { StepContext } from '../../../ui/wizard/types';
import { downloadCsv } from '../csv';
import { TableBox } from '../MethodDetails';
import { MethodsBox } from '../shared/MethodsBox';
import { rockingResult, type RockingResult } from './analysis';
import type { FilmData } from './data';
import { GoTo } from './GoTo';
import { rockingMethodsText } from './methodsText';

const arcsec = (deg: number) => deg * 3600;
/** 2.3 ± 0.1 × 10⁸ from a density and its uncertainty. */
export function densityText({ density, sigma }: { density: number; sigma: number }): string {
  const power = Math.floor(Math.log10(density));
  const scale = 10 ** power;
  const digits = String(power).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)] as string);
  return `(${formatWithSigma(density / scale, sigma / scale)}) × 10${digits}`;
}

/** Rocking curve results: widths and, with a Burgers vector, dislocation densities. */
export function RockingResults({ data, update }: StepContext<FilmData>) {
  const { rocking } = data;
  const results = useMemo(() => rocking.scans.map((s) => rockingResult(s, rocking)), [rocking]);
  const [shownId, setShownId] = useState<string | null>(null);
  const shown = results.find((r) => r.scan.id === shownId) ?? results[0];
  if (!shown)
    return (
      <div class="message is-error">
        <p>No rocking curve is loaded.</p>
        <GoTo to="upload" />
      </div>
    );
  const good = results.filter((r) => r.problem === null);
  const { pattern } = shown.scan;
  const fit = shown.fit;
  const width = (r: RockingResult) =>
    r.corrected
      ? formatWithSigma(r.corrected.fwhm, r.corrected.sigma)
      : 'not wider than the instrument';
  return (
    <>
      {results.map((r) => (
        <p
          key={r.scan.id}
          class={`message ${r.problem ? 'is-error' : 'is-info'}`}
          role={r.problem ? 'alert' : 'note'}
        >
          <strong>{r.scan.pattern.name}:</strong>{' '}
          {r.problem ??
            `FWHM ${formatWithSigma(r.fwhm, r.fwhmSigma)}° (${arcsec(r.fwhm).toFixed(0)} arcsec)${
              r.density
                ? `, about ${densityText(r.density)} ${r.scan.role === 'tilt' ? 'screw' : 'edge'} dislocations per cm²`
                : ''
            }.`}
        </p>
      ))}
      {good.some((r) => r.density) && (
        <p class="message is-warning">
          <strong>Check:</strong> the dislocation density is an estimate for comparing similar
          films. The formula assumes slightly misoriented blocks. For randomly placed dislocations
          it does not strictly hold, and it gave values several times too low for two GaN films
          checked by electron microscopy (Kaganer et al., 2005).
        </p>
      )}
      {rocking.instrument === null && (
        <p class="field-hint">
          No instrument width was given, so the widths and densities are upper limits.
        </p>
      )}
      {results.length > 1 && (
        <label class="inline-field">
          Curve shown
          <select value={shown.scan.id} onChange={(e) => setShownId(e.currentTarget.value)}>
            {results.map((r) => (
              <option key={r.scan.id} value={r.scan.id}>
                {r.scan.pattern.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <PlotPanel
        sources={[
          { id: 'data', name: pattern.name, x: pattern.twoTheta, y: pattern.intensity, unit: '' },
          ...(fit
            ? [
                {
                  id: 'fit',
                  name: 'Fit',
                  x: pattern.twoTheta,
                  y: pattern.twoTheta.map((v) => regionValue(fit, v)),
                  unit: '',
                  colorIndex: 1,
                },
              ]
            : []),
        ]}
        settings={data.plot}
        onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
        labels={() => ({
          x: (
            <>
              <tspan font-style="italic">ω</tspan> (°)
            </>
          ),
          y: 'Intensity (a.u.)',
        })}
        xName="ω"
        xUnit="°"
        exportName={`${pattern.name}-rocking`}
        showOverlayOptions={false}
      />
      {good.length > 0 && (
        <TableBox
          label="Rocking curves"
          onExport={() =>
            downloadCsv(
              'rocking-curves',
              `Rocking curves, pseudo-Voigt fits; instrument FWHM ${rocking.instrument ?? 'not given'} deg removed in quadrature; dislocation density = beta^2/(4.35 b^2).`,
              good,
              [
                { header: 'Curve', value: (r) => r.scan.pattern.name },
                { header: 'Kind', value: (r) => r.scan.role },
                { header: 'Centre omega (deg)', value: (r) => r.center },
                { header: 'Centre SE (deg)', value: (r) => r.centerSigma },
                { header: 'FWHM (deg)', value: (r) => r.fwhm },
                { header: 'FWHM SE (deg)', value: (r) => r.fwhmSigma },
                { header: 'Corrected FWHM (deg)', value: (r) => r.corrected?.fwhm ?? NaN },
                { header: 'Corrected FWHM SE (deg)', value: (r) => r.corrected?.sigma ?? NaN },
                { header: 'Dislocation density (cm-2)', value: (r) => r.density?.density ?? NaN },
                { header: 'Dislocation density SE (cm-2)', value: (r) => r.density?.sigma ?? NaN },
              ],
            )
          }
        >
          <thead>
            <tr>
              <th scope="col">Curve</th>
              <th scope="col">Centre ω (°)</th>
              <th scope="col">FWHM (°)</th>
              <th scope="col">Without instrument (°)</th>
              <th scope="col">Dislocations (cm⁻²)</th>
            </tr>
          </thead>
          <tbody>
            {good.map((r) => (
              <tr key={r.scan.id}>
                <td>{r.scan.pattern.name}</td>
                <td>{formatWithSigma(r.center, r.centerSigma)}</td>
                <td>{formatWithSigma(r.fwhm, r.fwhmSigma)}</td>
                <td>{width(r)}</td>
                <td>{r.density ? densityText(r.density) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
      <MethodsBox text={rockingMethodsText(data, good)} />
    </>
  );
}
