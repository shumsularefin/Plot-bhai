import { useEffect, useState } from 'preact/hooks';
import { cameraConstant, type SaedCalibration } from '../../core/saed/calibration';
import { electronWavelength } from '../../core/saed/electron';
import { distance, type Point } from '../../core/particles/geometry';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import type { DrawTool, Tool } from '../particles/ImageViewer';
import { NumberInput } from '../xrd/NumberInput';
import { findScaleBar } from '../../core/saed/filters';
import {
  effectiveCalibration,
  grayImageOf,
  pixelSizeFromFile,
  useRings,
  workScaleOf,
} from './analysis';
import type { SaedData } from './data';
import { ImageGate } from './ImageGate';
import { RingOverlay } from './overlay';
import { PatternViewer } from './PatternViewer';
import { CalibrateSpotMarks, SpotChoice } from './spotMarks';

type Kind = SaedCalibration['kind'];

const KINDS: { kind: Kind; label: string }[] = [
  { kind: 'pixel', label: 'Pixel size (1/nm per pixel)' },
  { kind: 'scale-bar', label: 'Scale bar on the pattern' },
  { kind: 'camera', label: 'Camera length' },
  { kind: 'ring', label: 'A ring of known spacing' },
  { kind: 'none', label: 'Not yet' },
];

/** A fresh calibration of each kind, keeping what can be kept. */
function startOf(kind: Kind, previous: SaedCalibration): SaedCalibration {
  if (previous.kind === kind) return previous;
  switch (kind) {
    case 'pixel':
      return { kind, perPixel: null };
    case 'scale-bar':
      return { kind, lengthPx: null, value: null };
    case 'camera':
      return { kind, cameraLengthMm: null, kV: 200, pixelUm: null };
    case 'ring':
      return { kind, radiusPx: null, d: null, label: '' };
    default:
      return { kind: 'none' };
  }
}

/** The scale bar burned into the image, in original pixels, if one is found. */
export function detectScaleBar(image: DecodedImage, data: SaedData) {
  const gray = grayImageOf(image);
  const k = workScaleOf(image, gray);
  const centre = data.centre ? { x: data.centre.x * k, y: data.centre.y * k } : null;
  const bar = findScaleBar(gray.data, gray.width, gray.height, centre, {
    ...(gray.white !== undefined && { white: gray.white }),
  });
  return bar
    ? { p1: { x: bar.p1.x / k, y: bar.p1.y / k }, p2: { x: bar.p2.x / k, y: bar.p2.y / k } }
    : null;
}

/** Wizard step 4: from pixels to reciprocal space. */
export function CalibrateStep(context: StepContext<SaedData>) {
  return (
    <div class="particle-step saed-step">
      <ImageGate data={context.data}>
        {(image) => <CalibrateView {...context} image={image} />}
      </ImageGate>
    </div>
  );
}

