import type { DataMessage } from '../../../core/xrd/types';
import { SessionSection } from '../../../ui/SessionSection';
import { stepIndex } from '../../../ui/wizard/StepButton';
import type { StepContext } from '../../../ui/wizard/types';
import { downloadCsv } from '../csv';
import { TableBox } from '../MethodDetails';
import { Messages } from '../shared/Messages';
import { MethodsBox } from '../shared/MethodsBox';
import { currentFit, lightElements, peaksOf, rangeNote } from './analysis';
import type { PdfData } from './data';
import { GoTo } from './GoTo';
import { parameterLabel, parameterText, pdfMethodsText } from './methodsText';
import { GrPlot } from './plots';
import { pdfSession } from './session';
import { pdfSteps } from './steps';
import { useGr } from './useGr';

/** Shortest distance looked for: below it G(r) holds only what the corrections left. */
const SHORTEST = 1.2;

/** Pair distribution step 4: distances, the fitted structure and the exports. */
export function PdfResultsStep(context: StepContext<PdfData>) {
  const { data } = context;
  const { gr, reduction } = useGr(data);
  if (!gr)
    return (
      <div class="message is-error">
        <p>There is no G(r) yet. Complete the earlier steps.</p>
        <GoTo to="upload" />
      </div>
    );
  const peaks = peaksOf(gr, SHORTEST);
  const first = peaks.find((p) => !p.ripple);
  const fit = currentFit(data);
  const note = rangeNote(gr.qmax);
  const messages: DataMessage[] = [{ level: note.poor ? 'warning' : 'info', text: note.text }];
  if (data.fit.result && !fit)
    messages.push({
      level: 'warning',
      text: 'The settings changed after the last fit, so its values are not shown. Fit the structure again.',
    });
  if (fit) {
    if (fit.rw > 0.3)
      messages.push({
        level: 'warning',
        text: `The structure misses G(r) by ${(100 * fit.rw).toFixed(0)} %. The structure may be wrong or incomplete, so do not rely on its values.`,
      });
    if (fit.refined > fit.independent)
      messages.push({
        level: 'warning',
        text: 'More values are refined than the data can hold. Refine fewer, or fit a longer range.',
      });
    if (!fit.covarianceOk || fit.parameters.some((p) => p.atBound))
      messages.push({
        level: 'warning',
        text: 'Some values depend on each other or ended on a limit, so they are not results. Hold one of them fixed.',
      });
  }
  const light = fit && data.fit.refine.u && data.structure ? lightElements(data.structure) : [];
  if (light.length > 0)
    messages.push({
      level: 'warning',
      text: `The displacement U of ${light.join(', ')} is not reliable. X-ray scattering of light atoms fades faster with angle than that of the heavy atoms here, and the fit takes this for motion, so U comes out too large, often by a factor of two or three. The cell and the particle diameter are not affected.`,
    });
  return (
    <div class="results-step">
      {first && (
        <p class="message is-info result-lead" role="note">
          Shortest clear distance: <strong>about {first.r.toFixed(1)} Å</strong>.
          {fit && ` The structure fits with Rw = ${(100 * fit.rw).toFixed(1)} %.`}
        </p>
      )}
      <Messages messages={messages} />
      <GrPlot {...context} gr={gr} />
      {fit && (
        <TableBox
          label="Fitted structure"
          onExport={() =>
            downloadCsv(
              `${gr.name}-pdf-fit`,
              `Structure ${data.structure?.name ?? ''} fitted to G(r) of ${gr.name}; Rw ${fit.rw.toFixed(4)}. SE 0: held fixed. NaN: no uncertainty.`,
              fit.parameters,
              [
                { header: 'Parameter', value: (p) => parameterLabel(p.name).label },
                { header: 'Unit', value: (p) => parameterLabel(p.name).unit },
                { header: 'Value', value: (p) => p.value },
                { header: 'SE', value: (p) => p.sigma },
              ],
            )
          }
        >
          <thead>
            <tr>
              <th scope="col">Value</th>
              <th scope="col">Result</th>
              <th scope="col">Unit</th>
            </tr>
          </thead>
          <tbody>
            {fit.parameters.map((p) => (
              <tr key={p.name}>
                <td>{parameterLabel(p.name).label}</td>
                <td>{parameterText(p)}</td>
                <td>{parameterLabel(p.name).unit || '–'}</td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
      {peaks.length > 0 ? (
        <TableBox
          label="Distances in G(r) up to 10 Å"
          onExport={() =>
            downloadCsv(`${gr.name}-distances`, `Peaks of G(r) of ${gr.name}.`, peaks, [
              { header: 'r (A)', value: (p) => p.r },
              { header: 'G (A^-2)', value: (p) => p.height },
              { header: 'May be a ripple', value: (p) => (p.ripple ? 'yes' : 'no') },
            ])
          }
        >
          <thead>
            <tr>
              <th scope="col">r (Å)</th>
              <th scope="col">Height (Å⁻²)</th>
              <th scope="col">Remark</th>
            </tr>
          </thead>
          <tbody>
            {peaks.map((p) => (
              <tr key={p.r}>
                <td>{p.r.toFixed(2)}</td>
                <td>{p.height.toFixed(1)}</td>
                <td>{p.ripple ? 'May be a ripple' : ''}</td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      ) : (
        <p class="message is-warning">
          <strong>Check:</strong> G(r) shows no clear peak above {SHORTEST} Å.
        </p>
      )}
      <p class="field-hint">
        A peak can hold several distances that lie too close to be told apart; its position is then
        their average. The ripples of a strong peak can move a weak one beside it by up to about 0.1
        Å, so take exact bond lengths from the fitted structure.
      </p>
      <div class="export-actions">
        <button
          type="button"
          class="btn"
          onClick={() =>
            downloadCsv(
              `${gr.name}-gr`,
              `G(r) of ${gr.name}, Q from ${gr.qmin} to ${gr.qmax} 1/A.`,
              [...gr.r.keys()],
              [
                { header: 'r (A)', value: (i) => gr.r[i] as number },
                { header: 'G (A^-2)', value: (i) => gr.g[i] as number },
                ...(gr.sigma
                  ? [{ header: 'SE from counting', value: (i: number) => gr.sigma?.[i] ?? NaN }]
                  : []),
              ],
            )
          }
        >
          Download G(r) (CSV)
        </button>
        {reduction?.ok && (
          <button
            type="button"
            class="btn"
            onClick={() => {
              const { q, s, f } = reduction.result;
              downloadCsv(
                `${gr.name}-sq`,
                `S(Q) and F(Q) of ${gr.name}.`,
                [...q.keys()],
                [
                  { header: 'Q (1/A)', value: (i) => q[i] as number },
                  { header: 'S(Q)', value: (i) => s[i] as number },
                  { header: 'F(Q) (1/A)', value: (i) => f[i] as number },
                ],
              );
            }}
          >
            Download S(Q) and F(Q) (CSV)
          </button>
        )}
      </div>
      <MethodsBox text={pdfMethodsText(data, gr, fit)} />
      <SessionSection
        codec={pdfSession}
        data={data}
        update={context.update}
        step={stepIndex(pdfSteps, 'results')}
        stem="pair-distribution"
      />
    </div>
  );
}
