import { useMemo } from 'preact/hooks';
import { ringLattice, STRONG_LINE } from '../../core/saed/phases';
import { formatHkl } from '../../core/xrd/reference/hkl';
import { phaseReference } from '../../core/xrd/reference/source';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import { ImageViewer } from '../particles/ImageViewer';
import { CifLoader } from '../xrd/MaterialStep';
import { NumberInput } from '../xrd/NumberInput';
import { PhaseSearch } from '../xrd/PhaseSearch';
import { rankCandidates, ringSpacings, useRings, type Candidate } from './analysis';
import type { SaedData } from './data';
import { ImageGate } from './ImageGate';
import { RingOverlay } from './overlay';
import { SaedPlot } from './SaedPlot';

/** Wizard step 5: compare the rings with candidate phases. */
export function PhasesStep(context: StepContext<SaedData>) {
  return (
    <div class="particle-step saed-step">
      <ImageGate data={context.data}>
        {(image) => <PhasesView {...context} image={image} />}
      </ImageGate>
    </div>
  );
}

const pct = (v: number) => `${Math.round(v * 100)} %`;

/** The candidates matched against the rings, best first, and those shown. */
export function useCandidates(data: SaedData, spacings: number[] | null) {
  const ranked = useMemo(
    () => (spacings ? rankCandidates(data.phases, spacings, data.tolerancePercent) : []),
    [data.phases, spacings, data.tolerancePercent],
  );
  const shown = ranked.filter((c) => data.shown.includes(c.phase.id));
  return { ranked, shown };
}

