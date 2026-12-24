import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DEFAULT_PROCESSING, type ProcessingSettings } from '../../core/xrd/process/pipeline';
import { ANODES } from '../../core/xrd/radiation';
import { phaseReference } from '../../core/xrd/reference/source';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import type { Hkl } from '../../core/xrd/rietveld/reflections';
import {
  DEFAULT_CHOICES,
  type RefineChoices,
  type RietveldInput,
  type RietveldResult,
} from '../../core/xrd/rietveld/refine';
import { rietveldMethods } from '../../core/xrd/rietveld/report';
import { Advanced } from '../../ui/Advanced';
import { HelpTip } from '../../ui/HelpTip';
import { PlotPanel } from '../../ui/plot/PlotPanel';
import type { ReferenceLane } from '../../ui/plot/ReferenceLanes';
import type { SeriesSource } from '../../ui/plot/series';
import type { StepContext } from '../../ui/wizard/types';
import {
  DEFAULT_OPTICS,
  DEFAULT_RIETVELD,
  processingFor,
  type RietveldState,
  type XrdData,
} from './data';
import { DEFAULT_BONDS } from './bondsReport';
import { RefinementCifButtons } from './RefinementCifButtons';
import { RietveldResults } from './RietveldResults';
import { RietveldSetup } from './RietveldSetup';
import { BondsSection } from './BondsSection';
import { DensitySection } from './DensitySection';
import { SeriesSection } from './SeriesSection';
import type { SeriesPattern, SeriesRequest } from '../../workers/rietveld.worker';
import { SubstitutionPanel, validSubstitutions } from './SubstitutionPanel';
import { parseRanges, polarisationOf } from './rietveldSettings';
import { xrdLabels } from './labels';
import { NumberInput } from './NumberInput';
import { RietveldClient } from './rietveldClient';
import { useProcessed } from './useProcessed';
import { useCandidatePhases } from './useReferencePhases';
import { ATOMIC_WEIGHTS } from './atomicWeights';

const PHASE_COLORS = [0, 1, 2, 3, 4, 5, 6];

const CHOICE_LABELS: [keyof RefineChoices, string, string][] = [
  ['zero', 'Zero shift', 'A constant 2θ offset of the instrument.'],
  [
    'displacement',
    'Sample displacement',
    'A 2θ shift that falls off as cos θ, from a sample surface above or below the focusing circle. It is strongly correlated with the zero shift: refine both only with a wide 2θ range.',
  ],
  ['cell', 'Unit cells', 'Cell lengths and angles, keeping the symmetry of each phase.'],
  ['width', 'Peak width W and shape η', 'The width of every peak and its Lorentzian fraction.'],
  ['widthSlope', 'Width against angle (U, V)', 'How the width changes with 2θ (Caglioti U and V).'],
  [
    'tch',
    'GSAS-II peak shape (TCH)',
    'Thompson–Cox–Hastings pseudo-Voigt, as in GSAS-II: a Gaussian width from U, V, W and a separate Lorentzian width X/cos θ + Y tan θ, instead of one width and a mixing η. Choose it to continue the refinement in GSAS-II with exactly the same peak shape.',
  ],
  [
    'asymmetry',
    'Peak asymmetry',
    'Lopsided peaks at low angles, from the beam spreading along the sample axis (Bérar–Baldinozzi P1 and P2). Turn it on only when the difference curve shows a wave under each low-angle peak.',
  ],
  [
    'axialDivergence',
    'Axial divergence (SH/L)',
    'The same low-angle asymmetry described physically, as in GSAS-II: the Finger–Cox–Jephcoat profile with one parameter SH/L, the sum of the sample and detector heights over the goniometer radius. It is an instrument property: refine it on a standard and keep it in the fixed instrument profile. Choose this or Peak asymmetry, not both.',
  ],
  [
    'orientation',
    'Preferred orientation',
    'March–Dollase correction along the direction you type for each phase below.',
  ],
  [
    'size',
    'Crystallite size',
    'Size broadening of each phase, as in GSAS-II: an extra Lorentzian width (180/π)·λ/(D cos θ), so D uses a Scherrer constant of 1 on the full width at half maximum. Fix the instrument profile from a standard (below) so that D is the sample’s own size.',
  ],
  [
    'strain',
    'Microstrain',
    'Strain broadening of each phase, as in GSAS-II: an extra width (180/π)·10⁻⁶·μ·tan θ, with μ the microstrain in GSAS-II’s units (10⁻⁶).',
  ],
  [
    'sampleMix',
    'Lorentzian fractions of size and strain',
    'How much of the size and strain broadening is Lorentzian (1, GSAS-II’s default) rather than Gaussian. Refine only with very good data.',
  ],
  [
    'transparency',
    'Sample transparency',
    'Peaks shifted to low angle because the X-rays go deep into a weakly absorbing sample (organic materials, polymers, light oxides): Δ2θ = T·sin 2θ. Correlated with the zero shift and the sample displacement.',
  ],
  [
    'overallB',
    'Overall displacement factor B',
    'Thermal vibration on top of the values in the reference structures. Strongly correlated with the background; refine it last and only with good data to high angle.',
  ],
  [
    'roughness',
    'Surface roughness',
    'Suortti correction (as in GSAS-II) for a rough or porous sample surface, which lowers the intensity at low angle. Without it a rough sample can give negative B values. Strongly correlated with B. Flat samples only.',
  ],
  [
    'absorption',
    'Capillary absorption μR',
    'Refines μR of a capillary sample (set the geometry under “Instrument, sample and quantification”). μR is strongly correlated with the displacement parameters B: prefer typing the value calculated from the composition, packing and capillary radius and keeping it fixed.',
  ],
  [
    'berarLelann',
    'Apply the Bérar–Lelann factor to the ±',
    'Not a refined parameter: every standard uncertainty (±), also those of bond lengths, weight fractions and series lines, is multiplied by the Bérar–Lelann factor of the fit, which allows for neighbouring points of the difference curve being correlated. Leave it off to compare the ± with GSAS-II, which reports them unmultiplied. Only meaningful when the intensities are raw counts.',
  ],
];

