import { useState } from 'preact/hooks';
import type { Pattern } from '../../core/xrd/types';
import { radiansToDegrees } from '../../core/xrd/validate';
import { DataSources, ImageSourceLink } from '../../ui/DataSources';
import { FileDrop } from '../../ui/FileDrop';
import { HelpTip } from '../../ui/HelpTip';
import { MAX_SERIES } from '../../ui/plot/palette';
import type { StepContext } from '../../ui/wizard/types';
import exampleCif from '../../../scripts/cif-cache/1577381.cif?raw';
import { readCifText } from './cifClient';
import { EXAMPLE_COD_ID, examplePatternRecords, newId, type XrdData } from './data';
import { importInWorker } from './importClient';
import { PatternCard } from './PatternCard';
import { XrdPlot } from './XrdPlot';

interface ImportProblem {
  name: string;
  error: string;
}

/** Wizard step 1: load patterns by drag and drop, file picker, paste, or example data. */
export function UploadStep({ data, update }: StepContext<XrdData>) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<ImportProblem[]>([]);
  const [pasted, setPasted] = useState('');
  const [removed, setRemoved] = useState<{ pattern: Pattern; index: number } | null>(null);
  const patterns = data.patterns;
  const full = patterns.length >= MAX_SERIES;

  const addPatterns = (added: Pattern[]) => {
    if (added.length > 0) update({ patterns: [...patterns, ...added] });
  };

  const importAll = async (requests: Parameters<typeof importInWorker>[0][], names: string[]) => {
    const room = MAX_SERIES - patterns.length;
    const tooMany = names.slice(Math.max(room, 0)).map((name) => ({
      name,
      error: `Up to ${MAX_SERIES} patterns can be loaded at once. Remove one to add another.`,
    }));
    setBusy(requests.length === 1 ? 'Reading the data…' : `Reading ${requests.length} files…`);
    setRemoved(null);
    const results = await Promise.all(requests.slice(0, Math.max(room, 0)).map(importInWorker));
    const found: ImportProblem[] = [...tooMany];
    const added: Pattern[] = [];
    results.forEach((result, i) => {
      if (result.ok) added.push({ ...result.pattern, id: newId() });
      else found.push({ name: names[i] as string, error: result.error });
    });
    addPatterns(added);
    setProblems(found);
    setBusy(null);
    return added.length;
  };

  const importFiles = (list: FileList | File[] | null) => {
    const files = list ? [...list] : [];
    if (files.length === 0) return;
    void importAll(
      files.map((file) => ({ kind: 'file' as const, file })),
      files.map((file) => file.name),
    );
  };

  const importPasted = async () => {
    const name = `Pasted data ${patterns.filter((p) => p.source === 'pasted').length + 1}`;
    const loaded = await importAll([{ kind: 'text', name, text: pasted }], [name]);
    if (loaded > 0) setPasted('');
  };

  // The example is zinc oxide: its structure (COD 1577381) is read like any CIF, the patterns
  // are calculated from its lines, and the phase is added to the candidates for the Material, Phases and Rietveld steps.
  const loadExample = async () => {
    setProblems([]);
    setRemoved(null);
    setBusy('Calculating the example…');
    const id = `cod-${EXAMPLE_COD_ID}`;
    const read = await readCifText(exampleCif, `COD ${EXAMPLE_COD_ID}.cif`, id);
    setBusy(null);
    if (!read.ok) {
      setProblems([{ name: 'Example data', error: read.error }]);
      return;
    }
    const origin = read.phase.origin;
    const phase = {
      ...read.phase,
      ...(origin?.kind === 'cif' && { origin: { ...origin, notes: read.notes } }),
    };
    const room = MAX_SERIES - patterns.length;
    const examples = examplePatternRecords(phase).filter(
      (e) => !patterns.some((p) => p.name === e.name),
    );
    const material = data.material;
    update({
      patterns: [...patterns, ...examples.slice(0, Math.max(room, 0))],
      material: {
        ...material,
        userPhases: [...material.userPhases.filter((p) => p.id !== id), phase],
        candidates: [...material.candidates.filter((c) => c !== id), id],
      },
    });
  };

  const changePattern = (id: string, patch: Partial<Pattern>) =>
    update({ patterns: patterns.map((p) => (p.id === id ? { ...p, ...patch } : p)) });

  const remove = (index: number) => {
    const pattern = patterns[index];
    if (!pattern) return;
    setRemoved({ pattern, index });
    update({ patterns: patterns.filter((_, i) => i !== index) });
  };

  const undoRemove = () => {
    if (!removed) return;
    const next = [...patterns];
    next.splice(Math.min(removed.index, next.length), 0, removed.pattern);
    update({ patterns: next });
    setRemoved(null);
  };

  return (
    <div class="upload-step">
      <p>
        Load one or more diffraction patterns: intensity measured against the angle 2θ{' '}
        <HelpTip term="2θ">
          <p>
            2θ (two-theta) is the angle between the incoming X-ray beam and the diffracted beam. A
            diffractometer records intensity at each 2θ angle, usually in degrees.
          </p>
        </HelpTip>
      </p>

      {patterns.length === 0 && (
        <>
          <DataSources imageHref="#/xrd/image">
            <FileDrop
              target="xrd"
              formats=".xy, .xye, .dat, .txt, .csv, .xrdml (PANalytical), .ras and .rasx (Rigaku), .brml and .raw (Bruker). Files stay on your device."
              onFiles={importFiles}
              disabled={full}
            />
          </DataSources>
          <div class="upload-actions">
            <button
              type="button"
              class="btn"
              onClick={() => void loadExample()}
              disabled={full || busy !== null}
            >
              Try with example data
            </button>
            <span class="field-hint">
              Loads two patterns of zinc oxide, calculated by this site from its published crystal
              structure (COD 1577381). They are not measurements.
            </span>
          </div>

          <details class="paste-box">
            <summary>Paste data instead</summary>
            <div class="field paste-field">
              <label for="xrd-paste">Two columns: 2θ in degrees and intensity</label>
              <textarea
                id="xrd-paste"
                rows={6}
                spellcheck={false}
                value={pasted}
                placeholder={'10.00  152\n10.02  149\n…'}
                onInput={(e) => setPasted(e.currentTarget.value)}
              />
              <button
                type="button"
                class="btn"
                onClick={() => void importPasted()}
                disabled={pasted.trim() === '' || full}
              >
                Load pasted data
              </button>
            </div>
          </details>
        </>
      )}

      <p class="upload-status" role="status">
        {busy}
        {removed && (
          <>
            Removed {removed.pattern.name}.{' '}
            <button type="button" class="btn btn-quiet" onClick={undoRemove}>
              Undo
            </button>
          </>
        )}
      </p>

      {problems.length > 0 && (
        <div class="import-problems" role="alert">
          <ul>
            {problems.map((p, i) => (
              <li key={i}>
                <strong>{p.name}:</strong> {p.error}
              </li>
            ))}
          </ul>
          <button type="button" class="btn btn-quiet" onClick={() => setProblems([])}>
            Dismiss
          </button>
        </div>
      )}

      {patterns.map((pattern, index) => (
        <PatternCard
          key={pattern.id}
          pattern={pattern}
          onChange={(patch) => changePattern(pattern.id, patch)}
          onConvertRadians={() =>
            changePattern(pattern.id, {
              twoTheta: radiansToDegrees(pattern.twoTheta),
              notes: [
                ...pattern.notes,
                { level: 'info', text: '2θ was converted from radians to degrees.' },
              ],
            })
          }
          onRemove={() => remove(index)}
        />
      ))}

      {patterns.length > 0 && (
        <section class="add-more" aria-label="Add more data">
          <FileDrop
            target="xrd"
            formats=".xy, .xye, .dat, .txt, .csv, .xrdml (PANalytical), .ras and .rasx (Rigaku), .brml and .raw (Bruker). Files stay on your device."
            onFiles={importFiles}
            disabled={full}
            compact
          />
          <ImageSourceLink href="#/xrd/image" />
          <details class="paste-box">
            <summary>Paste data instead</summary>
            <div class="field paste-field">
              <label for="xrd-paste">Two columns: 2θ in degrees and intensity</label>
              <textarea
                id="xrd-paste"
                rows={6}
                spellcheck={false}
                value={pasted}
                placeholder={'10.00  152\n10.02  149\n…'}
                onInput={(e) => setPasted(e.currentTarget.value)}
              />
              <button
                type="button"
                class="btn"
                onClick={() => void importPasted()}
                disabled={pasted.trim() === '' || full}
              >
                Load pasted data
              </button>
            </div>
          </details>
        </section>
      )}

      {patterns.length > 0 && (
        <XrdPlot
          patterns={patterns}
          settings={data.plot}
          onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
        />
      )}
    </div>
  );
}