function PhasesView({ data, update, image }: StepContext<SaedData> & { image: DecodedImage }) {
  const { profile, rings, scale } = useRings(image, data);
  const spacings = useMemo(() => ringSpacings(rings, scale), [rings, scale]);
  const { ranked, shown } = useCandidates(data, spacings);

  if (!scale || !spacings)
    return <p>The pattern is not calibrated yet. Go back to step 4 to calibrate it.</p>;
  if (!profile)
    return <p>No radial profile yet. Set the centre in step 2 and check the rings in step 3.</p>;

  const addPhases = (phases: ReferencePhase[]) => {
    const ids = new Set(phases.map((p) => p.id));
    update({
      phases: [...data.phases.filter((p) => !ids.has(p.id)), ...phases],
      shown: [...data.shown.filter((id) => !ids.has(id)), ...ids],
    });
  };
  const removePhase = (id: string) =>
    update({
      phases: data.phases.filter((p) => p.id !== id),
      shown: data.shown.filter((s) => s !== id),
    });
  const toggle = (id: string, on: boolean) =>
    update({ shown: on ? [...data.shown, id] : data.shown.filter((s) => s !== id) });
  const loadedCod = new Set(data.phases.flatMap((p) => (p.codId === null ? [] : [p.codId])));

  // Phase rings on the image: the lines of the shown phases inside the image.
  const maxRadius = Math.hypot(image.width, image.height);
  const phaseRings = shown.flatMap((c) =>
    c.lines
      .filter((l) => l.intensity === null || l.intensity >= 5)
      .map((l) => ({ radius: scale.toRadius(1 / l.d), label: formatHkl(l.hkl.slice(0, 1)) }))
      .filter((r) => Number.isFinite(r.radius) && r.radius < maxRadius)
      .map((r) => ({ ...r, kind: 'phase' as const })),
  );

  return (
    <>
      <p class="field-hint">
        Search the Crystallography Open Database for the phases your sample might contain, or load
        their CIF files. Each phase's rings for electrons are calculated from its structure and
        compared with the measured d-spacings.
      </p>
      <PhaseSearch onLoaded={addPhases} loadedIds={loadedCod} renderLibraryPhase={() => null} />
      <CifLoader onLoaded={addPhases} />

      <section class="material-section" aria-labelledby="saed-candidates">
        <h3 id="saed-candidates" class="export-title">
          Candidate phases ({ranked.length}){' '}
          <HelpTip term="phase match">
            <p>
              A ring is explained by a phase when one of its lines lies within the tolerance in d.
              "Missing" counts the phase's strong lines (kinematic intensity at least {STRONG_LINE}{' '}
              % of its strongest) inside the measured range that have no ring. Phases are listed
              best first: most rings explained, fewest strong lines missing. Intensities are
              kinematic; on real patterns dynamical scattering and texture change them, so judge a
              phase mainly by its ring positions.
            </p>
          </HelpTip>
        </h3>
        <div class="radiation-fields">
          <NumberInput
            label="Tolerance in d (%)"
            value={data.tolerancePercent}
            min={0}
            max={10}
            onChange={(v) => v !== null && update({ tolerancePercent: v })}
          />
        </div>
        {ranked.length === 0 ? (
          <p class="field-hint">None yet. Add phases from the search or load CIF files.</p>
        ) : (
          <div class="table-scroll">
            <table class="peak-table saed-table">
              <thead>
                <tr>
                  <th scope="col">Show</th>
                  <th scope="col">Phase</th>
                  <th scope="col">Source</th>
                  <th scope="col" class="is-number">
                    Rings explained
                  </th>
                  <th scope="col" class="is-number">
                    Mean |Δd/d|
                  </th>
                  <th scope="col" class="is-number">
                    Strong lines missing
                  </th>
                  <th scope="col">
                    <span class="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((c) => (
                  <tr key={c.phase.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Show ${c.phase.name}`}
                        checked={data.shown.includes(c.phase.id)}
                        onChange={(e) => toggle(c.phase.id, e.currentTarget.checked)}
                      />
                    </td>
                    <td>
                      {c.phase.name} ({c.phase.formula}), {c.phase.spaceGroup.hm}
                      {!c.fromStructure && (
                        <span class="field-hint"> positions only, no intensities</span>
                      )}
                    </td>
                    <td>{phaseReference(c.phase)}</td>
                    <td class="is-number">
                      {Math.round(c.match.explained * rings.length)} of {rings.length} (
                      {pct(c.match.explained)})
                    </td>
                    <td class="is-number">
                      {c.match.meanDifference === null
                        ? '–'
                        : `${c.match.meanDifference.toFixed(2)} %`}
                    </td>
                    <td class="is-number">
                      {c.fromStructure
                        ? `${c.match.missing.length} of ${c.match.strongInRange}`
                        : '–'}
                    </td>
                    <td>
                      <button
                        type="button"
                        class="btn btn-quiet"
                        aria-label={`Remove ${c.phase.name}`}
                        onClick={() => removePhase(c.phase.id)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <SaedPlot
        data={data}
        update={update}
        profile={profile}
        rings={rings}
        scale={scale}
        candidates={shown}
        labelBy="d"
        exportName={`${data.image?.name ?? 'saed'}-phases`}
      />

      <ImageViewer
        image={image}
        tool="pan"
        label="Pattern with the rings of the shown phases"
        overlay={(s, zoom) => (
          <RingOverlay
            s={s}
            zoom={zoom}
            centre={data.centre}
            rings={[
              ...rings.map((r) => ({ radius: r.radius, kind: 'measured' as const })),
              ...phaseRings,
            ]}
          />
        )}
      />
      <p class="field-hint">
        Blue: measured rings. Dashed yellow: rings of the shown phases, labelled with one (hkl)
        each.
      </p>

      {shown.length > 0 && <Assignments spacings={spacings} candidates={shown} />}
      {shown.map((c) => (
        <LatticeResult key={c.phase.id} candidate={c} spacings={spacings} />
      ))}
    </>
  );
}

/** Each ring with the line of each shown phase it matches. */
function Assignments({
  spacings,
  candidates,
}: {
  spacings: readonly number[];
  candidates: readonly Candidate[];
}) {
  return (
    <section class="material-section" aria-labelledby="saed-assign">
      <h3 id="saed-assign" class="export-title">
        Ring assignments
      </h3>
      <div class="table-scroll">
        <table class="peak-table saed-table">
          <thead>
            <tr>
              <th scope="col">Ring</th>
              <th scope="col" class="is-number">
                d measured (Å)
              </th>
              {candidates.map((c) => (
                <th key={c.phase.id} scope="col">
                  {c.phase.name}: (hkl), d (Å), Δd/d
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {spacings.map((d, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td class="is-number">{d.toFixed(4)}</td>
                {candidates.map((c) => {
                  const lines = c.match.rings[i]?.lines ?? [];
                  return (
                    <td key={c.phase.id}>
                      {lines.length === 0
                        ? '–'
                        : lines
                            .map(
                              (m) =>
                                `${formatHkl(m.line.hkl)} ${m.line.d.toFixed(4)}, ${m.differencePercent >= 0 ? '+' : ''}${m.differencePercent.toFixed(2)} %`,
                            )
                            .join('; ')}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Cell edges refined from the rings a phase explains. */
function LatticeResult({
  candidate,
  spacings,
}: {
  candidate: Candidate;
  spacings: readonly number[];
}) {
  const outcome = ringLattice(candidate.phase, spacings, candidate.match);
  const { cell } = candidate.phase;
  return (
    <p class="field-hint">
      <strong>{candidate.phase.name}, cell from the rings:</strong>{' '}
      {outcome.ok
        ? `${outcome.fit.edges
            .map(
              (e) =>
                `${e.name} = ${e.a.value.toFixed(4)}${Number.isNaN(e.a.sigma) ? '' : ` ± ${e.a.sigma.toFixed(4)}`} Å (reference ${cell[e.name].toFixed(4)} Å)`,
            )
            .join(', ')}, from ${outcome.fit.n} rings.`
        : outcome.reason}
    </p>
  );
}