/** The cleaning steps switched on, in words, for the plot legend and the methods text. */
function cleaningNames(p: ProcessingSettings): string[] {
  return [
    p.zeroShift.enabled && `zero shift ${p.zeroShift.shiftDeg}°`,
    p.smoothing.enabled && 'smoothing',
    p.background.enabled && 'background removed',
    p.kAlpha2.enabled && 'Kα2 stripped',
  ].filter((s): s is string => typeof s === 'string');
}

/** "0 0 1", "001" or "1,0,0" as (h k l); null when empty or not three integers. */
function parseDirection(text: string): Hkl | null {
  const parts =
    text.trim().includes(' ') || text.includes(',')
      ? text.trim().split(/[\s,]+/)
      : [...text.trim()];
  if (parts.length !== 3) return null;
  const values = parts.map(Number);
  if (!values.every(Number.isInteger) || values.every((v) => v === 0)) return null;
  return values as Hkl;
}

type StructureChoice = 'positions' | 'occupancy' | 'biso' | 'aniso' | 'restraints';
const STRUCTURE_LABELS: [StructureChoice, string, string][] = [
  [
    'positions',
    'Atom positions',
    'Moves each atom only along the directions its site symmetry allows (an atom on a centre of symmetry does not move). Needs good data to high angle.',
  ],
  [
    'restraints',
    'Keep bond lengths (restraints)',
    'Adds each starting bond as an extra observation with σ = 0.02 Å, so the atoms cannot drift into unphysical positions. Recommended with lab data.',
  ],
  [
    'occupancy',
    'Site occupancies',
    'The fraction of each site that is filled. Only sites the file gives as partly filled (below 1) are refined; full sites stay at 1. Strongly correlated with B.',
  ],
  [
    'biso',
    'Atomic displacement B',
    'Thermal vibration of each atom (isotropic B = 8π²U). Atoms with anisotropic values in the file keep them. Replaces the overall B.',
  ],
  [
    'aniso',
    'Anisotropic displacement U_ij',
    'Direction-dependent vibration of every atom (isotropic atoms are converted), only in the directions the site symmetry allows. Needs excellent data to high angle; with lab data it is usually not justified.',
  ],
];

