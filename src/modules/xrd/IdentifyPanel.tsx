import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Identification } from '../../core/xrd/reference/identification';
import type { ElementFilter, PhaseMatch } from '../../core/xrd/reference/identify';
import { formatHkl } from '../../core/xrd/reference/hkl';
import {
  codPhaseId,
  referenceFromLibrary,
  type LibraryPhase,
} from '../../core/xrd/reference/library';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import { ANODES } from '../../core/xrd/radiation';
import { HelpTip } from '../../ui/HelpTip';
import { PlotPanel } from '../../ui/plot/PlotPanel';
import type { ReferenceLane } from '../../ui/plot/ReferenceLanes';
import type { SeriesSource } from '../../ui/plot/series';
import type { StepContext } from '../../ui/wizard/types';
import { readCifText } from './cifClient';
import { COD_API, fetchCodCif } from './codLookup';
import { downloadTable } from './csv';
import { processingFor, type MaterialState, type XrdData } from './data';
import {
  DEFAULT_IDENTIFICATION,
  identificationRecord,
  identificationTable,
  percentText,
  type IdentificationRecord,
  type IdentificationSettings,
} from './identificationReport';
import { identifyInWorker, stopIdentification } from './identifyClient';
import './identify.css';
import { xrdLabels } from './labels';
import { NumberInput } from './NumberInput';
import { PeriodicTable } from './PeriodicTable';
import { sign } from './tables';
import { useMeasured } from './useMeasured';

/** Matches shown at first; more on request. */
const FIRST = 6;
/** Wavelength of the library's intensities, Å (Cu Kα1, as in the build script). */
const STORED_WAVELENGTH = ANODES.Cu.kAlpha1;

const STRENGTH_TEXT = {
  strong: 'Strong match',
  fair: 'Fair match',
  weak: 'Weak match',
} as const;

const FILTER_TEXT = {
  only: 'Only these',
  must: 'Must contain',
  not: 'Must not contain',
} as const;
type FilterKey = keyof typeof FILTER_TEXT;

const describeFilter = (filter: ElementFilter) =>
  (Object.keys(FILTER_TEXT) as FilterKey[])
    .filter((key) => filter[key].length > 0)
    .map((key) => `${FILTER_TEXT[key].toLowerCase()} ${filter[key].join(', ')}`)
    .join('; ');

interface IdentifyPanelProps extends StepContext<XrdData> {
  patternId: string | undefined;
}

/**
 * Automatic phase identification: a ranked list of the common phases that fit the pattern, one
 * accepted at a time, with what is left searched again.
 */
