import type { DataMessage } from '../../../core/xrd/types';
import { formatWithSigma } from '../../../ui/format';
import type { StepContext } from '../../../ui/wizard/types';
import { downloadCsv } from '../csv';
import { TableBox } from '../MethodDetails';
import { Messages } from '../shared/Messages';
import { MethodsBox } from '../shared/MethodsBox';
import { currentFit, curveFor, filmModel, fittedLayers, xrrCurve, type Quantity } from './analysis';
import type { FilmData } from './data';
import { GoTo } from './GoTo';
import { xrrMethodsText } from './methodsText';
import { XrrPlot } from './XrrPlot';

/** A fitted value; one that was held or ended on a limit says so. */
export const quantity = (q: Quantity | null): string =>
  q === null
    ? '–'
    : q.atBound
      ? `${Number(q.value.toPrecision(4))} (at its limit)`
      : q.sigma === 0
        ? `${Number(q.value.toPrecision(5))} (held)`
        : formatWithSigma(q.value, q.sigma);

/** Reflectivity results: the fitted layers, other solutions, the curve and the methods text. */
export function XrrResults(context: StepContext<FilmData>) {
  const { data } = context;
  const fit = currentFit(data);
  const model = filmModel(data);
  if (!fit || !model.ok)
    return (
      <div class="message is-error">
        <p>
          {data.xrr.result
            ? 'The settings changed after the last fit. Fit the layer model again.'
            : 'The layer model is not fitted yet.'}
        </p>
        <GoTo to="setup" />
      </div>
    );
  const layers = fittedLayers(data, fit);
  const messages: DataMessage[] = [];
  if (fit.others.length > 0)
    messages.push({
      level: 'warning',
      text: `${fit.others.length === 1 ? 'Another set' : `${fit.others.length} other sets`} of values ${fit.others.length === 1 ? 'fits' : 'fit'} the curve almost as well (see the table). The curve alone does not decide between them; use what you know about the sample.`,
    });
  if (layers.some((l) => [l.density, l.thickness, l.roughness].some((q) => q?.atBound)))
    messages.push({
      level: 'warning',
      text: 'A value ended on its limit, so it is not a result. Change the starting value, hold it fixed or change the model.',
    });
  if (fit.rms > 0.15)
    messages.push({
      level: 'warning',
      text: `The model misses the curve by ${(100 * (10 ** fit.rms - 1)).toFixed(0)} % on average. Look at the difference below the plot. A missing layer, a wrong formula or an uncorrected footprint are common reasons.`,
    });
  if (!fit.covarianceOk)
    messages.push({
      level: 'warning',
      text: 'Some values depend on each other, so no uncertainties could be found. Hold one of them fixed.',
    });
  if (layers.some((l) => l.thickness && l.roughness.value > 0.4 * l.thickness.value))
    messages.push({
      level: 'warning',
      text: 'The roughness is large compared with the thickness. The roughness factor used here holds only for layers much thicker than their roughness.',
    });
  const name = data.xrr.scan?.name ?? 'film';
  const exportCurve = () => {
    const curve = xrrCurve(data);
    const calc = curveFor(data, model.model, fit.parameters);
    if (!curve || !calc) return;
    downloadCsv(
      `${name}-xrr-curve`,
      `Reflectivity of ${name} and the fitted model in the fitted range.`,
      [...calc.theta.keys()],
      [
        { header: '2theta (deg)', value: (i) => 2 * (calc.theta[i] as number) },
        { header: 'Measured', value: (i) => curve.intensity[curve.fromIndex + i] as number },
        { header: 'Model', value: (i) => calc.intensity[i] as number },
      ],
    );
  };
  const main = layers[0];
  return (
    <>
      {main?.thickness && (
        <p class="message is-info result-lead" role="note">
          {layers.length === 2 ? 'Film' : 'Top layer'} ({main.formula}): thickness{' '}
          <strong>{quantity(main.thickness)} nm</strong>, density {quantity(main.density)} g/cm³,
          roughness {quantity(main.roughness)} nm.
        </p>
      )}
      <Messages messages={messages} />
      <p class="field-hint">
        The uncertainties are standard errors at this solution. They assume that the layer model is
        right, so the true uncertainty is larger. Density follows from the typed formula: with
        another composition the same curve gives another density.
      </p>
      <XrrPlot {...context} />
      <TableBox
        label="Layers"
        onExport={() =>
          downloadCsv(
            `${name}-xrr-layers`,
            `X-ray reflectivity layer model of ${name}, from the surface down; rms difference ${fit.rms.toFixed(4)} in log10(intensity). SE 0: held fixed. NaN: ended on its limit.`,
            layers,
            [
              { header: 'Layer', value: (l) => l.name },
              { header: 'Formula', value: (l) => l.formula },
              { header: 'Thickness (nm)', value: (l) => l.thickness?.value ?? NaN },
              { header: 'Thickness SE (nm)', value: (l) => l.thickness?.sigma ?? NaN },
              { header: 'Density (g/cm3)', value: (l) => l.density.value },
              { header: 'Density SE (g/cm3)', value: (l) => l.density.sigma },
              { header: 'Roughness (nm)', value: (l) => l.roughness.value },
              { header: 'Roughness SE (nm)', value: (l) => l.roughness.sigma },
            ],
          )
        }
      >
        <thead>
          <tr>
            <th scope="col">Layer</th>
            <th scope="col">Thickness (nm)</th>
            <th scope="col">Density (g/cm³)</th>
            <th scope="col">Roughness (nm)</th>
          </tr>
        </thead>
        <tbody>
          {layers.map((l) => (
            <tr key={l.name}>
              <td>
                {l.name}, {l.formula}
              </td>
              <td>{quantity(l.thickness)}</td>
              <td>{quantity(l.density)}</td>
              <td>{quantity(l.roughness)}</td>
            </tr>
          ))}
        </tbody>
      </TableBox>
      <div class="export-actions">
        <button type="button" class="btn" onClick={exportCurve}>
          Download the curve and the model (CSV)
        </button>
      </div>
      {fit.others.length > 0 && (
        <>
          <h3 class="export-title">Other solutions</h3>
          <div
            class="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Other solutions, scrolls sideways"
          >
            <table class="peak-table">
              <thead>
                <tr>
                  <th scope="col">Layer</th>
                  {[fit, ...fit.others].map((s, i) => (
                    <th key={i} scope="col">
                      {i === 0 ? 'Best' : `Solution ${i + 1}`} (misfit {s.rms.toFixed(3)})
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {layers.map((l, row) => (
                  <tr key={l.name}>
                    <td>{l.name}</td>
                    {[fit, ...fit.others].map((s, i) => {
                      const at = fittedLayers(data, s)[row];
                      return (
                        <td key={i}>
                          {at?.thickness && `${at.thickness.value.toFixed(2)} nm, `}
                          {at?.density.value.toFixed(2)} g/cm³, σ {at?.roughness.value.toFixed(2)}{' '}
                          nm
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <MethodsBox text={xrrMethodsText(data, fit, layers)} />
    </>
  );
}