function CalibrateView({ data, update, image }: StepContext<SaedData> & { image: DecodedImage }) {
  const [tool, setTool] = useState<Tool>(data.scaleBar ? 'pan' : 'scale');
  const spotMode = data.mode === 'spots';
  const { rings, scale } = useRings(image, spotMode ? { ...data, centre: null } : data);
  const cal = data.calibration;
  const set = (next: SaedCalibration) => update({ calibration: next });
  const effective = effectiveCalibration(data);
  const lambdaL = cameraConstant(cal);
  const [barNote, setBarNote] = useState<string | null>(null);

  const findBar = (quiet: boolean) => {
    const bar = detectScaleBar(image, data);
    if (bar) {
      update({
        scaleBar: bar,
        calibration:
          cal.kind === 'scale-bar' ? cal : { kind: 'scale-bar', lengthPx: null, value: null },
      });
      setTool('pan');
      setBarNote(
        `Scale bar found on the image: ${distance(bar.p1, bar.p2).toFixed(0)} pixels long, marked on the image. Check that it covers the whole bar, then type the number printed next to it.`,
      );
    } else if (!quiet)
      setBarNote('No scale bar found. Choose "Draw the scale bar" and drag along it by hand.');
  };

  // On the first visit, look for a scale bar burned into the image.
  useEffect(() => {
    if (cal.kind === 'none' && !data.scaleBar) findBar(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <fieldset class="segmented">
        <legend>
          Calibrate with{' '}
          <HelpTip term="calibration">
            <p>
              The distance of a {spotMode ? 'spot from the direct beam' : 'ring from the centre'} in
              pixels becomes a spacing d through a calibration. The easiest is the reciprocal pixel
              size that the microscope software stores with the image (in DigitalMicrograph: Image
              Display Info, scale in 1/nm). A scale bar in 1/nm printed on the pattern works the
              same way. With the camera length, the accelerating voltage and the detector's pixel
              size, the spacing follows from the geometry; the nominal camera length can be off by a
              few percent, so calibrate with a standard such as gold or aluminium when accuracy
              matters, by giving the known spacing of one of its rings recorded at the same
              settings.
            </p>
          </HelpTip>
        </legend>
        {KINDS.map((k) => (
          <label key={k.kind} class={cal.kind === k.kind ? 'is-selected' : undefined}>
            <input
              type="radio"
              name="saed-calibration"
              checked={cal.kind === k.kind}
              onChange={() => set(startOf(k.kind, cal))}
            />
            {spotMode && k.kind === 'ring' ? 'A spot of known spacing' : k.label}
          </label>
        ))}
      </fieldset>

      {cal.kind === 'pixel' && (
        <div class="radiation-fields">
          <NumberInput
            label="Pixel size (1/nm per pixel)"
            value={cal.perPixel}
            min={0}
            onChange={(perPixel) => set({ ...cal, perPixel })}
          />
          {pixelSizeFromFile(data) && (
            <p class="field-hint">
              Read from {data.image?.name}, as the microscope software stored it.
            </p>
          )}
        </div>
      )}

      {cal.kind === 'camera' && (
        <>
          <div class="radiation-fields">
            <NumberInput
              label="Camera length (mm)"
              value={cal.cameraLengthMm}
              min={0}
              onChange={(cameraLengthMm) => set({ ...cal, cameraLengthMm })}
            />
            <NumberInput
              label="Accelerating voltage (kV)"
              value={cal.kV}
              min={0}
              onChange={(kV) => set({ ...cal, kV })}
            />
            <NumberInput
              label="Detector pixel size (µm)"
              value={cal.pixelUm}
              min={0}
              onChange={(pixelUm) => set({ ...cal, pixelUm })}
              help={
                <HelpTip term="detector pixel size">
                  <p>
                    The physical size of one pixel of this image on the detector, with binning
                    included: a 15 µm camera pixel read with binning 2 is 30 µm. For a scanned film,
                    the scan's pixel size.
                  </p>
                </HelpTip>
              }
            />
          </div>
          {cal.kV !== null && cal.kV > 0 && (
            <p class="field-hint">
              Electron wavelength at {cal.kV} kV: {electronWavelength(cal.kV).toFixed(5)} Å
              (relativistic).
              {lambdaL !== null && ` Camera constant λL = ${lambdaL.toFixed(3)} Å·mm.`}
            </p>
          )}
        </>
      )}

      {cal.kind === 'ring' && (
        <div class="radiation-fields">
          {spotMode && <SpotChoice image={image} data={data} cal={cal} set={set} />}
          <label class="inline-field" hidden={spotMode}>
            Ring
            <select
              value={cal.radiusPx === null ? '' : String(cal.radiusPx)}
              onChange={(e) => {
                const v = e.currentTarget.value;
                set({ ...cal, radiusPx: v === '' ? null : Number(v) });
              }}
            >
              <option value="">Choose a ring</option>
              {rings.map((r) => (
                <option key={r.n} value={String(r.radius)}>
                  Ring {r.n}, radius {r.radius.toFixed(2)} px
                </option>
              ))}
            </select>
          </label>
          <NumberInput
            label="Its known d-spacing (Å)"
            value={cal.d}
            min={0}
            onChange={(d) => set({ ...cal, d })}
          />
          <label class="inline-field">
            Standard (for the methods text)
            <input
              value={cal.label}
              placeholder="for example Au (111)"
              onInput={(e) => set({ ...cal, label: e.currentTarget.value })}
            />
          </label>
        </div>
      )}

      {cal.kind === 'scale-bar' && (
        <>
          <p class="field-hint" role="status">
            {barNote ??
              (data.scaleBar
                ? 'Type the number printed next to the scale bar (for example 20 for "20 1/nm"). To redraw the bar, choose "Draw the scale bar" and drag along it.'
                : 'Press "Find the scale bar", or choose "Draw the scale bar" and drag along the bar from one end to the other. Then type the number printed next to it.')}
          </p>
          <div class="tool-buttons" role="group" aria-label="Tool">
            {(
              [
                ['pan', 'Move the image'],
                ['scale', 'Draw the scale bar'],
              ] as const
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                class="btn"
                aria-pressed={tool === t}
                onClick={() => setTool(t)}
              >
                {label}
              </button>
            ))}
            <button type="button" class="btn" onClick={() => findBar(false)}>
              Find the scale bar
            </button>
          </div>
          <div class="radiation-fields">
            <NumberInput
              label="Value of the bar (1/nm)"
              value={cal.value}
              min={0}
              onChange={(value) => set({ ...cal, value })}
            />
            {data.scaleBar && (
              <span class="field-hint">
                Bar: {distance(data.scaleBar.p1, data.scaleBar.p2).toFixed(1)} pixels
              </span>
            )}
          </div>
        </>
      )}

      <PatternViewer
        data={data}
        update={update}
        image={image}
        tool={cal.kind === 'scale-bar' ? tool : 'pan'}
        scale={cal.kind === 'scale-bar' ? data.scaleBar : null}
        onDraw={(drawn: DrawTool, a: Point, b: Point) => {
          if (drawn === 'scale') update({ scaleBar: { p1: a, p2: b } });
        }}
        label="Diffraction pattern"
        overlay={(s, zoom) =>
          spotMode ? (
            <CalibrateSpotMarks image={image} data={data} s={s} zoom={zoom} />
          ) : (
            <RingOverlay
              s={s}
              zoom={zoom}
              centre={data.centre}
              distortion={data.distortion}
              rings={rings.map((r) => ({
                radius: r.radius,
                kind: 'measured' as const,
                label: scale ? `${(1 / scale.toG(r.radius)).toFixed(3)} Å` : String(r.n),
                strong: effective.kind === 'ring' && effective.radiusPx === r.radius,
              }))}
            />
          )
        }
      />

      <section class="process-step is-on" aria-labelledby="cal-result">
        <h3 id="cal-result" class="process-step-title">
          Result
        </h3>
        {scale ? (
          <p>
            {(scale.gPerPixel * 10).toPrecision(4)} 1/nm per pixel
            {cal.kind === 'camera' && ' near the centre'}. The {spotMode ? 'spots' : 'rings'} are
            labelled with their d-spacings on the image.
          </p>
        ) : (
          <p class="field-hint">
            {cal.kind === 'none'
              ? spotMode
                ? 'Without a calibration, the spots are indexed from the ratios of their distances and the angles alone. That often leaves more than one answer.'
                : 'Without a calibration, the rings stay in pixels and cannot be compared with phases.'
              : 'Fill in every value above to see the d-spacings.'}
          </p>
        )}
      </section>
    </>
  );
}