export function RietveldStep({ data, update }: StepContext<XrdData>) {
  const settings = data.rietveld ?? DEFAULT_RIETVELD;
  const set = (patch: Partial<RietveldState>) => update({ rietveld: { ...settings, ...patch } });
  const { phases, failed } = useCandidatePhases(data.material);
  const pattern = data.patterns.find((p) => p.id === settings.patternId) ?? data.patterns[0];
  const included = (phases ?? []).filter((p) => !settings.excluded.includes(p.id));
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const client = useRef<RietveldClient | null>(null);
  useEffect(() => {
    client.current = new RietveldClient();
    return () => client.current?.dispose();
  }, []);

  // The cleaned data without normalisation: scaling to 1 or 100 would spoil the 1/counts weights.
  const useCleaned = settings.useCleaned ?? true;
  const stored = pattern ? processingFor(data, pattern.id) : null;
  const cleaning = useMemo(
    () => stored && { ...stored, normalise: { ...stored.normalise, enabled: false } },
    [stored],
  );
  const { result: processed } = useProcessed(
    useCleaned && cleaning ? pattern : undefined,
    cleaning ?? DEFAULT_PROCESSING,
    data.radiation,
  );
  const cleaningSteps = cleaning ? cleaningNames(cleaning) : [];
  const measured = useMemo(
    () =>
      pattern && (!useCleaned || cleaningSteps.length === 0)
        ? { x: pattern.twoTheta, y: pattern.intensity, sigma: pattern.sigma }
        : processed && { x: processed.twoTheta, y: processed.intensity, sigma: undefined },
    [pattern, useCleaned, cleaningSteps.length, processed],
  );

  const lines = ANODES[data.radiation.anode];
  // Kα2 stripped from the data must not be put back by the model.
  const ratio =
    data.radiation.kAlpha1Only || (useCleaned && cleaning?.kAlpha2.enabled)
      ? 0
      : data.radiation.kAlpha2Ratio;
  const textureOf = (phase: ReferencePhase) =>
    settings.choices.orientation ? (settings.texture?.[phase.id] ?? 0) : 0;
  const orientationOf = (phase: ReferencePhase) =>
    textureOf(phase) > 0 ? null : parseDirection(settings.orientation[phase.id] ?? '');
  const axisOf = (phase: ReferencePhase): Hkl =>
    parseDirection(settings.axes?.[phase.id] ?? '') ?? [0, 0, 1];
  const uniaxial = Boolean(
    (settings.choices.size && settings.choices.sizeModel === 'uniaxial') ||
    (settings.choices.strain && settings.choices.strainModel === 'uniaxial'),
  );
  const optics = settings.optics ?? DEFAULT_OPTICS;
  const capillary = optics.capillary === true;
  const anomalous = optics.anomalous === true;
  const polarisation = polarisationOf(optics, lines.kAlpha1);
  const ranges = parseRanges(settings.excludedRanges ?? '');
  // A cell from indexing has no structure and equal starting intensities: always Le Bail.
  const isIndexed = (phase: ReferencePhase) => phase.origin?.kind === 'indexed';
  const leBail = [
    ...(settings.leBail ?? []).filter((id) => !included.some((p) => p.id === id && isIndexed(p))),
    ...included.filter(isIndexed).map((p) => p.id),
  ];
  const instrument = settings.instrument ?? null;
  const standard = settings.standard ?? null;
  const standardPhase = standard && included.find((p) => p.id === standard.phaseId);
  // The TCH profile is needed for a fixed instrument and for size and strain broadening.
  const tchForced = Boolean(instrument || settings.choices.size || settings.choices.strain);
  const sharedParts = [
    included.map((p) => [p.id, orientationOf(p), textureOf(p), uniaxial && axisOf(p)]),
    settings.choices,
    settings.backgroundTerms,
    settings.from,
    settings.to,
    data.radiation,
    polarisation,
    optics.variableSlit,
    capillary && optics.muR,
    anomalous,
    ranges,
    instrument?.profile,
    leBail.filter((id) => included.some((p) => p.id === id)),
    standardPhase && standard?.percent,
    included.map((p) => validSubstitutions(p, settings.substitutions?.[p.id])),
  ];
  // The single refinement's key keeps its order from before the series existed (saved results).
  const key = JSON.stringify([
    pattern?.id,
    ...sharedParts.slice(0, 6),
    useCleaned && cleaning,
    ...sharedParts.slice(6),
  ]);
  const seriesKey = JSON.stringify([
    sharedParts,
    useCleaned,
    data.patterns.map((p) => useCleaned && processingFor(data, p.id)),
  ]);
  const result: RietveldResult | null =
    settings.result?.outcome.ok === true ? settings.result.outcome : null;
  const stale = settings.result !== null && settings.result.key !== key;

  const methodsOf = (outcome: RietveldResult) =>
    `${rietveldMethods({
      result: outcome,
      choices: settings.choices,
      backgroundTerms: settings.backgroundTerms,
      phases: outcome.phases.map((r) => {
        const phase = included.find((p) => p.id === r.id);
        return { name: r.name, reference: phase ? phaseReference(phase) : 'reference structure' };
      }),
      radiation:
        ratio > 0
          ? `${data.radiation.anode} Kα1/Kα2 radiation (λ = ${lines.kAlpha1}, ${lines.kAlpha2} Å, intensity ratio ${ratio})`
          : `${data.radiation.anode} Kα1 radiation (λ = ${lines.kAlpha1} Å)`,
      ...(optics.monochromator === 'graphite' && {
        monochromator: 'a graphite (002) diffracted-beam monochromator',
      }),
      ...(optics.monochromator === 'germanium' && {
        monochromator: 'a germanium (111) incident-beam monochromator',
      }),
      variableSlit: optics.variableSlit,
      capillary,
      fileWeights: Boolean(measured?.sigma),
      ...(instrument && { instrumentSource: instrument.source }),
    })} ${
      useCleaned && cleaningSteps.length > 0
        ? `The refinement was made on the cleaned data (${cleaningSteps.join(', ')}), so R_exp and χ² do not follow counting statistics exactly.`
        : 'The refinement was made on the unprocessed data.'
    }`;

  /** Everything but the data: the same for the single refinement and every pattern of a series. */
  const sharedInput = (): Omit<RietveldInput, 'x' | 'y'> => ({
    wavelengths: {
      kAlpha1: lines.kAlpha1,
      kAlpha2: lines.kAlpha2,
      ratio,
      polarisation,
      variableSlit: optics.variableSlit,
      ...(capillary && { capillary: true }),
    },
    ...(capillary && { muR: optics.muR ?? 0 }),
    phases: included.map((p) => ({
      id: p.id,
      name: p.name,
      crystalSystem: p.crystalSystem,
      cell: p.cell,
      peaks: p.peaks,
      ...(p.cellContents && { cellContents: p.cellContents }),
      ...(p.structure && { structure: p.structure }),
      orientation: settings.choices.orientation ? orientationOf(p) : null,
      ...(textureOf(p) > 0 && { textureOrder: textureOf(p) }),
      spaceGroupNumber: p.spaceGroup.number,
      sizeAxis: axisOf(p),
      strainAxis: axisOf(p),
      ...(leBail.includes(p.id) && { leBail: true }),
      ...(!leBail.includes(p.id) && {
        substitutions: validSubstitutions(p, settings.substitutions?.[p.id]),
      }),
    })),
    choices: settings.choices,
    backgroundTerms: settings.backgroundTerms,
    atomicWeights: ATOMIC_WEIGHTS,
    ...(instrument && { instrument: instrument.profile }),
    ...(ranges && ranges.length > 0 && { excluded: ranges }),
    ...(standardPhase &&
      standard?.percent != null && {
        standard: { phaseId: standardPhase.id, fraction: standard.percent / 100 },
      }),
  });

  /** One pattern of a series, with its own cleaning and the Kα2 ratio that goes with it. */
  const seriesPattern = (id: string, value: number): SeriesPattern | null => {
    const p = data.patterns.find((q) => q.id === id);
    if (!p) return null;
    const own = processingFor(data, id);
    const stripped = useCleaned && own.kAlpha2.enabled;
    return {
      id,
      name: p.name,
      value,
      twoTheta: p.twoTheta,
      intensity: p.intensity,
      cleaning: useCleaned ? { ...own, normalise: { ...own.normalise, enabled: false } } : null,
      ratio: data.radiation.kAlpha1Only || stripped ? 0 : data.radiation.kAlpha2Ratio,
    };
  };
  const seriesRequest = (patterns: SeriesPattern[], copyForward: boolean): SeriesRequest | null =>
    included.length === 0
      ? null
      : {
          base: sharedInput(),
          patterns,
          radiation: data.radiation,
          from: settings.from ?? -Infinity,
          to: settings.to ?? Infinity,
          copyForward,
        };

  const run = async () => {
    if (!measured || included.length === 0 || !client.current) return;
    const lo = settings.from ?? -Infinity;
    const hi = settings.to ?? Infinity;
    const keep: number[] = [];
    measured.x.forEach((x, i) => {
      if (x >= lo && x <= hi) keep.push(i);
    });
    const input: RietveldInput = {
      x: Float64Array.from(keep, (i) => measured.x[i] as number),
      y: Float64Array.from(keep, (i) => measured.y[i] as number),
      ...(measured.sigma && {
        sigma: Float64Array.from(keep, (i) => measured.sigma?.[i] as number),
      }),
      ...sharedInput(),
    };
    setError(null);
    setStage('Starting');
    const outcome = await client.current.refine(
      input,
      setStage,
      anomalous ? data.radiation.anode : undefined,
    );
    setStage(null);
    if (!outcome) return;
    if (!outcome.ok) setError(outcome.error);
    else set({ result: { key, outcome, methods: methodsOf(outcome) } });
  };

  const colorOf = (id: string) =>
    PHASE_COLORS[
      Math.max(
        0,
        included.findIndex((p) => p.id === id),
      ) % PHASE_COLORS.length
    ] as number;
  const unit = pattern?.intensityUnit === 'counts' ? 'counts' : 'cps';
  const sources = useMemo<SeriesSource[]>(() => {
    if (!pattern) return [];
    if (!result)
      return measured
        ? [
            {
              id: 'obs',
              name: useCleaned ? `${pattern.name} (cleaned)` : pattern.name,
              x: measured.x,
              y: measured.y,
              unit,
              colorIndex: 7,
            },
          ]
        : [];
    const x = Float64Array.from(result.x);
    return [
      {
        id: 'obs',
        name: 'Measured',
        x,
        y: Float64Array.from(result.observed),
        unit,
        colorIndex: 7,
      },
      {
        id: 'calc',
        name: 'Calculated',
        x,
        y: Float64Array.from(result.calculated),
        unit,
        colorIndex: 1,
      },
      {
        id: 'bg',
        name: 'Background',
        x,
        y: Float64Array.from(result.background),
        unit,
        colorIndex: 6,
        dashed: true,
      },
    ];
  }, [pattern, result, unit, measured, useCleaned]);
  const residual = useMemo<SeriesSource | undefined>(
    () =>
      result
        ? {
            id: 'diff',
            name: 'Measured − calculated',
            x: Float64Array.from(result.x),
            y: Float64Array.from(result.observed, (v, i) => v - (result.calculated[i] as number)),
            unit,
            colorIndex: 7,
          }
        : undefined,
    [result, unit],
  );
  const lanes = useMemo<ReferenceLane[]>(
    () =>
      (result?.phases ?? []).map((phase) => ({
        id: phase.id,
        name: `${phase.name} (refined positions)`,
        colorIndex: colorOf(phase.id),
        lines: phase.ticks.map((t) => ({ x: t.twoTheta, height: 0.6 })),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- colours follow the result's phases
    [result],
  );

  if (!pattern) return <p>No patterns are loaded. Go back to Upload to add one.</p>;
  if (data.material.candidates.length === 0)
    return (
      <p class="message is-info">
        <strong>Note:</strong> no candidate phase is chosen, so there is nothing to refine. Choose
        phases in the Material step, or skip this optional step with Next.
      </p>
    );
  if (failed)
    return (
      <p class="message is-error">
        <strong>Problem:</strong> the reference phases could not be loaded. Reload the page, or skip
        this optional step.
      </p>
    );

  return (
    <div class="rietveld-step">
      <p class="message is-info">
        <strong>Optional.</strong> Fits the whole calculated pattern of your phases to the measured
        one: scale, background, zero shift, cell and peak shape, and weight fractions for mixtures.
        Atom positions stay as in the reference unless you turn on structure refinement under What
        to refine. Skip it with Next if you only need peak fitting.{' '}
        <HelpTip term="Rietveld refinement">
          <p>
            Every reflection of every phase is drawn with a peak shape whose width follows FWHM² = U
            tan²θ + V tanθ + W, and its intensity comes from the reference structure. The parameters
            are refined in stages by weighted least squares (weights 1/counts). By default it uses
            your cleaned data from the Clean step (without normalisation), so the plot matches what
            you prepared; a background and zero shift are still refined on top. Smoothing and
            background removal change the counting statistics, so R_exp and χ² are then only
            indicative; for strict statistics refine the uploaded data instead.
          </p>
        </HelpTip>
      </p>

      {pattern.synthetic && (
        <p class="field-hint">
          The example patterns are calculated from the zinc oxide structure (COD 1577381), so that
          phase fits them. A measured pattern never fits this cleanly.
        </p>
      )}

      {data.patterns.length > 1 && (
        <label class="inline-field">
          Pattern
          <select
            value={pattern.id}
            onChange={(e) => set({ patternId: e.currentTarget.value, result: null })}
          >
            {data.patterns.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <fieldset class="method-choice">
        <legend>Data to refine</legend>
        <label class="check">
          <input
            type="radio"
            name="rietveld-data"
            checked={useCleaned}
            onChange={() => set({ useCleaned: true })}
          />
          Cleaned data from the Clean step
          {cleaningSteps.length > 0
            ? ` (${cleaningSteps.join(', ')})`
            : ' (no cleaning switched on)'}
        </label>
        <label class="check">
          <input
            type="radio"
            name="rietveld-data"
            checked={!useCleaned}
            onChange={() => set({ useCleaned: false })}
          />
          Uploaded data, unprocessed (strict counting statistics)
        </label>
      </fieldset>

      <fieldset class="rietveld-phases">
        <legend>Phases to refine</legend>
        {!phases && <p aria-busy="true">Loading the reference phases…</p>}
        {(phases ?? []).map((phase) => (
          <label key={phase.id} class="check">
            <input
              type="checkbox"
              checked={!settings.excluded.includes(phase.id)}
              onChange={(e) =>
                set({
                  excluded: e.currentTarget.checked
                    ? settings.excluded.filter((id) => id !== phase.id)
                    : [...settings.excluded, phase.id],
                })
              }
            />
            {phase.name} <span class="field-hint">({phaseReference(phase)})</span>
          </label>
        ))}
        {(phases ?? []).length > 0 && (
          <Advanced id="rietveld-lebail" title="Le Bail fit (no structure)">
            <p class="field-hint">
              In a Le Bail fit the peak intensities are taken from your data instead of the
              reference structure, so only the cell and the peak shape are refined. Use it for the
              lattice parameters of a doped or substituted material whose intensities no longer
              match the reference, or for a phase with no reliable structure. It gives no weight
              fraction.{' '}
              <HelpTip term="Le Bail fit">
                <p>
                  A. Le Bail, H. Duroy and J. L. Fourquet, Mat. Res. Bull. 23 (1988) 447. The
                  intensities are extracted again after every refinement stage until R_wp stops
                  falling. A good Le Bail fit shows that the cell and the peak positions agree with
                  the data; it does not prove that the phase is right.
                </p>
              </HelpTip>
            </p>
            {included.map((phase) => (
              <label key={phase.id} class="check">
                <input
                  type="checkbox"
                  checked={leBail.includes(phase.id)}
                  disabled={isIndexed(phase)}
                  onChange={(e) =>
                    set({
                      leBail: e.currentTarget.checked
                        ? [...(settings.leBail ?? []), phase.id]
                        : (settings.leBail ?? []).filter((id) => id !== phase.id),
                    })
                  }
                />
                {phase.name}: Le Bail
                {isIndexed(phase) && (
                  <span class="field-hint"> (always, for a cell from indexing)</span>
                )}
              </label>
            ))}
          </Advanced>
        )}
      </fieldset>

      <div class="export-actions">
        {stage === null ? (
          <button
            type="button"
            class="btn btn-primary"
            disabled={included.length === 0 || !measured}
            onClick={() => void run()}
          >
            {result ? 'Refine again' : 'Refine'}
          </button>
        ) : (
          <button type="button" class="btn" onClick={() => client.current?.cancel()}>
            Cancel
          </button>
        )}
        <p class="export-status" role="status" aria-live="polite">
          {stage !== null
            ? `${stage}…`
            : stale
              ? 'Settings changed since the last refinement. Refine again to update the results.'
              : ''}
        </p>
      </div>
      {error && <p class="message is-warning">{error}</p>}

      <Advanced id="rietveld-choices" title="What to refine">
        <p class="field-hint">
          Scale factors and background are always refined. Parameters are released in the order
          listed.
        </p>
        <div class="rietveld-choices">
          {CHOICE_LABELS.map(([choice, label, help]) => (
            <label key={choice} class="check">
              <input
                type="checkbox"
                checked={settings.choices[choice] === true || (choice === 'tch' && tchForced)}
                disabled={
                  (choice === 'tch' && tchForced) ||
                  (choice === 'sampleMix' && !settings.choices.size && !settings.choices.strain) ||
                  (choice === 'axialDivergence' && (instrument?.profile.shl ?? 0) > 0) ||
                  (choice === 'absorption' && !capillary) ||
                  (choice === 'roughness' && capillary) ||
                  (instrument !== null && (choice === 'width' || choice === 'widthSlope'))
                }
                onChange={(e) =>
                  set({ choices: { ...settings.choices, [choice]: e.currentTarget.checked } })
                }
              />
              {label}{' '}
              <HelpTip term={label.toLowerCase()}>
                <p>{help}</p>
              </HelpTip>
            </label>
          ))}
        </div>
        {(settings.choices.size || settings.choices.strain) && (
          <div class="radiation-fields">
            {settings.choices.size && (
              <label class="inline-field">
                <span>
                  Size model{' '}
                  <HelpTip term="uniaxial size">
                    <p>
                      Isotropic: one crystallite size for every direction. Uniaxial (GSAS-II’s): one
                      size along an axis you choose (for example 0 0 1 for platelets or needles of a
                      hexagonal phase) and one across it; each reflection gets the size for its
                      direction.
                    </p>
                  </HelpTip>
                </span>
                <select
                  aria-label="Size model"
                  value={settings.choices.sizeModel ?? 'isotropic'}
                  onChange={(e) =>
                    set({
                      choices: {
                        ...settings.choices,
                        sizeModel: e.currentTarget.value as 'isotropic' | 'uniaxial',
                      },
                    })
                  }
                >
                  <option value="isotropic">Isotropic</option>
                  <option value="uniaxial">Uniaxial (along an axis)</option>
                </select>
              </label>
            )}
            {settings.choices.strain && (
              <label class="inline-field">
                <span>
                  Microstrain model{' '}
                  <HelpTip term="generalized microstrain">
                    <p>
                      Isotropic: one microstrain. Uniaxial: one along an axis, one across it.
                      Generalized (Stephens, as in GSAS-II): the strain may differ in every
                      direction the crystal symmetry allows, with 2 (cubic) to 15 (triclinic)
                      coefficients S_hkl. It starts from the isotropic result. Use it only when the
                      difference curve shows widths that do not follow 2θ smoothly, and with good
                      data.
                    </p>
                  </HelpTip>
                </span>
                <select
                  aria-label="Microstrain model"
                  value={settings.choices.strainModel ?? 'isotropic'}
                  onChange={(e) =>
                    set({
                      choices: {
                        ...settings.choices,
                        strainModel: e.currentTarget.value as
                          'isotropic' | 'uniaxial' | 'generalized',
                      },
                    })
                  }
                >
                  <option value="isotropic">Isotropic</option>
                  <option value="uniaxial">Uniaxial (along an axis)</option>
                  <option value="generalized">Generalized (Stephens)</option>
                </select>
              </label>
            )}
          </div>
        )}
        {uniaxial &&
          included.map((phase) => (
            <label key={phase.id} class="inline-field">
              {phase.name}: axis of the uniaxial model (h k l)
              <input
                value={settings.axes?.[phase.id] ?? ''}
                placeholder="0 0 1"
                aria-invalid={
                  (settings.axes?.[phase.id] ?? '').trim() !== '' &&
                  !parseDirection(settings.axes?.[phase.id] ?? '')
                }
                onInput={(e) =>
                  set({ axes: { ...settings.axes, [phase.id]: e.currentTarget.value } })
                }
              />
            </label>
          ))}
        <fieldset class="method-choice">
          <legend>Structure refinement (advanced)</legend>
          <p class="message is-warning">
            <strong>Check:</strong> a laboratory powder pattern rarely has enough information to
            refine a structure. These are released only after the basic refinement has converged.
            Treat the results as estimates and check the bond lengths.
          </p>
          {STRUCTURE_LABELS.map(([choice, label, help]) => (
            <label key={choice} class="check">
              <input
                type="checkbox"
                checked={settings.choices[choice] === true}
                disabled={choice === 'restraints' && !settings.choices.positions}
                onChange={(e) =>
                  set({ choices: { ...settings.choices, [choice]: e.currentTarget.checked } })
                }
              />
              {label}{' '}
              <HelpTip term={label.toLowerCase()}>
                <p>{help}</p>
              </HelpTip>
            </label>
          ))}
        </fieldset>
        {settings.choices.orientation &&
          included.map((phase) => (
            <div key={phase.id} class="radiation-fields">
              <label class="inline-field">
                <span>
                  {phase.name}: orientation model{' '}
                  <HelpTip term="preferred orientation model">
                    <p>
                      March–Dollase needs one direction (h k l) along which the crystallites line
                      up, for example 0 0 1 for platelets of a hexagonal phase. Spherical harmonics
                      (GSAS-II's model, cylindrical sample symmetry) needs no direction: it fits a
                      smooth correction over all directions the crystal symmetry allows. A higher
                      order follows a stronger texture with more coefficients; start at 4 and go up
                      only if the fit improves clearly. A lab pattern rarely supports more than
                      order 8.
                    </p>
                  </HelpTip>
                </span>
                <select
                  aria-label={`${phase.name}: orientation model`}
                  value={String(settings.texture?.[phase.id] ?? 0)}
                  onChange={(e) =>
                    set({
                      texture: { ...settings.texture, [phase.id]: Number(e.currentTarget.value) },
                    })
                  }
                >
                  <option value="0">March–Dollase</option>
                  {[2, 4, 6, 8, 10, 12, 14, 16].map((order) => (
                    <option key={order} value={String(order)}>
                      Spherical harmonics, order {order}
                    </option>
                  ))}
                </select>
              </label>
              {textureOf(phase) === 0 && (
                <label class="inline-field">
                  {phase.name}: preferred direction (h k l)
                  <input
                    value={settings.orientation[phase.id] ?? ''}
                    placeholder="for example 0 0 1; empty for none"
                    aria-invalid={
                      (settings.orientation[phase.id] ?? '').trim() !== '' && !orientationOf(phase)
                    }
                    onInput={(e) =>
                      set({
                        orientation: { ...settings.orientation, [phase.id]: e.currentTarget.value },
                      })
                    }
                  />
                </label>
              )}
            </div>
          ))}
        <div class="radiation-fields">
          <NumberInput
            label="Background terms"
            value={settings.backgroundTerms}
            min={2}
            max={12}
            step={1}
            onChange={(v) => v !== null && set({ backgroundTerms: Math.round(v) })}
          />
          <NumberInput
            label="From 2θ (°)"
            value={settings.from}
            onChange={(v) => set({ from: v })}
          />
          <NumberInput label="To 2θ (°)" value={settings.to} onChange={(v) => set({ to: v })} />
        </div>
        <button
          type="button"
          class="btn btn-quiet"
          onClick={() =>
            set({
              choices: DEFAULT_CHOICES,
              backgroundTerms: DEFAULT_RIETVELD.backgroundTerms,
              from: null,
              to: null,
            })
          }
        >
          Reset to defaults
        </button>
        {tchForced && (
          <p class="field-hint">
            The GSAS-II peak shape (TCH) is used because a fixed instrument profile or size and
            strain need its separate Gaussian and Lorentzian widths.
            {instrument && ' The instrument widths are fixed, so W, η, U and V are not refined.'}
          </p>
        )}
      </Advanced>

      <SubstitutionPanel settings={settings} set={set} phases={included} />

      <RietveldSetup
        settings={settings}
        set={set}
        phases={included}
        lambda={lines.kAlpha1}
        result={result}
        patternName={pattern.name}
      />

      <PlotPanel
        sources={sources}
        settings={data.plot}
        onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
        labels={xrdLabels}
        xName="2θ"
        xUnit="°"
        exportName={`${pattern.name}-rietveld`}
        showOverlayOptions={false}
        lanes={lanes}
        {...(residual && {
          residual,
          lowerAxis: { y: 'Meas. − calc.', description: 'Measured minus calculated pattern.' },
        })}
      />

      {result && (
        <RietveldResults
          result={result}
          methods={settings.result?.methods ?? ''}
          name={pattern.name}
        >
          <RefinementCifButtons
            result={result}
            phases={included}
            methods={settings.result?.methods ?? ''}
            radiation={{
              anode: data.radiation.anode,
              kAlpha1: lines.kAlpha1,
              kAlpha2: ratio > 0 ? { wavelength: lines.kAlpha2, ratio } : null,
            }}
            capillary={capillary}
            bondTolerance={(settings.bonds ?? DEFAULT_BONDS).tolerance}
          />
        </RietveldResults>
      )}

      {result && <BondsSection result={result} name={pattern.name} settings={settings} set={set} />}

      {result && (
        <DensitySection
          result={result}
          phases={included}
          name={pattern.name}
          settings={settings}
          set={set}
        />
      )}

      {data.patterns.length > 1 && (
        <SeriesSection
          data={data}
          update={update}
          settings={settings}
          set={set}
          client={client.current}
          request={seriesRequest}
          pattern={seriesPattern}
          settingsKey={seriesKey}
          {...(anomalous && { anomalous: data.radiation.anode })}
        />
      )}
    </div>
  );
}
