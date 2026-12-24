import { HelpTip } from '../../../ui/HelpTip';
import type { StepContext } from '../../../ui/wizard/types';
import { NumberInput } from '../NumberInput';
import { qRange, rangeNote } from './analysis';
import type { PdfData } from './data';
import { GoTo } from './GoTo';
import { FqPlot, GrPlot } from './plots';
import { useGr } from './useGr';

/** Pair distribution step 2: the range and corrections, F(Q) and G(r). */
export function PdfReduceStep(context: StepContext<PdfData>) {
  const { data, update } = context;
  const { reduction, gr } = useGr(data);
  const range = qRange(data);
  if (data.source === 'gr')
    return gr ? (
      <>
        <p class="message is-info">
          Your file already holds G(r), so nothing has to be corrected here. Press Next.
        </p>
        <GrPlot {...context} gr={gr} />
      </>
    ) : (
      <div class="message">
        <p>No G(r) is loaded.</p>
        <GoTo to="upload" />
      </div>
    );
  if (!range)
    return (
      <div class="message">
        <p>No pattern is loaded.</p>
        <GoTo to="upload" />
      </div>
    );
  const note = rangeNote(range.qmax);
  return (
    <>
      <div class="radiation-fields narrow-fields">
        <NumberInput
          label="Qmin (Å⁻¹)"
          value={range.qmin}
          min={0}
          max={5}
          onChange={(qmin) => update({ qmin })}
        />
        <NumberInput
          label="Qmax (Å⁻¹)"
          value={range.qmax}
          min={2}
          max={25}
          onChange={(qmax) => update({ qmax })}
        />
        <label class="check">
          <input
            type="checkbox"
            checked={data.lorch}
            onChange={(e) => update({ lorch: e.currentTarget.checked })}
          />
          Damp ripples (Lorch)
        </label>
        <HelpTip term="Qmax and ripples">
          <p>
            The transform ends at Qmax, and this sharp end puts small ripples beside every peak of
            G(r). A larger Qmax makes sharper peaks, but only where F(Q) is still more than noise.
            The Lorch function weakens the ripples and makes the peaks broader.
          </p>
        </HelpTip>
      </div>
      {note.poor && (
        <p class="message is-warning">
          <strong>Check:</strong> {note.text}
        </p>
      )}
      <details>
        <summary>Corrections</summary>
        <div class="radiation-fields narrow-fields">
          {data.container && (
            <NumberInput
              label="Container scale"
              value={data.containerScale}
              min={0}
              max={10}
              onChange={(containerScale) => update({ containerScale })}
            />
          )}
          <NumberInput
            label="Absorption μR of the capillary"
            value={data.muR}
            min={0}
            max={10}
            onChange={(muR) => update({ muR })}
          />
          <NumberInput
            label="rpoly (Å)"
            value={data.rpoly}
            min={0.1}
            max={2.5}
            onChange={(rpoly) => update({ rpoly })}
          />
          <NumberInput
            label="Largest r (Å)"
            value={data.rmax}
            min={5}
            max={100}
            onChange={(rmax) => update({ rmax })}
          />
          <label class="check">
            <input
              type="checkbox"
              checked={data.tube}
              onChange={(e) => update({ tube: e.currentTarget.checked })}
            />
            Unpolarised beam (laboratory tube)
          </label>
          <label class="check">
            <input
              type="checkbox"
              checked={data.compton}
              onChange={(e) => update({ compton: e.currentTarget.checked })}
            />
            Take off Compton scattering
          </label>
        </div>
        <p class="field-hint">
          What these corrections leave behind changes slowly with Q and is taken off with a
          polynomial. It changes G(r) only below about rpoly, so keep rpoly shorter than the
          shortest bond.
        </p>
      </details>
      {reduction && !reduction.ok && (
        <p class="message is-error" role="alert">
          <strong>Problem:</strong> {reduction.error}
        </p>
      )}
      {reduction?.ok && gr && (
        <>
          <h3 class="export-title">F(Q)</h3>
          <p class="field-hint">
            F(Q) should swing around zero. Set Qmax where the swings are lost in noise.
          </p>
          <FqPlot {...context} reduced={reduction.result} />
          <h3 class="export-title">G(r)</h3>
          <GrPlot {...context} gr={gr} />
        </>
      )}
    </>
  );
}
