import { useMemo } from 'preact/hooks';
import { formatWithSigma } from '../../../ui/format';
import { PlotPanel } from '../../../ui/plot/PlotPanel';
import type { SeriesSource } from '../../../ui/plot/series';
import { SessionSection } from '../../../ui/SessionSection';
import { stepIndex } from '../../../ui/wizard/StepButton';
import type { StepContext } from '../../../ui/wizard/types';
import { downloadCsv } from '../csv';
import { TableBox } from '../MethodDetails';
import { Messages } from '../shared/Messages';
import { MethodsBox } from '../shared/MethodsBox';
import { constantsOf, fitTilts, modelSpan, stressOf } from './analysis';
import type { StressData } from './data';
import { GoTo } from './GoTo';
import { stressMethodsText } from './methodsText';
import { stressSession } from './session';
import { stressSteps } from './steps';

const RAD = Math.PI / 180;

/** Stress wizard step 4: the stress, d against sin²ψ, tables and export. */
export function StressResultsStep({ data, update }: StepContext<StressData>) {
  const view = useMemo(() => {
    const results = fitTilts(data.tilts, data);
    return { results, outcome: stressOf(data, results), constants: constantsOf(data) };
  }, [data]);
  const { results, outcome, constants } = view;
  const session = (
    <SessionSection
      codec={stressSession}
      data={data}
      update={update}
      step={stepIndex(stressSteps, 'results')}
      stem="residual-stress"
    />
  );
  if (!outcome.ok || !constants)
    return (
      <div class="results-step">
        <div class="message is-error" role="alert">
          <p>{outcome.ok ? 'The elastic constants are missing.' : outcome.error}</p>
          <GoTo to={constants ? 'tilts' : 'constants'} />
        </div>
        {session}
      </div>
    );
  const r = outcome.result;
  const used = results.filter((t) => t.problem === null);
  const dOf = (s: number, side: 1 | -1) =>
    r.a + r.b * s + side * r.c * 2 * Math.sqrt(s) * Math.sqrt(1 - s);
  const top = Math.max(...used.map((t) => Math.sin((t.tilt.psiDeg as number) * RAD) ** 2));
  const grid = Float64Array.from({ length: 101 }, (_, i) => (top * 1.03 * i) / 100);
  const side = (sign: 1 | -1) =>
    used.filter((t) => ((t.tilt.psiDeg as number) < 0 ? -1 : 1) === sign);
  const split = r.shear !== null;
  const sources: SeriesSource[] = (split ? ([1, -1] as const) : ([1] as const)).map((s) => ({
    id: `fit${s}`,
    name: split ? (s > 0 ? 'Fit, ψ above 0' : 'Fit, ψ below 0') : 'Fit',
    x: grid,
    y: grid.map((v) => dOf(v, s)),
    unit: ' Å',
    colorIndex: s > 0 ? 0 : 1,
    dashed: s < 0,
  }));
  const span = modelSpan(data, results);
  return (
    <div class="results-step">
      <p class="message is-info result-lead" role="note">
        Normal stress σ<sub>φ</sub> ={' '}
        <strong>{formatWithSigma(r.normal, r.normalSigma)} MPa</strong> (
        {r.normal < 0 ? 'compressive' : 'tensile'})
        {r.shear !== null && r.shearSigma !== null && (
          <>
            , shear stress τ<sub>φ</sub> = {formatWithSigma(r.shear, r.shearSigma)} MPa
          </>
        )}
        .
      </p>
      <Messages messages={r.messages} />
      {span && (
        <p class="field-hint">
          The uncertainty covers the peak positions only. With the other grain models the normal
          stress would be {span.voigt.toFixed(0)} MPa (Voigt) to {span.reuss.toFixed(0)} MPa
          (Reuss).
        </p>
      )}
      <p class="field-hint">
        Assumes no stress normal to the surface within the depth the X-rays reach (biaxial stress
        plus shear), many small grains and no strong texture. The value is the stress along the one
        direction the sample was tilted in.
      </p>
      <PlotPanel
        sources={sources}
        settings={data.plot}
        onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
        labels={() => ({
          x: (
            <>
              sin²<tspan font-style="italic">ψ</tspan>
            </>
          ),
          y: 'Lattice spacing d (Å)',
          yValues: true,
        })}
        xName="sin²ψ"
        xUnit=""
        exportName="d-sin2psi"
        showOverlayOptions={false}
        points={([1, -1] as const).flatMap((s) =>
          side(s).map((t) => ({
            x: Math.sin((t.tilt.psiDeg as number) * RAD) ** 2,
            y: t.d,
            ...(t.dSigma !== null && { error: t.dSigma }),
          })),
        )}
      />
      <div class="key-values">
        <TableBox
          label="Result"
          onExport={() =>
            downloadCsv(
              'residual-stress',
              `Residual stress, sin2psi method, S1 = ${constants.s1.toFixed(4)}, 1/2 S2 = ${constants.halfS2.toFixed(4)} in 1e-6/MPa. Uncertainties are standard errors of the fit and leave out the elastic constants.`,
              [r],
              [
                { header: 'Normal stress (MPa)', value: (v) => v.normal },
                { header: 'Normal stress SE (MPa)', value: (v) => v.normalSigma },
                { header: 'Shear stress (MPa)', value: (v) => v.shear ?? NaN },
                { header: 'Shear stress SE (MPa)', value: (v) => v.shearSigma ?? NaN },
                { header: 'd at psi 0 (A)', value: (v) => v.a },
                { header: 'd at psi 0 SE (A)', value: (v) => v.aSigma },
                { header: 'Slope (A)', value: (v) => v.b },
                { header: 'Slope SE (A)', value: (v) => v.bSigma },
                { header: 'Reduced chi2', value: (v) => v.reducedChi2 ?? NaN },
              ],
            )
          }
        >
          <tbody>
            <tr>
              <th scope="row">Normal stress σφ (MPa)</th>
              <td>{formatWithSigma(r.normal, r.normalSigma)}</td>
            </tr>
            <tr>
              <th scope="row">Shear stress τφ (MPa)</th>
              <td>
                {r.shear === null
                  ? 'not measured'
                  : formatWithSigma(r.shear, r.shearSigma as number)}
              </td>
            </tr>
            <tr>
              <th scope="row">d at ψ = 0 (Å)</th>
              <td>{formatWithSigma(r.a, r.aSigma, 6)}</td>
            </tr>
            <tr>
              <th scope="row">
                Strain-free d if the stress is equal in all in-plane directions (Å)
              </th>
              <td>{r.d0Biaxial.toFixed(5)}</td>
            </tr>
            <tr>
              <th scope="row">S₁, ½S₂ used (10⁻⁶ MPa⁻¹)</th>
              <td>
                {constants.s1.toFixed(3)}, {constants.halfS2.toFixed(3)}
              </td>
            </tr>
            <tr>
              <th scope="row">Scatter against the points’ own uncertainty, χ²ν</th>
              <td>
                {r.reducedChi2 === null ? 'no uncertainties given' : r.reducedChi2.toFixed(2)}
              </td>
            </tr>
          </tbody>
        </TableBox>
      </div>
      <TableBox
        label="Points"
        onExport={() =>
          downloadCsv(
            'residual-stress-points',
            'Peak positions and lattice spacings (K-alpha1) of each tilt; residual = d - fit.',
            used.map((t, i) => ({ ...t, residual: r.residuals[i] as number })),
            [
              { header: 'Pattern', value: (t) => t.tilt.name },
              { header: 'psi (deg)', value: (t) => t.tilt.psiDeg as number },
              {
                header: 'sin2 psi',
                value: (t) => Math.sin((t.tilt.psiDeg as number) * RAD) ** 2,
              },
              { header: '2theta (deg)', value: (t) => t.twoTheta },
              { header: '2theta SE (deg)', value: (t) => t.twoThetaSigma ?? NaN },
              { header: 'd (A)', value: (t) => t.d },
              { header: 'd SE (A)', value: (t) => t.dSigma ?? NaN },
              { header: 'FWHM (deg)', value: (t) => t.fwhm ?? NaN },
              { header: 'Residual (A)', value: (t) => t.residual },
            ],
          )
        }
      >
        <thead>
          <tr>
            <th scope="col">ψ (°)</th>
            <th scope="col">sin²ψ</th>
            <th scope="col">2θ (°)</th>
            <th scope="col">d (Å)</th>
            <th scope="col">d − fit (10⁻⁵ Å)</th>
          </tr>
        </thead>
        <tbody>
          {used.map((t, i) => (
            <tr key={t.tilt.id}>
              <td>{t.tilt.psiDeg}</td>
              <td>{(Math.sin((t.tilt.psiDeg as number) * RAD) ** 2).toFixed(3)}</td>
              <td>{formatWithSigma(t.twoTheta, t.twoThetaSigma ?? 0, 6)}</td>
              <td>{formatWithSigma(t.d, t.dSigma ?? 0, 6)}</td>
              <td>{((r.residuals[i] as number) * 1e5).toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </TableBox>
      <MethodsBox text={stressMethodsText(data, r, constants, used)} />
      {session}
    </div>
  );
}
