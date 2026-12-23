import { useState } from 'preact/hooks';
import {
  formatAxis,
  fourIndexAxis,
  hasFourIndices,
  type ZoneSolution,
} from '../../core/saed/zoneAxis';
import { formatHkl } from '../../core/xrd/reference/hkl';
import { phaseReference } from '../../core/xrd/reference/source';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import { ImageViewer } from '../particles/ImageViewer';
import { NumberInput } from '../xrd/NumberInput';
import { spotDataOf, type SaedData, type SpotData } from './data';
import { ImageGate } from './ImageGate';
import { PhasePicker, phaseEdits } from './PhasePicker';
import {
  solutionKey,
  solutionName,
  spotLabel,
  toImagePoint,
  useSolutions,
  useSpots,
  type PatternSpot,
} from './spotAnalysis';
import { SpotGoTo } from './SpotGoTo';
import { SpotOverlay } from './SpotOverlay';
import { useSaveSpots } from './spotSummary';

/** Wizard step 5 of the spot analysis: the zone axis and the hkl of every spot. */
export function IndexStep(context: StepContext<SaedData>) {
  return (
    <div class="particle-step saed-step">
      <ImageGate data={context.data}>
        {(image) => <IndexView {...context} image={image} />}
      </ImageGate>
    </div>
  );
}

const signed = (v: number, digits: number) => {
  const size = Math.abs(v).toFixed(digits);
  return Number(size) === 0 ? size : `${v < 0 ? '−' : '+'}${size}`;
};

/** Screen pixels between neighbouring spots below which only g1 and g2 are labelled. */
const LABEL_ROOM = 44;
/** A scale off by more than this is pointed out (fraction). */
const SCALE_NOTE = 0.01;

const LEGEND = [
  ['found', 'measured spot'],
  ['outside', 'measured, not explained'],
  ['allowed', 'calculated position'],
  ['double', 'forbidden, by double diffraction'],
  ['missing', 'strong, but no spot found'],
] as const;

