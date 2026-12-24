import { useEffect, useState } from 'preact/hooks';
import { findCentre, fitCircle } from '../../core/saed/centre';
import type { Point } from '../../core/particles/geometry';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import type { Tool } from '../particles/ImageViewer';
import { NumberInput } from '../xrd/NumberInput';
import { grayImageOf, useRings, workScaleOf } from './analysis';
import { innerRadiusOf, type SaedData } from './data';
import { ImageGate } from './ImageGate';
import { RingOverlay } from './overlay';
import { PatternViewer } from './PatternViewer';
import { CentreSpotMarks, SpotCentreHelp } from './spotMarks';

type Mode = 'pan' | 'centre' | 'points';

const MODES: { mode: Mode; label: string; hint: string }[] = [
  {
    mode: 'pan',
    label: 'Just look',
    hint: 'Drag to move the image; zoom with the Zoom in button or Ctrl + scroll. Clicks do nothing.',
  },
  {
    mode: 'centre',
    label: 'Click the centre',
    hint: 'Click where the centre of the rings is. Fine-tune it with the arrows below.',
  },
  {
    mode: 'points',
    label: 'Click points on one ring',
    hint: 'Click three or more points spread around one clear ring, then press "Use the circle\'s centre" below.',
  },
];

const fixed = (v: number, digits = 2) => v.toFixed(digits);

/** Runs the automatic centre search on the working copy and returns it in original pixels. */
export function autoCentre(image: DecodedImage, data: SaedData) {
  const gray = grayImageOf(image);
  const k = workScaleOf(image, gray);
  const found = findCentre(gray, { rMin: Math.max(2, innerRadiusOf(data) * k) });
  return { x: found.x / k, y: found.y / k, asymmetry: found.relativeAsymmetry };
}

/** Wizard step 2: find or set the centre of the pattern. */
export function CentreStep(context: StepContext<SaedData>) {
  return (
    <div class="particle-step saed-step">
      <ImageGate data={context.data}>
        {(image) => <CentreView {...context} image={image} />}
      </ImageGate>
    </div>
  );
}

