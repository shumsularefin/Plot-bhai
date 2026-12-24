import { useState } from 'preact/hooks';
import { importFileAsync } from '../../../core/xrd/import';
import { readScans, tiltOf } from '../../../core/xrd/parsers/scans';
import { FileDrop } from '../../../ui/FileDrop';
import { HelpTip } from '../../../ui/HelpTip';
import type { StepContext } from '../../../ui/wizard/types';
import { CellNumber } from '../shared/CellNumber';
import { RadiationFields } from '../shared/RadiationFields';
import { parseTiltTable, tiltsProblem } from './analysis';
import { initialStressData, type StressData, type StressTilt } from './data';
import { exampleTilts } from './example';

/** Reads one file into tilts, one for each scan in it, with ψ when the file gives the axes. */
async function readTilts(
  file: File,
): Promise<{ tilts: StressTilt[]; mode: 'chi' | 'omega' | null } | string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const several = readScans(file.name, bytes);
  if (several && !several.ok) return several.error;
  const scans = several?.scans ?? null;
  if (!scans) {
    const one = await importFileAsync(file.name, bytes);
    if (!one.ok) return one.error;
    const id = crypto.randomUUID();
    return { tilts: [tiltFrom({ ...one.pattern, id }, null)], mode: null };
  }
  const usable = scans.filter((s) => s.axis === '2theta');
  if (usable.length === 0) return 'This file holds no 2θ scan.';
  const found = usable.map(tiltOf);
  return {
    tilts: usable.map((s, i) =>
      tiltFrom({ ...s.pattern, id: crypto.randomUUID() }, found[i]?.psiDeg ?? null),
    ),
    mode: found.find((t) => t && t.psiDeg !== 0)?.mode ?? null,
  };
}

const tiltFrom = (pattern: NonNullable<StressTilt['pattern']>, psi: number | null): StressTilt => ({
  id: pattern.id,
  name: pattern.name,
  pattern,
  typedTwoTheta: null,
  typedSigma: null,
  psiDeg: psi,
  psiFromFile: psi !== null,
});

