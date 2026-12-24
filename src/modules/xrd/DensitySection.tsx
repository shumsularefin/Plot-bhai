import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import type { RietveldPhaseResult, RietveldResult } from '../../core/xrd/rietveld/refine';
import { grdFile, type DensityPeak, type PeakReading } from '../../core/xrd/structure/density';
import { niceStep, suggestedStep } from '../../core/xrd/structure/densitySection';
import { cellAtoms, crystalFromStored } from '../../core/xrd/structure/geometry';
import { shelxHkl, type StructureFactorList } from '../../core/xrd/structure/structureFactors';
import type { PhaseDensity } from '../../workers/density.worker';
import { Advanced } from '../../ui/Advanced';
import { HelpTip } from '../../ui/HelpTip';
import { downloadBlob, fileStem } from '../../ui/plot/export';
import { downloadCsv } from './csv';
import type { DensitySettings, RietveldState } from './data';
import { densityOf } from './densityClient';
import { DensityPlot } from './DensityPlot';
import { TableBox } from './MethodDetails';
import { NumberInput } from './NumberInput';
import './density.css';

const MAPS: [DensitySettings['map'], string][] = [
  ['difference', 'Difference (observed − calculated)'],
  ['observed', 'Observed (Fo)'],
  ['calculated', 'Calculated (Fc)'],
];

const READINGS: Record<PeakReading, (height: number) => string> = {
  missing: () => 'Possible missing atom here',
  'at-atom': (h) =>
    h > 0
      ? 'More electrons than the atom here has: check its element, occupancy and B'
      : 'Fewer electrons than the atom here has: check its element, occupancy and B',
  'near-atom': (h) =>
    h > 0
      ? 'Too close for another atom: ripple, or displacement of the atom'
      : 'Hole: ripple, or displacement of a nearby atom',
  weak: () => 'Within the noise of the map',
};

interface DensitySectionProps {
  result: RietveldResult;
  phases: readonly ReferencePhase[];
  name: string;
  settings: RietveldState;
  set: (patch: Partial<RietveldState>) => void;
}

/**
 * Observed structure factors of a refined phase as a reflection file, and electron density maps
 * with the peaks of the difference map (Rietveld step, Advanced).
 */