function CentreView({ data, update, image }: StepContext<SaedData> & { image: DecodedImage }) {
  const [mode, setMode] = useState<Mode>('pan');
  const [busy, setBusy] = useState(false);
  const spotMode = data.mode === 'spots';
  // Spot patterns have no rings: without a centre, no profile is computed.
  const { rings } = useRings(image, spotMode ? { ...data, centre: null } : data);
  const fit = fitCircle(data.ringPoints);

  const runAuto = () => {
    setBusy(true);
    // Let the busy note paint before the search holds the page for a moment.
    setTimeout(() => {
      const c = autoCentre(image, data);
      update({ centre: { x: c.x, y: c.y, method: 'auto', asymmetry: c.asymmetry } });
      setBusy(false);
    }, 20);
  };

  // The first visit finds the centre at once.
  useEffect(() => {
    if (!data.centre) runAuto();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [nudgeStep, setNudgeStep] = useState(0.5);
  const nudge = (dx: number, dy: number) =>
    data.centre &&
    update({
      centre: {
        x: data.centre.x + dx * nudgeStep,
        y: data.centre.y + dy * nudgeStep,
        method: 'typed',
      },
    });

  const pick = (p: Point) => {
    if (mode === 'centre') update({ centre: { x: p.x, y: p.y, method: 'click' } });
    if (mode === 'points') update({ ringPoints: [...data.ringPoints, p] });
  };
  const tool: Tool = mode === 'pan' ? 'pan' : 'select';
  const hint =
    spotMode && mode === 'centre'
      ? 'Click the direct beam. Fine-tune it with the arrows below.'
      : MODES.find((m) => m.mode === mode)?.hint;
  const centre = data.centre;

  return (
    <>
      <div class="tool-buttons" role="group" aria-label="Tool">
        {MODES.filter((m) => !spotMode || m.mode !== 'points').map((m) => (
          <button
            key={m.mode}
            type="button"
            class="btn"
            aria-pressed={mode === m.mode}
            onClick={() => setMode(m.mode)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p class="field-hint" role="status">
        {hint}
      </p>
      <PatternViewer
        data={data}
        update={update}
        image={image}
        tool={tool}
        onPick={pick}
        label={`Diffraction pattern with its centre and ${spotMode ? 'spots' : 'rings'}`}
        overlay={(s, zoom) =>
          spotMode ? (
            <CentreSpotMarks image={image} data={data} s={s} zoom={zoom} />
          ) : (
            <RingOverlay
              s={s}
              zoom={zoom}
              centre={centre}
              distortion={data.distortion}
              points={data.ringPoints}
              rings={rings.map((r) => ({ radius: r.radius, kind: 'measured' as const }))}
              circle={fit}
            />
          )
        }
      />

      <section class="process-step is-on" aria-labelledby="centre-title">
        <h3 id="centre-title" class="process-step-title">
          Centre of the pattern{' '}
          <HelpTip term="pattern centre">
            {spotMode && <SpotCentreHelp />}
            <p hidden={spotMode}>
              Every ring is a circle around the direct beam, so the radius of a ring, and from it
              the spacing d, is only right when the centre is. The automatic search uses the
              symmetry of the pattern: rotated by 180° about the true centre, the pattern lies on
              itself. It finds the centre to a fraction of a pixel on clean patterns and copes with
              a beam stop. Check it: the blue circles of the rings found should lie on the rings of
              the pattern all the way round. If they do not, click the centre, or click points on
              one ring and fit a circle through them.
            </p>
            <p>
              If the circles run inside the ring on two opposite sides and outside it in between,
              the centre is right and the pattern is stretched. The next step measures that as
              elliptical distortion.
            </p>
          </HelpTip>
        </h3>
        <div class="radiation-fields">
          <button type="button" class="btn" disabled={busy} onClick={runAuto}>
            Find the centre automatically
          </button>
          <span role="status" class="field-hint">
            {busy ? 'Searching…' : ''}
          </span>
        </div>
        {centre && (
          <>
            <div class="radiation-fields">
              <NumberInput
                label="Centre x (pixels)"
                value={Number(fixed(centre.x))}
                min={0}
                onChange={(x) =>
                  x !== null && update({ centre: { ...centre, x, method: 'typed' } })
                }
              />
              <NumberInput
                label="Centre y (pixels)"
                value={Number(fixed(centre.y))}
                min={0}
                onChange={(y) =>
                  y !== null && update({ centre: { ...centre, y, method: 'typed' } })
                }
              />
            </div>
            <div class="radiation-fields">
              <div class="saed-nudge" role="group" aria-label="Move the centre">
                <span />
                <button
                  type="button"
                  class="btn"
                  aria-label="Move the centre up"
                  onClick={() => nudge(0, -1)}
                >
                  ↑
                </button>
                <span />
                <button
                  type="button"
                  class="btn"
                  aria-label="Move the centre left"
                  onClick={() => nudge(-1, 0)}
                >
                  ←
                </button>
                <span />
                <button
                  type="button"
                  class="btn"
                  aria-label="Move the centre right"
                  onClick={() => nudge(1, 0)}
                >
                  →
                </button>
                <span />
                <button
                  type="button"
                  class="btn"
                  aria-label="Move the centre down"
                  onClick={() => nudge(0, 1)}
                >
                  ↓
                </button>
                <span />
              </div>
              <label class="inline-field">
                Step
                <select
                  value={String(nudgeStep)}
                  onChange={(e) => setNudgeStep(Number(e.currentTarget.value))}
                >
                  <option value="0.1">0.1 px</option>
                  <option value="0.5">0.5 px</option>
                  <option value="1">1 px</option>
                  <option value="5">5 px</option>
                </select>
              </label>
              <span class="field-hint">
                {spotMode
                  ? 'Zoom in and move the centre until the dashed yellow circles lie on spots.'
                  : 'Zoom in on a ring and move the centre until the blue circles follow the rings on every side.'}
              </span>
            </div>
            <p class="field-hint">
              {centre.method === 'auto'
                ? `Found automatically. ${
                    spotMode
                      ? 'Check that most dashed yellow circles lie on spots.'
                      : centre.asymmetry !== undefined && centre.asymmetry > 0.25
                        ? 'The pattern is not very symmetric about this point, so check the rings by eye.'
                        : 'Check that the blue circles follow the rings.'
                  }`
                : centre.method === 'circle'
                  ? 'From the circle fitted to the points you clicked.'
                  : 'Set by hand.'}{' '}
              {spotMode
                ? 'It need not be exact: the next step refines it from the spots.'
                : rings.length > 0
                  ? `${rings.length} ring${rings.length === 1 ? '' : 's'} found around it.`
                  : 'No rings found around it yet; see the next step.'}
            </p>
          </>
        )}
      </section>

      <section class="process-step is-on" hidden={spotMode} aria-labelledby="points-title">
        <h3 id="points-title" class="process-step-title">
          Circle through points on a ring
        </h3>
        <p class="field-hint">
          Choose "Click points on one ring" and click at least three points spread around one clear
          ring ({data.ringPoints.length} clicked). The circle through them gives the centre.
        </p>
        {fit && (
          <p class="field-hint">
            Circle: centre ({fixed(fit.x)}, {fixed(fit.y)}), radius {fixed(fit.r)} pixels, points
            off the circle by {fixed(fit.rms)} pixels (rms).
          </p>
        )}
        <div class="radiation-fields">
          <button
            type="button"
            class="btn"
            disabled={!fit}
            onClick={() => fit && update({ centre: { x: fit.x, y: fit.y, method: 'circle' } })}
          >
            Use the circle's centre
          </button>
          <button
            type="button"
            class="btn btn-quiet"
            disabled={data.ringPoints.length === 0}
            onClick={() => update({ ringPoints: data.ringPoints.slice(0, -1) })}
          >
            Undo the last point
          </button>
          <button
            type="button"
            class="btn btn-quiet"
            disabled={data.ringPoints.length === 0}
            onClick={() => update({ ringPoints: [] })}
          >
            Clear the points
          </button>
        </div>
      </section>
    </>
  );
}