/** Stress wizard step 1: one reflection measured at several tilts. */
export function TiltsStep({ data, update }: StepContext<StressData>) {
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [table, setTable] = useState('');
  const { tilts } = data;

  const patch = (id: string, change: Partial<StressTilt>) =>
    update({ tilts: tilts.map((t) => (t.id === id ? { ...t, ...change } : t)) });

  const load = async (list: FileList | File[] | null) => {
    const files = list ? [...list] : [];
    if (files.length === 0) return;
    setBusy(true);
    const found: string[] = [];
    const added: StressTilt[] = [];
    let mode = data.mode;
    for (const file of files) {
      try {
        const result = await readTilts(file);
        if (typeof result === 'string') found.push(`${file.name}: ${result}`);
        else {
          added.push(...result.tilts);
          mode = result.mode ?? mode;
        }
      } catch {
        found.push(`${file.name}: something went wrong while reading this file.`);
      }
    }
    setBusy(false);
    setProblems(found);
    if (added.length > 0)
      update({ tilts: [...tilts.filter((t) => !t.pattern?.synthetic), ...added], mode });
  };

  const addTable = () => {
    const rows = parseTiltTable(table);
    if (!rows) {
      setProblems([
        'The table could not be read. Give one tilt on each line: ψ and 2θ in degrees, and its uncertainty if you have one.',
      ]);
      return;
    }
    setProblems([]);
    setTable('');
    update({
      tilts: [
        ...tilts,
        ...rows.map((r, i) => ({
          id: crypto.randomUUID(),
          name: `Typed ${tilts.length + i + 1}`,
          pattern: null,
          typedTwoTheta: r.twoTheta,
          typedSigma: r.sigma,
          psiDeg: r.psi,
          psiFromFile: false,
        })),
      ],
    });
  };

  const notReady = tilts.length > 0 ? tiltsProblem(data) : null;
  return (
    <div class="upload-step">
      <p>
        Load one scan of the same reflection for each tilt ψ of the sample.{' '}
        <HelpTip term="tilt ψ">
          <p>
            ψ is the angle between the surface normal and the measured lattice planes’ normal. A
            stress stretches planes that stand steep to the surface differently from planes that lie
            in it, so the peak moves with ψ. Use a line at high angle (2θ above about 120°), where a
            small strain moves the peak most, and five or more tilts up to about 45° or 60°.
          </p>
        </HelpTip>
      </p>
      <FileDrop
        formats="XRDML and RAS files (ψ is read when the file gives it, also from files with several scans), or .xy, .xye, .csv, .txt, .rasx, .brml and .raw. Files stay on your device."
        onFiles={(files) => void load(files)}
        compact={tilts.length > 0}
      />
      <div class="upload-actions">
        <button
          type="button"
          class="btn"
          onClick={() => {
            setProblems([]);
            update({
              ...initialStressData,
              tilts: exampleTilts(),
              constants: { ...initialStressData.constants },
            });
          }}
        >
          Try with example data
        </button>
        <span class="field-hint">
          Loads eleven synthetic scans of a ferrite line with a known stress. Not a real
          measurement.
        </span>
      </div>
      <p class="upload-status" role="status">
        {busy ? 'Reading the files…' : ''}
      </p>
      {problems.length > 0 && (
        <div class="import-problems" role="alert">
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <button type="button" class="btn btn-quiet" onClick={() => setProblems([])}>
            Dismiss
          </button>
        </div>
      )}
      {tilts.length > 0 && (
        <>
          <h3 class="export-title">Tilts</h3>
          <div class="table-scroll" tabIndex={0} role="region" aria-label="Tilts, scrolls sideways">
            <table class="peak-table edit-table">
              <thead>
                <tr>
                  <th scope="col">Pattern</th>
                  <th scope="col">ψ (°)</th>
                  <th scope="col">2θ (°)</th>
                  <th scope="col">
                    <span class="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {tilts.map((t) => (
                  <tr key={t.id}>
                    <td>
                      {t.name}
                      {t.psiFromFile && <span class="field-hint"> (ψ from the file)</span>}
                    </td>
                    <td>
                      <CellNumber
                        label={`Tilt ψ of ${t.name}`}
                        value={t.psiDeg}
                        min={-89}
                        max={89}
                        onChange={(psiDeg) => patch(t.id, { psiDeg, psiFromFile: false })}
                      />
                    </td>
                    <td>
                      {t.pattern ? (
                        `${t.pattern.twoTheta[0]?.toFixed(1)} to ${t.pattern.twoTheta[t.pattern.twoTheta.length - 1]?.toFixed(1)}`
                      ) : (
                        <CellNumber
                          label={`Peak position 2θ of ${t.name}`}
                          value={t.typedTwoTheta}
                          min={0}
                          max={180}
                          onChange={(typedTwoTheta) => patch(t.id, { typedTwoTheta })}
                        />
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        class="btn btn-quiet"
                        onClick={() => update({ tilts: tilts.filter((x) => x.id !== t.id) })}
                      >
                        Remove<span class="visually-hidden"> {t.name}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div class="upload-actions">
            <button type="button" class="btn btn-quiet" onClick={() => update({ tilts: [] })}>
              Remove all
            </button>
          </div>
        </>
      )}
      <h3 class="export-title">Radiation</h3>
      <RadiationFields
        value={data.radiation}
        onChange={(radiation) => update({ radiation })}
        askKAlpha2
      />
      <details>
        <summary>Type peak positions instead</summary>
        <label class="field">
          <span>One tilt on each line: ψ, 2θ and, if known, the uncertainty of 2θ (degrees)</span>
          <textarea
            class="paste-rows"
            rows={5}
            placeholder={'0, 156.08, 0.02\n20.7, 156.21, 0.02'}
            value={table}
            onInput={(e) => setTable(e.currentTarget.value)}
          />
        </label>
        <button type="button" class="btn" disabled={table.trim() === ''} onClick={addTable}>
          Add these rows
        </button>
      </details>
      {notReady && (
        <p class="message is-warning">
          <strong>Still needed:</strong> {notReady}
        </p>
      )}
    </div>
  );
}