export function IdentifyPanel({ data, update, patternId }: IdentifyPanelProps) {
  const material = data.material;
  const settings: IdentificationSettings = {
    ...DEFAULT_IDENTIFICATION,
    ...material.identification,
  };
  const { pattern, processed } = useMeasured(data, patternId);
  const saved = pattern ? material.identified?.[pattern.id] : undefined;
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<{ key: string; result: Identification } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [shown, setShown] = useState(FIRST);
  const [status, setStatus] = useState('');
  // Downloads finish later: they must add to the newest state, not to the one they started from.
  const latest = useRef(data);
  latest.current = data;
  useEffect(() => stopIdentification, []);

  const processing = pattern ? processingFor(data, pattern.id) : null;
  const key = JSON.stringify([pattern?.id, processing, data.radiation]);
  const result = found?.key === key ? found.result : null;
  const setMaterial = (patch: Partial<MaterialState>) =>
    update({ material: { ...latest.current.material, ...patch } });
  const setSettings = (patch: Partial<IdentificationSettings>) =>
    setMaterial({ identification: { ...settings, ...patch } });

  const run = async (accepted: number[]) => {
    if (!processed || !pattern || !processing) return;
    const anode = ANODES[data.radiation.anode];
    setProblem(null);
    setProgress(0);
    const answer = await identifyInWorker(
      {
        x: processed.twoTheta,
        intensity: processed.intensity,
        backgroundRemoved: processing.background.enabled,
        anode: data.radiation.anode,
        accepted,
        options: {
          wavelength: anode.kAlpha1,
          storedWavelength: STORED_WAVELENGTH,
          kAlpha2:
            data.radiation.kAlpha1Only || processing.kAlpha2.enabled
              ? null
              : { wavelength: anode.kAlpha2, ratio: data.radiation.kAlpha2Ratio },
          ...settings,
        },
      },
      setProgress,
    );
    setProgress(null);
    if (!answer) return;
    if (!answer.ok) {
      setProblem(answer.reason);
      setFound(null);
      return;
    }
    const { identification } = answer;
    setFound({ key, result: identification });
    setPreview(identification.matches[0]?.phase.codId ?? null);
    setShown(FIRST);
    const record = identificationRecord(identification, data.radiation.anode);
    setMaterial({ identified: { ...latest.current.material.identified, [pattern.id]: record } });
  };

  const addPhase = (phase: ReferencePhase) => {
    const now = latest.current.material;
    setMaterial({
      userPhases: [...now.userPhases.filter((p) => p.id !== phase.id), phase],
      candidates: now.candidates.includes(phase.id)
        ? now.candidates
        : [...now.candidates, phase.id],
      phaseIds: now.phaseIds.includes(phase.id) ? now.phaseIds : [...now.phaseIds, phase.id],
    });
  };

  const accept = async (phase: LibraryPhase) => {
    const id = codPhaseId(phase.codId);
    void run([...(saved?.accepted ?? []), phase.codId]);
    if (material.userPhases.some((p) => p.id === id && p.structure)) {
      addPhase(material.userPhases.find((p) => p.id === id) as ReferencePhase);
      return;
    }
    // The library entry at once, then the full structure when COD can be reached.
    addPhase(referenceFromLibrary(phase, STORED_WAVELENGTH));
    setStatus(`Added ${phase.name}. Downloading its full structure from COD…`);
    const cif = COD_API ? await fetchCodCif(phase.codId) : null;
    const read = cif?.ok ? await readCifText(cif.text, `COD ${phase.codId}.cif`, id) : null;
    if (!latest.current.material.candidates.includes(id)) return; // removed meanwhile
    if (read?.ok) {
      const { origin } = read.phase;
      addPhase({
        ...read.phase,
        name: phase.name,
        ...(origin?.kind === 'cif' && { origin: { ...origin, notes: read.notes } }),
      });
      setStatus(`Added ${phase.name} with its full structure (COD ${phase.codId}).`);
    } else
      setStatus(
        `Added ${phase.name} from the built-in library. COD could not be reached, so it has only its strongest lines; for Rietveld refinement, add COD ${phase.codId} again in the Material step when you are online.`,
      );
  };

  const remove = (codId: number) => {
    const id = codPhaseId(codId);
    const now = latest.current.material;
    setMaterial({
      userPhases: now.userPhases.filter((p) => p.id !== id),
      candidates: now.candidates.filter((c) => c !== id),
      phaseIds: now.phaseIds.filter((c) => c !== id),
    });
    void run((saved?.accepted ?? []).filter((c) => c !== codId));
  };

  const matches = result?.matches ?? [];
  const previewed = matches.find((m) => m.phase.codId === preview) ?? null;
  const [target, setTarget] = useState<FilterKey>('only');
  const filterText = describeFilter(settings.filter);
  const toggle = (symbol: string) => {
    const list = settings.filter[target];
    const next = list.includes(symbol) ? list.filter((e) => e !== symbol) : [...list, symbol];
    const others = Object.fromEntries(
      (Object.keys(FILTER_TEXT) as FilterKey[])
        .filter((k) => k !== target)
        .map((k) => [k, settings.filter[k].filter((e) => e !== symbol)]),
    ) as unknown as ElementFilter;
    setSettings({ filter: { ...others, [target]: next } });
  };

  const unit = pattern?.intensityUnit === 'counts' ? 'counts' : 'cps';
  const sources = useMemo<SeriesSource[]>(
    () =>
      processed && pattern
        ? [
            {
              id: 'data',
              name: pattern.name,
              x: processed.twoTheta,
              y: processed.intensity,
              unit,
              colorIndex: 7,
            },
          ]
        : [],
    [processed, pattern, unit],
  );
  const lanes = useMemo<ReferenceLane[]>(() => {
    const lane = (
      m: Pick<PhaseMatch, 'phase' | 'lines'>,
      colorIndex: number,
      note: string,
    ): ReferenceLane => ({
      id: String(m.phase.codId),
      name: `${m.phase.name} · COD ${m.phase.codId}`,
      note,
      colorIndex,
      focused: true,
      lines: m.lines.map((l) => {
        const there = l.ratio === null || l.ratio > 0.35;
        return {
          x: l.twoTheta,
          height: Math.sqrt(l.intensity / 100),
          found: there,
          label: `${m.phase.name} ${formatHkl([l.hkl])}, 2θ ${l.twoTheta.toFixed(2)}°, I ${l.intensity.toFixed(0)} %${there ? '' : ', not seen'}`,
        };
      }),
    });
    return previewed ? [lane(previewed, 0, `figure of merit ${previewed.fom.toFixed(0)}`)] : [];
  }, [previewed]);

  if (!pattern) return null;
  const table = identificationTable(pattern.name, saved);
  const busy = progress !== null;
  const best = matches[0];

  return (
    <section class="process-step is-on identify" aria-labelledby="identify-title">
      <h3 id="identify-title" class="process-step-title">
        Identify the phases{' '}
        <HelpTip term="phase identification">
          <p>
            Your pattern is compared with calculated lines of common phases (elements, oxides,
            minerals, salts, alloys, battery and cement phases), all from the Crystallography Open
            Database. The search runs in your browser and needs no elements, but naming the elements
            you know makes the answer much more certain.
          </p>
          <p>
            The figure of merit (0 to 100) is high when the strong lines of a phase are all in your
            pattern with about the right heights, and when the phase explains much of it. It ranks
            the phases; it is not a probability. Phases with the same structure and nearly the same
            cell have nearly the same lines, so only chemistry can tell them apart.
          </p>
          <p>
            Accept the phase you believe, and the search runs again on the lines it leaves
            unexplained. A phase that is not in the library cannot be found here: search COD by
            formula in the Material step.
          </p>
        </HelpTip>
      </h3>

      <details class="identify-filter">
        <summary>
          Elements in the sample {filterText ? `(${filterText})` : '(optional, none set)'}
        </summary>
        <fieldset class="segmented">
          <legend>Clicked elements are</legend>
          {(Object.keys(FILTER_TEXT) as FilterKey[]).map((k) => (
            <label key={k} class={target === k ? 'is-selected' : undefined}>
              <input
                type="radio"
                name="identify-filter"
                checked={target === k}
                onChange={() => setTarget(k)}
              />
              {FILTER_TEXT[k]}
              {settings.filter[k].length > 0 && ` (${settings.filter[k].length})`}
            </label>
          ))}
        </fieldset>
        <p class="field-hint">
          Only these: phases made of nothing else. Must contain: phases with every one of these.
          Must not contain: phases with any of these are left out.
        </p>
        <PeriodicTable selected={settings.filter[target]} onToggle={toggle} max={20} />
        {filterText && (
          <button
            type="button"
            class="btn btn-quiet"
            onClick={() => setSettings({ filter: DEFAULT_IDENTIFICATION.filter })}
          >
            Clear the elements
          </button>
        )}
      </details>
      <details class="identify-filter">
        <summary>Search limits</summary>
        <div class="radiation-fields">
          <NumberInput
            label="Largest zero shift (° 2θ)"
            value={settings.maxShiftDeg}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => v !== null && v >= 0 && v <= 1 && setSettings({ maxShiftDeg: v })}
          />
          <NumberInput
            label="Largest cell difference (%)"
            value={settings.maxStrainPercent}
            min={0}
            max={3}
            step={0.1}
            onChange={(v) => v !== null && v >= 0 && v <= 3 && setSettings({ maxStrainPercent: v })}
            help={
              <HelpTip term="the cell difference">
                <p>
                  A solid solution, or a sample made differently, has a slightly larger or smaller
                  cell than the reference, which moves its lines more at high angles. Raise this for
                  strongly mixed crystals. Larger values also let wrong phases fit.
                </p>
              </HelpTip>
            }
          />
          <NumberInput
            label="Position tolerance (° 2θ, empty = from the peak width)"
            value={settings.toleranceDeg}
            min={0.02}
            max={0.5}
            step={0.01}
            onChange={(v) =>
              (v === null || (v >= 0.02 && v <= 0.5)) && setSettings({ toleranceDeg: v })
            }
          />
        </div>
      </details>

      {busy ? (
        <p aria-busy="true">
          <progress value={progress} max={1} /> Searching the phase library…{' '}
          <button type="button" class="btn" onClick={stopIdentification}>
            Stop
          </button>
        </p>
      ) : (
        <p>
          <button
            type="button"
            class="btn btn-primary"
            disabled={!processed}
            onClick={() => void run(saved?.accepted ?? [])}
          >
            {result || saved ? 'Search again' : 'Identify phases'}
          </button>
        </p>
      )}
      <div role="status">
        {problem && (
          <p class="message is-warning">
            <strong>Not possible:</strong> {problem}
          </p>
        )}
        {status && !busy && <p class="field-hint">{status}</p>}
      </div>

      {saved && saved.phases.length > 0 && (
        <AcceptedPhases
          record={saved}
          disabled={busy}
          onRemove={remove}
          onDownload={() => table && downloadTable(table)}
        />
      )}

      {result && (
        <>
          {result.open.length === 0 ? (
            <p class="message is-info">
              <strong>Done:</strong> the accepted phases explain every peak that stands clear of the
              noise.
            </p>
          ) : (
            <p class="field-hint">
              {result.accepted.length > 0
                ? `Still unexplained: ${result.open.length} of ${result.peaks} peaks (${result.open
                    .slice(0, 8)
                    .map((x) => `${x.toFixed(2)}°`)
                    .join(', ')}${result.open.length > 8 ? ', …' : ''}). `
                : `${result.peaks} peaks used. `}
              {result.searched.toLocaleString('en')} phases searched
              {filterText && ` (${filterText})`}.
            </p>
          )}
          {result.open.length > 0 && (!best || best.strength === 'weak') && (
            <p class="message is-warning">
              <strong>Check:</strong> no {result.accepted.length > 0 && 'further '}phase of the
              library fits well. The phase may be missing from the library, or the remaining peaks
              are too few or too weak. Do not trust the list below without other evidence.
            </p>
          )}
          {matches.length > 0 && result.open.length > 0 && (
            <>
              <h4 class="phase-search-source">
                {result.accepted.length > 0 ? 'Best phases for the rest' : 'Best matches'}
              </h4>
              <ol class="phase-results" aria-label="Phases that fit, best first">
                {matches.slice(0, shown).map((m) => (
                  <MatchRow
                    key={m.phase.codId}
                    match={m}
                    alike={matches.filter((o) => m.alike.includes(o.phase.codId))}
                    selected={m.phase.codId === preview}
                    disabled={busy}
                    onPreview={() => setPreview(m.phase.codId)}
                    onAccept={() => void accept(m.phase)}
                  />
                ))}
              </ol>
              {matches.length > shown && (
                <button
                  type="button"
                  class="btn btn-quiet"
                  onClick={() => setShown(matches.length)}
                >
                  Show more ({matches.length - shown} left)
                </button>
              )}
              <PlotPanel
                sources={sources}
                settings={data.plot}
                onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
                labels={xrdLabels}
                xName="2θ"
                xUnit="°"
                exportName={`${pattern.name}-identification`}
                showOverlayOptions={false}
                lanes={lanes}
                lanesKey="Line height is the square root of the calculated intensity. Dashed lines are missing or far too weak in your pattern."
              />
            </>
          )}
        </>
      )}
    </section>
  );
}