function IndexView({ data, update, image }: StepContext<SaedData> & { image: DecodedImage }) {
  const [labelAll, setLabelAll] = useState(true);
  // Closed when phases are there already, so the result is in view; adding one does not close it.
  const [pickerOpen] = useState(data.phases.length === 0);
  const analysis = useSpots(image, data);
  const { spots, lattice, scale } = analysis;
  const found = useSolutions(image, data, analysis);
  const { solutions, chosen, equals } = found;
  useSaveSpots(image, data, analysis, found);
  const { removePhase, toggle } = phaseEdits(data, update);
  const kept = spotDataOf(data);
  const setSpots = (patch: Partial<SpotData>) => update({ spots: { ...kept, ...patch } });

  if (!lattice)
    return (
      <div class="message">
        <p>No lattice fits the spots yet. At least a few spots in two directions are needed.</p>
        <SpotGoTo to="spots" />
      </div>
    );

  const compared = data.phases.filter((p) => data.shown.includes(p.id)).length;
  const explained = new Set(chosen?.spots.map((m) => m.spot));

  return (
    <>
      <p class="field-hint">
        Add the phases your crystal might be, from the Crystallography Open Database or from CIF
        files. The lattice of the spots is compared with every zone axis of each phase.
      </p>
      <details class="saed-picker" open={pickerOpen}>
        <summary>Add phases</summary>
        <PhasePicker data={data} update={update} />
      </details>

      <section class="material-section" aria-labelledby="saed-phases">
        <h3 id="saed-phases" class="export-title">
          Phases to compare ({compared})
        </h3>
        {data.phases.length === 0 ? (
          <p class="field-hint">None yet. Add phases from the search or load CIF files.</p>
        ) : (
          <ul class="saed-phase-list">
            {data.phases.map((p) => (
              <li key={p.id}>
                <label class="check">
                  <input
                    type="checkbox"
                    checked={data.shown.includes(p.id)}
                    onChange={(e) => toggle(p.id, e.currentTarget.checked)}
                  />{' '}
                  {p.name} ({p.formula}), {p.spaceGroup.hm}, {phaseReference(p)}
                </label>
                <button
                  type="button"
                  class="btn btn-quiet"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => removePhase(p.id)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <div class="radiation-fields">
          {scale && (
            <NumberInput
              label="Calibration may be off by (%)"
              value={kept.scaleTolerancePercent}
              min={0}
              max={30}
              onChange={(v) => v !== null && setSpots({ scaleTolerancePercent: v })}
              help={
                <HelpTip term="scale error allowed">
                  <p>
                    Nominal camera lengths and scale bars are often a few percent off. Zone axes
                    that need a larger change of the scale than this are not listed. With a
                    calibration from a standard, 2 % is enough and leaves fewer candidates.
                  </p>
                </HelpTip>
              }
            />
          )}
          <NumberInput
            label="Shape may differ by (%)"
            value={kept.maxDistortionPercent}
            min={0}
            max={10}
            onChange={(v) => v !== null && setSpots({ maxDistortionPercent: v })}
            help={
              <HelpTip term="shape misfit allowed">
                <p>
                  How far the ratio of g1 and g2 and the angle between them may be from the
                  calculated ones, after the scale is taken out. The default of 2.5 % leaves room
                  for lens distortion and for the scatter of the spots.
                </p>
              </HelpTip>
            }
          />
        </div>
      </section>

      {!chosen && compared > 0 && (
        <p class="message is-warning">
          <strong>No zone axis fits.</strong> None of the compared phases has a zone with this
          lattice inside the limits above. Check the calibration in the Calibrate step or the spots
          in the Spots step, or try another phase. For a rough calibration, allow a larger error.
        </p>
      )}
      {chosen && (
        <>
          <Result
            data={data}
            update={update}
            solution={chosen}
            equals={equals}
            isBest={chosen === solutions[0]}
          />
          <SolutionTable
            solutions={solutions}
            equals={equals}
            chosen={chosen}
            onChoose={(s) => setSpots({ solution: s === solutions[0] ? null : solutionKey(s) })}
          />
          <ImageViewer
            image={image}
            tool="pan"
            label={`Pattern indexed as ${solutionName(chosen)}`}
            overlay={(s, zoom) => {
              const all = labelAll && lattice.lengthA * zoom >= LABEL_ROOM;
              const inner = [chosen.h1, chosen.h2].map((h) => h.join());
              return (
                <SpotOverlay
                  s={s}
                  zoom={zoom}
                  centre={lattice.centre}
                  spots={spots.map((p, i) => ({
                    x: p.x,
                    y: p.y,
                    radius: p.fwhm,
                    kind: explained.has(i) ? 'found' : 'outside',
                  }))}
                  predictions={chosen.predicted
                    .filter((p) => p.observed || p.missing)
                    .map((p) => ({
                      ...toImagePoint(lattice, scale, p.q),
                      label: all || inner.includes(p.hkl.join()) ? spotLabel(p.hkl) : '',
                      kind: p.missing ? 'missing' : p.status === 'allowed' ? 'allowed' : 'double',
                    }))}
                />
              );
            }}
          />
          <label class="check">
            <input
              type="checkbox"
              checked={labelAll}
              onChange={(e) => setLabelAll(e.currentTarget.checked)}
            />{' '}
            Label every spot (zoom in when they are close together)
          </label>
          <ul class="field-hint saed-legend">
            {LEGEND.map(([kind, text]) => (
              <li key={kind}>
                <span class={`saed-key is-${kind}`} aria-hidden="true" /> {text}
              </li>
            ))}
          </ul>
          <SpotTable spots={spots} solution={chosen} calibrated={scale !== null} />
        </>
      )}
    </>
  );
}

/** The chosen solution in plain words, with what speaks against trusting it. */
function Result({
  data,
  update,
  solution: s,
  equals,
  isBest,
}: Pick<StepContext<SaedData>, 'data' | 'update'> & {
  solution: ZoneSolution;
  equals: readonly ZoneSolution[];
  isBest: boolean;
}) {
  const others = equals.filter((e) => e !== s);
  const amongBest = equals.includes(s);
  const correction = data.calibrationCorrection ?? null;
  const fourAxis = hasFourIndices(s.phase) ? fourIndexAxis(s.axis) : null;
  const implied = s.impliedPerPixel === null ? null : s.impliedPerPixel * 10;
  return (
    <section class="saed-notice" aria-labelledby="index-result">
      <h3 id="index-result" class="process-step-title">
        {isBest ? 'Best fit' : 'Your choice'}: {s.phase.name}, zone axis {formatAxis(s.axis)}{' '}
        <HelpTip term="zone axis">
          <p>
            The direction of the crystal that points along the electron beam, towards you. Every
            spot (hkl) of the pattern satisfies hu + kv + lw = 0 for the zone axis [uvw].
          </p>
        </HelpTip>
      </h3>
      <p>
        {s.matched} of {s.total} spots match, with a mean misfit of {s.meanMisfit.toFixed(2)} % of
        their distance from the direct beam.
        {s.byDoubleDiffraction > 0 &&
          ` ${s.byDoubleDiffraction} of them ${s.byDoubleDiffraction === 1 ? 'has' : 'have'} no calculated intensity but can appear by double diffraction.`}
        {s.fromStructure
          ? s.missing === 0
            ? ' Every strong calculated spot was found.'
            : ` ${s.missing} of ${s.strong} strong calculated spots ${s.missing === 1 ? 'was' : 'were'} not found.`
          : ' The phase has no atom positions, so spot intensities could not be compared.'}
        {fourAxis && ` With four indices the axis is ${formatAxis(fourAxis)}.`}
      </p>
      {amongBest && others.length > 0 && (
        <p>
          <strong>Not the only answer:</strong> {others.map(solutionName).join(', ')}{' '}
          {others.length === 1 ? 'fits' : 'fit'} about equally well. This pattern alone cannot
          decide between them. Use what you know about the sample, a better calibration, or a second
          zone axis.
        </p>
      )}
      {!amongBest && (
        <p>
          <strong>Check:</strong> {equals.map(solutionName).join(', ')}{' '}
          {equals.length === 1 ? 'fits' : 'fit'} clearly better.
        </p>
      )}
      {s.otherLabels > 0 && (
        <p>
          <strong>The labels are open:</strong> along this axis the spots can be labelled in{' '}
          {s.otherLabels + 1} ways that symmetry does not make equal and that fit about as well. The
          best is shown.
        </p>
      )}
      {s.chance > 0.5 && (
        <p>
          <strong>The shape alone proves little:</strong> this phase has so many zone axes that
          about {s.chance < 10 ? s.chance.toFixed(1) : Math.round(s.chance)} would match a lattice
          of any shape this well by accident. The scale and the spot intensities narrow this down.
        </p>
      )}
      <p>
        A spot pattern looks the same after a turn by 180°, so (h k l) and (−h −k −l) can be
        exchanged on all spots together.{' '}
        <HelpTip term="180° ambiguity">
          <p>
            This does not change the zone axis. It matters when you relate the crystal to a
            direction in the image, such as a growth direction or a slip plane: a second pattern at
            another tilt is then needed to decide.
          </p>
        </HelpTip>
      </p>
      {implied !== null ? (
        <>
          <p>
            The pattern is not calibrated. This solution implies {implied.toPrecision(4)} 1/nm per
            pixel; compare that with what your microscope settings give.
          </p>
          <button
            type="button"
            class="btn btn-secondary"
            onClick={() =>
              update({
                calibration: { kind: 'pixel', perPixel: Number(implied.toPrecision(6)) },
                calibrationCorrection: null,
              })
            }
          >
            Use this as the calibration
          </button>
        </>
      ) : correction ? (
        <>
          <p>
            <strong>Calibration corrected:</strong> every d is multiplied by{' '}
            {correction.factor.toFixed(3)} to fit {correction.phase}.
          </p>
          <button
            type="button"
            class="btn btn-quiet"
            onClick={() => update({ calibrationCorrection: null })}
          >
            Undo the correction
          </button>
        </>
      ) : (
        Math.abs(s.scale - 1) > SCALE_NOTE && (
          <>
            <p>
              <strong>Scale:</strong> measured distances are{' '}
              {Math.abs((s.scale - 1) * 100).toFixed(1)} % {s.scale > 1 ? 'larger' : 'smaller'} than
              calculated. If you know the crystal is {s.phase.name}, you can correct the calibration
              with it.
            </p>
            <button
              type="button"
              class="btn btn-secondary"
              onClick={() =>
                update({ calibrationCorrection: { factor: s.scale, phase: s.phase.name } })
              }
            >
              Correct the calibration with {s.phase.name}
            </button>
          </>
        )
      )}
    </section>
  );
}

/** Every solution, best first; a radio button chooses the one shown. */
function SolutionTable({
  solutions,
  equals,
  chosen,
  onChoose,
}: {
  solutions: readonly ZoneSolution[];
  equals: readonly ZoneSolution[];
  chosen: ZoneSolution;
  onChoose: (s: ZoneSolution) => void;
}) {
  const verdict = (s: ZoneSolution) =>
    !equals.includes(s) ? 'fits worse' : equals.length > 1 ? 'fits equally well' : 'fits best';
  return (
    <section class="material-section" aria-labelledby="saed-solutions">
      <h3 id="saed-solutions" class="export-title">
        Solutions ({solutions.length}){' '}
        <HelpTip term="ranking of solutions">
          <p>
            Ranked by a score that adds up the misfit in shape and scale, the strong calculated
            spots that were not found, forbidden spots that double diffraction cannot explain, and a
            small penalty for zone axes with high indices, of which there are many. Lower is better.
            Solutions within 6 of the best count as fitting equally well. The weights were set on
            simulated patterns. Zone axes that are equal by the symmetry of the crystal are listed
            once.
          </p>
        </HelpTip>
      </h3>
      <div class="table-scroll">
        <table class="peak-table saed-table">
          <thead>
            <tr>
              <th scope="col">Show</th>
              <th scope="col">Phase</th>
              <th scope="col">Zone axis</th>
              <th scope="col" class="is-number">
                Spots matched
              </th>
              <th scope="col" class="is-number">
                Mean misfit
              </th>
              <th scope="col" class="is-number">
                Strong spots missing
              </th>
              <th scope="col" class="is-number">
                {chosen.impliedPerPixel === null ? 'Scale' : 'Implied 1/nm per px'}
              </th>
              <th scope="col" class="is-number">
                Score
              </th>
              <th scope="col">Verdict</th>
            </tr>
          </thead>
          <tbody>
            {solutions.map((s) => (
              <tr key={solutionKey(s)} class={s === chosen ? 'is-selected' : undefined}>
                <td>
                  <input
                    type="radio"
                    name="saed-solution"
                    aria-label={`Show ${solutionName(s)}`}
                    checked={s === chosen}
                    onChange={() => onChoose(s)}
                  />
                </td>
                <td>{s.phase.name}</td>
                <td>{formatAxis(s.axis)}</td>
                <td class="is-number">
                  {s.matched} of {s.total}
                </td>
                <td class="is-number">{s.meanMisfit.toFixed(2)} %</td>
                <td class="is-number">{s.fromStructure ? `${s.missing} of ${s.strong}` : '–'}</td>
                <td class="is-number">
                  {s.impliedPerPixel === null
                    ? s.scale.toFixed(3)
                    : (s.impliedPerPixel * 10).toPrecision(4)}
                </td>
                <td class="is-number">{s.cost.toFixed(1)}</td>
                <td>{verdict(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const STATUS_TEXT = {
  allowed: '',
  double: 'by double diffraction',
  forbidden: 'forbidden',
} as const;

/** Every measured spot with its hkl and how far it is from where it should be. */
function SpotTable({
  spots,
  solution,
  calibrated,
}: {
  spots: readonly PatternSpot[];
  solution: ZoneSolution;
  calibrated: boolean;
}) {
  const matches = new Map(solution.spots.map((m) => [m.spot, m]));
  return (
    <section class="material-section" aria-labelledby="saed-indexed">
      <h3 id="saed-indexed" class="export-title">
        Indexed spots
      </h3>
      <div
        class="table-scroll saed-spot-scroll"
        role="region"
        tabIndex={0}
        aria-label="Table of indexed spots"
      >
        <table class="peak-table saed-table">
          <thead>
            <tr>
              <th scope="col">Spot</th>
              <th scope="col">(hkl)</th>
              <th scope="col" class="is-number">
                d measured (Å)
              </th>
              <th scope="col" class="is-number">
                d calculated (Å)
              </th>
              <th scope="col" class="is-number">
                Δd/d
              </th>
              <th scope="col" class="is-number">
                Δ angle
              </th>
              <th scope="col">Note</th>
            </tr>
          </thead>
          <tbody>
            {spots.map((p, i) => {
              const m = matches.get(i);
              return (
                <tr key={p.n}>
                  <td>{p.n}</td>
                  <td>{m ? formatHkl([m.hkl]) : '–'}</td>
                  <td class="is-number">{m ? m.dObs.toFixed(3) : '–'}</td>
                  <td class="is-number">{m ? m.dCalc.toFixed(3) : '–'}</td>
                  <td class="is-number">{m ? `${signed(m.dDeviation, 2)} %` : '–'}</td>
                  <td class="is-number">{m ? `${signed(m.angleDeviation, 2)}°` : '–'}</td>
                  <td>{m ? STATUS_TEXT[m.status] : 'not explained'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p class="field-hint">
        Δd/d compares each measured spacing with the calculated one
        {calibrated
          ? ', with your calibration, so an error of the scale shows in every row'
          : ', with the scale this solution implies'}
        . Δ angle is the difference in direction with the crystal turned to fit best.
      </p>
    </section>
  );
}