export function DensitySection({ result, phases, name, settings, set }: DensitySectionProps) {
  const saved = settings.density;
  const phase =
    result.phases.find((p) => p.id === saved?.phaseId) ??
    result.phases.find((p) => phases.some((r) => r.id === p.id && r.structure)) ??
    result.phases[0];
  const reference = phases.find((p) => p.id === phase?.id);
  const wanted = saved !== undefined;
  const [answer, setAnswer] = useState<
    { phase: RietveldPhaseResult; value: PhaseDensity | { error: string } } | undefined
  >();
  useEffect(() => {
    if (!wanted || !phase || !reference) return;
    let live = true;
    void densityOf({
      phase,
      crystalSystem: reference.crystalSystem,
      structure: reference.structure ?? null,
    }).then((value) => live && setAnswer({ phase, value }));
    return () => {
      live = false;
    };
  }, [wanted, phase, reference]);
  if (!phase || !reference) return null;

  const show = (patch: Partial<DensitySettings>) =>
    set({
      density: {
        phaseId: phase.id,
        map: 'difference',
        axis: 2,
        height: 0,
        ...saved,
        ...patch,
      },
    });
  const value = wanted && answer?.phase === phase ? answer.value : undefined;
  const old = !(phase.reflections ?? []).some((r) => r.iObsSu !== undefined);

  return (
    <Advanced id="rietveld-density" title="Observed structure factors and electron density">
      <p class="field-hint">
        The observed intensity of every reflection as |F|², and maps of the electrons in the unit
        cell calculated from them.{' '}
        <HelpTip term="electron density map">
          <p>
            X-rays are scattered by electrons, so the measured reflections add up to a map with a
            peak at every atom. The difference map shows where the measurement has more (peaks) or
            fewer (holes) electrons than the refined structure. A strong peak far from every atom
            can be an atom the structure lacks, for example water in a channel.
          </p>
        </HelpTip>
      </p>
      <p class="message is-info">
        A powder pattern gives only the total of overlapped reflections. The split between them, and
        all phases, come from the structure model, so these maps lean towards the model. Use a peak
        as a hint to test in a new refinement, not as proof of an atom.
      </p>
      {old ? (
        <p class="message is-warning">
          This refinement was saved by an older version. Refine again to calculate the structure
          factors.
        </p>
      ) : (
        <div class="radiation-fields">
          {result.phases.length > 1 && (
            <label class="inline-field">
              Phase
              <select value={phase.id} onChange={(e) => show({ phaseId: e.currentTarget.value })}>
                {result.phases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!wanted && (
            <button type="button" class="btn btn-primary" onClick={() => show({})}>
              Calculate structure factors and maps
            </button>
          )}
        </div>
      )}
      {wanted && !old && !value && <p role="status">Calculating…</p>}
      {value && 'error' in value && (
        <p class="message is-error" role="alert">
          The structure factors could not be calculated: {value.error}.
        </p>
      )}
      {value && !('error' in value) && saved && (
        <>
          <Factors
            list={value.list}
            phase={phase}
            name={name}
            hasModel={value.structure !== null}
          />
          <Maps value={value} phase={phase} name={name} settings={saved} show={show} />
        </>
      )}
    </Advanced>
  );
}

function Factors({
  list,
  phase,
  name,
  hasModel,
}: {
  list: StructureFactorList;
  phase: RietveldPhaseResult;
  name: string;
  hasModel: boolean;
}) {
  const own = list.rows.filter((r) => r.isolation >= 0.5).length;
  const stem = `${name}-${phase.name}`;
  const origin = phase.leBail
    ? 'extracted in the Le Bail fit'
    : 'from the Rietveld partition of the observed intensity';
  if (list.rows.length === 0)
    return <p class="message is-warning">This phase has no reflection in the refined range.</p>;
  return (
    <>
      <p>
        {list.rows.length} independent reflections down to d = {list.dMin.toFixed(3)} Å, {origin}.{' '}
        {own} of them carry at least half of the intensity at their place; the others are mostly
        covered by neighbours, which their uncertainty includes.
        {Number.isFinite(list.rF) && ` R(F) = ${(100 * list.rF).toFixed(2)} %.`}
      </p>
      <div class="export-actions">
        <button
          type="button"
          class="btn"
          onClick={() =>
            downloadBlob(
              new Blob(
                [
                  shelxHkl(list, [
                    `${phase.name}, F squared and sigma ${origin} (Plot Bhai).`,
                    'Powder data: overlapped reflections are not independent measurements.',
                  ]),
                ],
                { type: 'text/plain' },
              ),
              `${fileStem(stem)}.hkl`,
            )
          }
        >
          Download reflection file (.hkl)
        </button>
        <button
          type="button"
          class="btn"
          onClick={() =>
            downloadCsv(
              `${stem}-structure-factors`,
              `Structure factors ${origin}, ${hasModel ? 'electron units^2, without anomalous dispersion' : 'arbitrary scale'}. Isolation is the share of the net pattern under the reflection that is its own.`,
              list.rows,
              [
                { header: 'h', value: (r) => r.hkl[0] },
                { header: 'k', value: (r) => r.hkl[1] },
                { header: 'l', value: (r) => r.hkl[2] },
                { header: 'Multiplicity', value: (r) => r.members.length },
                { header: 'd (A)', value: (r) => r.d },
                { header: '2theta Ka1 (deg)', value: (r) => r.twoTheta },
                { header: 'Fo^2', value: (r) => r.fo2 },
                { header: 's.u. Fo^2', value: (r) => r.sigma },
                { header: 'Fc^2', value: (r) => (Number.isFinite(r.fc2) ? r.fc2 : '') },
                {
                  header: 'Phase (deg)',
                  value: (r) => (Number.isFinite(r.phase) ? r.phase : ''),
                },
                { header: 'Isolation', value: (r) => r.isolation },
              ],
            )
          }
        >
          Download structure factors CSV
        </button>
      </div>
      <p class="field-hint">
        The .hkl file is in the SHELX HKLF 4 format: h, k, l, F² and its standard uncertainty.
      </p>
    </>
  );
}

function Maps({
  value,
  phase,
  name,
  settings,
  show,
}: {
  value: PhaseDensity;
  phase: RietveldPhaseResult;
  name: string;
  settings: DensitySettings;
  show: (patch: Partial<DensitySettings>) => void;
}) {
  const { density, structure, cell } = value;
  const atoms = useMemo(
    () => (structure ? cellAtoms(crystalFromStored(cell, structure)) : []),
    [structure, cell],
  );
  if (!density || !structure)
    return (
      <p class="message is-info">
        A map needs phases, which come from atoms. This phase has only a cell, so there are
        structure factors but no map.
      </p>
    );
  const map = density.maps[settings.map];
  const suggested = suggestedStep(map, density.oxygenHeight);
  const step = settings.step?.[settings.map] ?? suggested;
  const difference = settings.map === 'difference';
  const missing = density.peaks.some((p) => p.reading === 'missing');
  const through = [
    ...structure.atoms.map((a) => ({ key: a.label, text: a.label, x: a.x })),
    ...density.peaks.map((p, i) => ({ key: `peak ${i + 1}`, text: `Peak ${i + 1}`, x: p.x })),
  ];
  const stem = `${name}-${phase.name}`;
  const wrap = (v: number) => Number((v - Math.floor(v)).toFixed(4));
  return (
    <>
      <div class="radiation-fields">
        <label class="inline-field">
          Map
          <select
            value={settings.map}
            onChange={(e) => show({ map: e.currentTarget.value as DensitySettings['map'] })}
          >
            {MAPS.map(([id, text]) => (
              <option key={id} value={id}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label class="inline-field">
          Section across
          <select
            value={String(settings.axis)}
            onChange={(e) => show({ axis: Number(e.currentTarget.value) as 0 | 1 | 2 })}
          >
            <option value="0">a (x fixed)</option>
            <option value="1">b (y fixed)</option>
            <option value="2">c (z fixed)</option>
          </select>
        </label>
        <NumberInput
          label="Height (0 to 1)"
          value={settings.height}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => v !== null && show({ height: Math.min(1, Math.max(0, v)) })}
        />
        <label class="inline-field">
          Plane through
          <select
            value=""
            onChange={(e) => {
              const target = through.find((t) => t.key === e.currentTarget.value);
              if (target) show({ height: wrap(target.x[settings.axis]) });
            }}
          >
            <option value="">Choose an atom or peak</option>
            {through.map((t) => (
              <option key={t.key} value={t.key}>
                {t.text}
              </option>
            ))}
          </select>
        </label>
        <NumberInput
          label="Contour step (e/Å³)"
          value={step}
          min={0}
          step={niceStep(suggested / 5)}
          onChange={(v) => {
            // An emptied or zero field goes back to the suggested step.
            const next = v !== null && v > 0 ? v : suggested;
            show({ step: { ...settings.step, [settings.map]: next } });
          }}
        />
      </div>
      <label class="slider-field">
        Move the plane
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={settings.height}
          onInput={(e) => show({ height: Number(e.currentTarget.value) })}
        />
      </label>
      <DensityPlot
        map={map}
        cell={cell}
        axis={settings.axis}
        height={settings.height}
        step={Math.max(step, map.max / 500, 1e-6)}
        atoms={atoms}
        ops={structure.ops}
        peaks={difference ? density.peaks : []}
        title={`${stem}-${settings.map}-density`}
      />

      <h4 class="export-title">Peaks and holes of the difference map</h4>
      <p>
        {missing
          ? 'At least one peak is strong enough and far enough from the atoms to be a missing atom.'
          : 'No peak is both strong enough and far enough from the atoms to suggest a missing atom.'}{' '}
        The rms of the map is {density.maps.difference.rms.toFixed(2)} e/Å³
        {Number.isFinite(density.noise) &&
          `, and the uncertainty from counting and overlap ${density.noise.toFixed(2)} e/Å³`}
        . At this resolution (d ≥ {density.dMin.toFixed(2)} Å) an oxygen atom has a height of about{' '}
        {density.oxygenHeight.toFixed(1)} e/Å³.{' '}
        <HelpTip term="series termination">
          <p>
            The pattern ends at a smallest d-spacing, so the sum that makes the map is cut short.
            Every atom is then surrounded by weak ripples, strongest near heavy atoms. Peaks within
            about 1.3 Å of an atom are often such ripples. X-ray powder data do not show hydrogen.
          </p>
        </HelpTip>
      </p>
      {density.peaks.length > 0 && (
        <TableBox
          label="Peaks and holes of the difference map"
          onExport={() => exportPeaks(stem, density.peaks)}
        >
          <thead>
            <tr>
              <th scope="col">No.</th>
              <th scope="col">Height (e/Å³)</th>
              <th scope="col">x</th>
              <th scope="col">y</th>
              <th scope="col">z</th>
              <th scope="col">Per cell</th>
              <th scope="col">Nearest atoms (Å)</th>
              <th scope="col">Reading</th>
              <th scope="col">Map</th>
            </tr>
          </thead>
          <tbody>
            {density.peaks.map((p, i) => (
              <tr key={i}>
                <th scope="row">{i + 1}</th>
                <td>{p.height.toFixed(2)}</td>
                {p.x.map((v, k) => (
                  <td key={k}>{v.toFixed(3)}</td>
                ))}
                <td>{p.multiplicity}</td>
                <td>{p.neighbours.map((n) => `${n.label} ${n.distance.toFixed(2)}`).join(', ')}</td>
                <td class="peak-notes">{READINGS[p.reading](p.height)}</td>
                <td>
                  <button
                    type="button"
                    class="btn"
                    aria-label={`Show peak ${i + 1} in the map`}
                    onClick={() => show({ map: 'difference', height: wrap(p.x[settings.axis]) })}
                  >
                    Show
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
      <div class="export-actions">
        <button
          type="button"
          class="btn"
          onClick={() =>
            downloadBlob(
              new Blob([grdFile(map, cell, `${stem} ${settings.map} electron density, e/A^3`)], {
                type: 'text/plain',
              }),
              `${fileStem(`${stem}-${settings.map}`)}.grd`,
            )
          }
        >
          Download 3D map (.grd, opens in VESTA)
        </button>
      </div>
    </>
  );
}

function exportPeaks(stem: string, peaks: readonly DensityPeak[]): void {
  downloadCsv(
    `${stem}-difference-peaks`,
    'Peaks and holes of the difference electron density. The maps are biased towards the model.',
    peaks,
    [
      { header: 'Height (e/A^3)', value: (p) => p.height },
      { header: 'x', value: (p) => p.x[0] },
      { header: 'y', value: (p) => p.x[1] },
      { header: 'z', value: (p) => p.x[2] },
      { header: 'Per cell', value: (p) => p.multiplicity },
      { header: 'Nearest atom', value: (p) => p.neighbours[0]?.label ?? '' },
      { header: 'Distance (A)', value: (p) => p.neighbours[0]?.distance ?? '' },
      { header: 'Reading', value: (p) => READINGS[p.reading](p.height) },
    ],
  );
}
