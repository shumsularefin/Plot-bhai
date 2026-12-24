import { useState } from 'preact/hooks';
import { FileDrop } from '../../../ui/FileDrop';
import { HelpTip } from '../../../ui/HelpTip';
import type { StepContext } from '../../../ui/wizard/types';
import { readCifFile } from '../cifClient';
import { NumberInput } from '../NumberInput';
import { JobStatus } from '../shared/JobStatus';
import { useJob } from '../shared/useJob';
import { currentFit, fitKey, pdfModel } from './analysis';
import type { PdfData, PdfRefine } from './data';
import { GoTo } from './GoTo';
import { fitPdfInWorker } from './pdfClient';
import { GrPlot } from './plots';
import { useGr } from './useGr';

const REFINE_LABELS: Record<keyof PdfRefine, string> = {
  cell: 'Lattice parameters',
  u: 'Displacement U of each element',
  qdamp: 'Qdamp',
  delta2: 'Correlated motion (delta2)',
  diameter: 'Particle diameter',
};

/** Pair distribution step 3: a structure fitted to G(r). */
export function PdfFitStep(context: StepContext<PdfData>) {
  const { data, update } = context;
  const { gr } = useGr(data);
  const job = useJob();
  const [problem, setProblem] = useState<string | null>(null);
  const { fit, structure } = data;
  if (!gr)
    return (
      <div class="message">
        <p>There is no G(r) yet.</p>
        <GoTo to="reduce" />
      </div>
    );
  const setFit = (patch: Partial<PdfData['fit']>) => update({ fit: { ...fit, ...patch } });
  const load = async (list: FileList | File[] | null) => {
    const file = list?.[0];
    if (!file) return;
    setProblem(null);
    const read = await readCifFile(file, `pdf-${file.name}`);
    if (!read.ok) return setProblem(`${file.name}: ${read.error}`);
    const { name, formula, crystalSystem, cell, structure: stored } = read.phase;
    if (!stored) return setProblem(`${file.name}: the file gives no atom positions.`);
    update({ structure: { name, formula, crystalSystem, cell, structure: stored } });
  };
  const model = pdfModel(data, gr);
  const done = currentFit(data);
  const start = () => {
    if (!model.ok) return;
    const key = fitKey(data);
    setProblem(null);
    job.run(
      (onProgress) => fitPdfInWorker({ r: gr.r, g: gr.g }, model.model, onProgress),
      (result) =>
        result.ok ? setFit({ result: { key, fit: result.fit } }) : setProblem(result.error),
    );
  };
  const shown = (Object.keys(REFINE_LABELS) as (keyof PdfRefine)[]).filter(
    (k) => k !== 'diameter' || fit.particle,
  );
  return (
    <>
      {structure && (
        <p>
          Structure: <strong>{structure.name}</strong>
          {structure.formula && !structure.name.includes(structure.formula)
            ? `, ${structure.formula}`
            : ''}
        </p>
      )}
      <FileDrop
        formats="A .cif file with atom positions. Files stay on your device."
        onFiles={(files) => void load(files)}
        compact
        single
      />
      {structure && (
        <>
          <div class="radiation-fields narrow-fields">
            <NumberInput
              label="Fit from r (Å)"
              value={fit.rmin}
              min={0.5}
              max={50}
              onChange={(rmin) => setFit({ rmin })}
            />
            <NumberInput
              label="to (Å)"
              value={fit.rmax}
              min={3}
              max={100}
              onChange={(rmax) => setFit({ rmax })}
            />
            <label class="check">
              <input
                type="checkbox"
                checked={fit.particle}
                onChange={(e) => setFit({ particle: e.currentTarget.checked })}
              />
              Small spherical particles
            </label>
            {fit.particle && (
              <NumberInput
                label="Starting diameter (Å)"
                value={fit.diameter}
                min={5}
                max={500}
                onChange={(diameter) => setFit({ diameter })}
              />
            )}
          </div>
          <details>
            <summary>What is refined</summary>
            <div class="radiation-fields narrow-fields">
              {shown.map((k) => (
                <label key={k} class="check">
                  <input
                    type="checkbox"
                    checked={fit.refine[k]}
                    onChange={(e) =>
                      setFit({ refine: { ...fit.refine, [k]: e.currentTarget.checked } })
                    }
                  />
                  {REFINE_LABELS[k]}
                </label>
              ))}
              <NumberInput
                label="Qdamp (Å⁻¹)"
                value={fit.qdamp}
                min={0}
                max={0.3}
                onChange={(qdamp) => setFit({ qdamp })}
              />
              <HelpTip term="Qdamp">
                <p>
                  The resolution of the instrument weakens G(r) at large r, just as a small particle
                  does. Find Qdamp once with a standard such as nickel or CeO₂ and then hold it
                  fixed. Refining it together with a particle diameter gives no reliable answer.
                </p>
              </HelpTip>
            </div>
          </details>
        </>
      )}
      {fit.particle && fit.refine.qdamp && (
        <p class="message is-warning">
          <strong>Check:</strong> Qdamp and the particle diameter have nearly the same effect. Hold
          one of them fixed.
        </p>
      )}
      {!model.ok && (
        <p class="message is-info">
          <strong>Still needed:</strong> {model.error} You can also press Next without a fit.
        </p>
      )}
      {problem && (
        <p class="message is-error" role="alert">
          <strong>Problem:</strong> {problem}
        </p>
      )}
      <JobStatus
        label={done ? 'Fit again' : 'Fit the structure'}
        busyLabel="Fitting the structure…"
        progress={job.progress}
        failed={job.failed}
        disabled={!model.ok}
        onStart={start}
        onStop={job.stop}
      />
      {done && (
        <p class="message is-info" role="status">
          Fitted, Rw = {(100 * done.rw).toFixed(1)} %. Press Next for the values.
        </p>
      )}
      <GrPlot {...context} gr={gr} />
    </>
  );
}
