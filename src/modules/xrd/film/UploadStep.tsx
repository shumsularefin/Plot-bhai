import { useState } from 'preact/hooks';
import { importFileAsync } from '../../../core/xrd/import';
import { readScans } from '../../../core/xrd/parsers/scans';
import type { Pattern } from '../../../core/xrd/types';
import { FileDrop } from '../../../ui/FileDrop';
import type { StepContext } from '../../../ui/wizard/types';
import { RadiationFields } from '../shared/RadiationFields';
import {
  METHOD_LABELS,
  type FilmData,
  type FilmMethod,
  type RockingRole,
  type XrrAxis,
} from './data';
import { exampleData } from './example';

const METHOD_HELP: Record<FilmMethod, string> = {
  xrr: 'A scan at grazing angles, usually 2θ from about 0.2° to 5° or more. Finds the thickness, density and roughness of smooth layers from about 2 to 200 nm.',
  rocking:
    'A scan of ω with the detector held at a Bragg peak of an epitaxial film or a single crystal. Its width tells how much the crystal is tilted or twisted.',
  epitaxy:
    'Strain and relaxation of a cubic film on a cubic (001) substrate from peak positions, and the period of a superlattice from its satellites. You type the positions in the next step.',
};

/** Reads one file; `omega` takes an ω scan when the file names its axis. */
async function readCurve(file: File, omega: boolean): Promise<Pattern[] | string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const several = readScans(file.name, bytes);
  if (several) {
    if (!several.ok) return several.error;
    const wanted = several.scans.filter((s) => (s.axis === 'omega') === omega);
    // Some instruments call every scan 2θ, so a file without the wanted axis is still taken.
    return (wanted.length > 0 ? wanted : several.scans).map((s) => ({
      ...s.pattern,
      id: crypto.randomUUID(),
    }));
  }
  const one = await importFileAsync(file.name, bytes);
  return one.ok ? [{ ...one.pattern, id: crypto.randomUUID() }] : one.error;
}

/** Film wizard step 1: the kind of measurement and its data. */
export function FilmUploadStep({ data, update }: StepContext<FilmData>) {
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { method, xrr, rocking } = data;

  const load = async (list: FileList | File[] | null) => {
    const files = list ? [...list] : [];
    if (files.length === 0) return;
    setBusy(true);
    const found: string[] = [];
    const curves: Pattern[] = [];
    for (const file of files) {
      try {
        const result = await readCurve(file, method === 'rocking');
        if (typeof result === 'string') found.push(`${file.name}: ${result}`);
        else curves.push(...result);
      } catch {
        found.push(`${file.name}: something went wrong while reading this file.`);
      }
    }
    setBusy(false);
    const first = curves[0];
    if (first && method === 'xrr') {
      if (curves.length > 1) found.push(`Only the first curve, ${first.name}, is used.`);
      update({ xrr: { ...xrr, scan: first, fromDeg: null, toDeg: null, result: null } });
    } else if (first)
      update({
        rocking: {
          ...rocking,
          scans: [
            ...rocking.scans.filter((s) => !s.pattern.synthetic),
            ...curves.map((pattern) => ({ id: pattern.id, pattern, role: 'tilt' as RockingRole })),
          ],
        },
      });
    setProblems(found);
  };

  const scan = xrr.scan;
  const loaded = method === 'xrr' ? scan !== null : rocking.scans.length > 0;
  return (
    <div class="upload-step">
      <fieldset class="method-choice">
        <legend>Measurement</legend>
        {(Object.keys(METHOD_LABELS) as FilmMethod[]).map((m) => (
          <label key={m} class="check">
            <input
              type="radio"
              name="xrd-film-method"
              checked={method === m}
              onChange={() => update({ method: m })}
            />
            {METHOD_LABELS[m]}
          </label>
        ))}
      </fieldset>
      <p class="field-hint">{METHOD_HELP[method]}</p>
      {method !== 'epitaxy' && (
        <FileDrop
          formats={
            method === 'xrr'
              ? '.xy, .csv, .txt, .xrdml, .ras, .rasx, .brml or .raw with angle and intensity. Files stay on your device.'
              : 'Two columns (ω and intensity) as .xy, .csv or .txt, or ω scans in .xrdml or .ras. Files stay on your device.'
          }
          onFiles={(files) => void load(files)}
          compact={loaded}
          single={method === 'xrr'}
        />
      )}
      <div class="upload-actions">
        <button
          type="button"
          class="btn"
          onClick={() => {
            setProblems([]);
            update(exampleData(method));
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
      {problems.map((p) => (
        <p key={p} class="message is-warning" role="alert">
          {p}
        </p>
      ))}
      {method === 'xrr' && scan && (
        <>
          <p class="field-hint">
            Loaded: <strong>{scan.name}</strong>, {scan.twoTheta.length} points from{' '}
            {scan.twoTheta[0]?.toFixed(3)} to {scan.twoTheta[scan.twoTheta.length - 1]?.toFixed(3)}.
          </p>
          <label class="inline-field">
            The first column holds
            <select
              value={xrr.axis}
              onChange={(e) =>
                update({ xrr: { ...xrr, axis: e.currentTarget.value as XrrAxis, result: null } })
              }
            >
              <option value="2theta">2θ (degrees)</option>
              <option value="theta">θ or ω (degrees)</option>
              <option value="q">q (Å⁻¹)</option>
            </select>
          </label>
        </>
      )}
      {method === 'rocking' && rocking.scans.length > 0 && (
        <ul class="plain-list">
          {rocking.scans.map((s) => (
            <li key={s.id}>
              <span>{s.pattern.name}</span>
              <label class="inline-field">
                <span class="visually-hidden">What {s.pattern.name} measures</span>
                <select
                  value={s.role}
                  onChange={(e) => {
                    const role = e.currentTarget.value as RockingRole;
                    update({
                      rocking: {
                        ...rocking,
                        scans: rocking.scans.map((x) => (x.id === s.id ? { ...x, role } : x)),
                      },
                    });
                  }}
                >
                  <option value="tilt">Tilt: symmetric reflection (00l)</option>
                  <option value="twist">Twist: steeply inclined (skew) reflection</option>
                </select>
              </label>
              <button
                type="button"
                class="btn btn-quiet"
                onClick={() =>
                  update({
                    rocking: { ...rocking, scans: rocking.scans.filter((x) => x.id !== s.id) },
                  })
                }
              >
                Remove<span class="visually-hidden"> {s.pattern.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {method !== 'rocking' && (
        <>
          <h3 class="export-title">Radiation</h3>
          <RadiationFields
            value={data.radiation}
            onChange={(radiation) => update({ radiation })}
            askKAlpha2={method === 'xrr'}
          />
          {data.radiation.customWavelengthA !== undefined && method === 'xrr' && (
            <p class="message is-warning">
              <strong>Check:</strong> absorption is known here only for the Kα lines of the listed
              tubes. At another wavelength it is left out, which changes the curve near the critical
              angle and for heavy or thick layers.
            </p>
          )}
        </>
      )}
    </div>
  );
}
