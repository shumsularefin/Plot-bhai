import { useState } from 'preact/hooks';
import { readGr } from '../../../core/xrd/pdf/readGr';
import { importFileAsync } from '../../../core/xrd/import';
import type { Pattern } from '../../../core/xrd/types';
import { FileDrop } from '../../../ui/FileDrop';
import { HelpTip } from '../../../ui/HelpTip';
import type { StepContext } from '../../../ui/wizard/types';
import { NumberInput } from '../NumberInput';
import { RadiationFields } from '../shared/RadiationFields';
import { qRange, rangeNote } from './analysis';
import type { PdfData } from './data';
import { examplePdf } from './example';

const PATTERN_FORMATS =
  '.xy, .csv, .txt, .xrdml, .ras, .rasx, .brml or .raw with angle (or Q) and intensity. Files stay on your device.';

async function readPattern(file: File): Promise<Pattern | string> {
  const result = await importFileAsync(file.name, new Uint8Array(await file.arrayBuffer()));
  return result.ok ? { ...result.pattern, id: crypto.randomUUID() } : result.error;
}

/** Pair distribution step 1: the pattern, the empty container and what the sample is made of. */
export function PdfUploadStep({ data, update }: StepContext<PdfData>) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (list: FileList | File[] | null, what: 'scan' | 'container' | 'gr') => {
    const file = list?.[0];
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      if (what === 'gr') {
        const read = readGr(await file.text());
        if (read.ok) {
          const { r, g, qmax } = read.data;
          update({ gr: { name: file.name, r, g, synthetic: false }, grQmax: qmax });
        } else setProblem(`${file.name}: ${read.error}`);
      } else {
        const pattern = await readPattern(file);
        if (typeof pattern === 'string') setProblem(`${file.name}: ${pattern}`);
        // The container and structure of the example do not belong to a measurement.
        else if (what === 'scan')
          update({
            scan: pattern,
            ...(data.scan?.synthetic && { container: null, structure: null, composition: '' }),
          });
        else update({ container: pattern });
      }
    } catch {
      setProblem(`${file.name}: something went wrong while reading this file.`);
    }
    setBusy(false);
  };

  const { scan, container, gr } = data;
  const range = qRange(data);
  const note = data.source === 'pattern' && range ? rangeNote(range.qmax) : null;
  return (
    <div class="upload-step">
      <fieldset class="method-choice">
        <legend>What you have</legend>
        <label class="check">
          <input
            type="radio"
            name="xrd-pdf-source"
            checked={data.source === 'pattern'}
            onChange={() => update({ source: 'pattern' })}
          />
          A total scattering pattern
        </label>
        <label class="check">
          <input
            type="radio"
            name="xrd-pdf-source"
            checked={data.source === 'gr'}
            onChange={() => update({ source: 'gr' })}
          />
          A G(r) file made elsewhere (PDFgetX3 and others)
        </label>
      </fieldset>
      <p class="field-hint">
        The pair distribution function G(r) shows the distances between atoms, also in nanoparticles
        and glasses that give no sharp peaks. It needs data to a high angle with Mo, Ag or
        synchrotron radiation.
      </p>
      <FileDrop
        formats={
          data.source === 'gr'
            ? '.gr, .txt or .csv with r (Å) and G(r). Files stay on your device.'
            : PATTERN_FORMATS
        }
        onFiles={(files) => void load(files, data.source === 'gr' ? 'gr' : 'scan')}
        compact={data.source === 'gr' ? gr !== null : scan !== null}
        single
      />
      <div class="upload-actions">
        <button
          type="button"
          class="btn"
          onClick={() => {
            setProblem(null);
            update(examplePdf());
          }}
        >
          Try with example data
        </button>
        <span class="field-hint">
          Loads synthetic data with a known answer. Not a real measurement.
        </span>
      </div>
      <p class="upload-status" role="status">
        {busy ? 'Reading the file…' : ''}
      </p>
      {problem && (
        <p class="message is-warning" role="alert">
          {problem}
        </p>
      )}
      {data.source === 'gr' && gr && (
        <>
          <p class="field-hint">
            Loaded: <strong>{gr.name}</strong>, {gr.r.length} points up to{' '}
            {gr.r[gr.r.length - 1]?.toFixed(1)} Å.
          </p>
          <div class="narrow-fields">
            <NumberInput
              label="Qmax the G(r) was made with (Å⁻¹)"
              value={data.grQmax}
              min={2}
              max={100}
              onChange={(grQmax) => update({ grQmax })}
            />
          </div>
        </>
      )}
      {data.source === 'pattern' && scan && (
        <>
          <p class="field-hint">
            Loaded: <strong>{scan.name}</strong>, {scan.twoTheta.length} points from{' '}
            {scan.twoTheta[0]?.toFixed(2)} to {scan.twoTheta[scan.twoTheta.length - 1]?.toFixed(2)}.
          </p>
          <label class="inline-field">
            The first column holds
            <select
              value={data.axis}
              onChange={(e) => update({ axis: e.currentTarget.value as PdfData['axis'] })}
            >
              <option value="2theta">2θ (degrees)</option>
              <option value="q">Q (Å⁻¹)</option>
            </select>
          </label>
          <RadiationFields value={data.radiation} onChange={(radiation) => update({ radiation })} />
          {note && (
            <p class={`message ${note.poor ? 'is-warning' : 'is-info'}`}>
              <strong>{note.poor ? 'Check' : 'Note'}:</strong> {note.text}
            </p>
          )}
          <label class="inline-field">
            Composition of the sample
            <input
              type="text"
              class="formula-input"
              placeholder="CeO2"
              value={data.composition}
              onInput={(e) => update({ composition: e.currentTarget.value })}
            />
          </label>
          <h3 class="export-title">
            Empty container{' '}
            <HelpTip term="empty container">
              <p>
                The same capillary or holder measured without the sample, for the same time and
                range. Its scattering is taken off. Without it the glass of the capillary stays in
                G(r).
              </p>
            </HelpTip>
          </h3>
          {container ? (
            <p>
              {container.name}{' '}
              <button
                type="button"
                class="btn btn-quiet"
                onClick={() => update({ container: null })}
              >
                Remove<span class="visually-hidden"> {container.name}</span>
              </button>
            </p>
          ) : (
            <FileDrop
              formats={PATTERN_FORMATS}
              onFiles={(files) => void load(files, 'container')}
              compact
              single
            />
          )}
        </>
      )}
    </div>
  );
}