interface MatchRowProps {
  match: PhaseMatch;
  alike: PhaseMatch[];
  selected: boolean;
  disabled: boolean;
  onPreview: () => void;
  onAccept: () => void;
}

function MatchRow({ match, alike, selected, disabled, onPreview, onAccept }: MatchRowProps) {
  const { phase } = match;
  const missing = match.lines
    .filter((l) => l.ratio !== null && l.ratio <= 0.35 && l.intensity >= 10)
    .sort((a, b) => b.intensity - a.intensity)
    .slice(0, 2);
  return (
    <li class={`phase-result${selected ? ' is-selected' : ''}`}>
      <div class="phase-result-text">
        <p class="phase-result-name">
          <strong>{phase.name}</strong>{' '}
          {phase.name !== phase.formula && (
            <span class="phase-result-formula">{phase.formula}</span>
          )}{' '}
          <span class={`identify-strength is-${match.strength}`}>
            {STRENGTH_TEXT[match.strength]}
          </span>
        </p>
        <p class="phase-result-meta">
          Figure of merit {match.fom.toFixed(0)} · {match.found} of {match.expected} expected lines
          found · zero shift {sign(match.shift, 2)}° · cell {sign(match.strain, 2)} %
          {missing.length > 0 &&
            ` · missing or too weak: ${missing.map((l) => `${formatHkl([l.hkl])} at ${l.twoTheta.toFixed(2)}°`).join(', ')}`}
        </p>
        <p class="phase-result-meta">
          {phase.spaceGroup.hm} ·{' '}
          <a
            href={`https://www.crystallography.net/cod/${phase.codId}.html`}
            target="_blank"
            rel="noopener noreferrer"
          >
            COD {phase.codId}
          </a>
        </p>
        {alike.length > 0 && (
          <p class="phase-result-meta">
            Cannot be told apart by its lines from{' '}
            {alike
              .slice(0, 4)
              .map((o) =>
                o.phase.name === o.phase.formula
                  ? o.phase.name
                  : `${o.phase.name} (${o.phase.formula})`,
              )
              .join(', ')}
            {alike.length > 4 && ` and ${alike.length - 4} more`}. Name the elements to decide.
          </p>
        )}
      </div>
      <div class="phase-result-action identify-actions">
        <button
          type="button"
          class="btn"
          aria-pressed={selected}
          aria-label={`Show the lines of ${phase.name}, COD ${phase.codId}`}
          onClick={onPreview}
        >
          {selected ? 'Lines shown' : 'Show lines'}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          disabled={disabled}
          aria-label={`Accept ${phase.name}, COD ${phase.codId}`}
          onClick={onAccept}
        >
          Accept
        </button>
      </div>
    </li>
  );
}

interface AcceptedPhasesProps {
  record: IdentificationRecord;
  disabled: boolean;
  onRemove: (codId: number) => void;
  onDownload: () => void;
}

function AcceptedPhases({ record, disabled, onRemove, onDownload }: AcceptedPhasesProps) {
  const amounts = record.phases.some((p) => p.percent !== null);
  return (
    <div class="identify-accepted">
      <h4 class="phase-search-source">
        Accepted phases{' '}
        <HelpTip term="the amounts">
          <p>
            Semi-quantitative weight percent by the reference intensity ratio (RIR) method: the
            strongest line of each phase is divided by its I/Ic, the calculated ratio to corundum in
            a 1:1 mixture, and the results are normalised to 100 %. Amorphous material and phases
            you have not accepted are not counted, so every amount is then too high.
          </p>
          <p>
            The ± is from the scatter of the line heights about the calculated ones. It does not
            include preferred orientation that shifts all lines alike, absorption differences
            between coarse grains, or the error of I/Ic. For quantitative amounts, refine the phases
            in the Rietveld step.
          </p>
        </HelpTip>
      </h4>
      <div class="table-scroll" tabIndex={0} role="region" aria-label="Accepted phases">
        <table class="peak-table">
          <thead>
            <tr>
              <th scope="col">Phase</th>
              <th scope="col">Match</th>
              {amounts && <th scope="col">Amount (wt%), semi-quantitative</th>}
              {amounts && <th scope="col">I/Ic</th>}
              <th scope="col">
                <span class="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {record.phases.map((p) => (
              <tr key={p.codId}>
                <td>
                  {p.name}
                  {p.name !== p.formula && ` (${p.formula})`}
                </td>
                <td>
                  {STRENGTH_TEXT[p.strength]}, {p.found} of {p.expected} lines
                </td>
                {amounts && <td>{p.percent === null ? '–' : percentText(p.percent, p.error)}</td>}
                {amounts && <td>{p.rir === null ? '–' : p.rir.toFixed(2)}</td>}
                <td>
                  <button
                    type="button"
                    class="btn btn-quiet"
                    disabled={disabled}
                    aria-label={`Remove ${p.name}, COD ${p.codId}`}
                    onClick={() => onRemove(p.codId)}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p class="field-hint">
        {amounts
          ? 'Amounts are of the crystalline phases listed here only. For quantitative amounts, use the Rietveld step.'
          : record.noAmounts}
      </p>
      <p>
        <button type="button" class="btn btn-quiet" onClick={onDownload}>
          Download as CSV
        </button>
      </p>
    </div>
  );
}
