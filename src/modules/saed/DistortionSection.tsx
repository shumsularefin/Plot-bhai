import { useEffect, useMemo, useState } from 'preact/hooks';
import type { DistortionOutcome } from '../../core/saed/ellipse';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import {
  computeProfile,
  distortionPatch,
  measureRingDistortion,
  ringsOf,
  widthsBeforeAfter,
} from './analysis';
import type { SaedData } from './data';

const NOT_DETERMINED: Record<(DistortionOutcome & { ok: false })['reason'], string> = {
  'no-rings': 'there is no ring to measure it on yet.',
  'few-sectors':
    'the rings are clear in too few directions. It needs rings that can be followed most of the way round.',
  gaps: 'the rings cover too few directions (texture arcs, a beam stop or the edge of the image leave gaps).',
  uncertain: 'the rings do not agree well enough, for example because they are very spotty.',
};

/** Measures the elliptical distortion of the rings and offers to correct it. */
export function DistortionSection({
  data,
  update,
  image,
}: StepContext<SaedData> & { image: DecodedImage }) {
  const applied = data.distortion ?? null;
  const [outcome, setOutcome] = useState<DistortionOutcome | null>(null);
  const { centre, profile, addedRings, removedRings, exactRings } = data;

  useEffect(() => {
    setOutcome(null);
    // Let the page paint first: the measurement takes a moment.
    const timer = setTimeout(() => setOutcome(measureRingDistortion(image, data)), 60);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the parts of data that are measured
  }, [image, centre, profile, addedRings, removedRings, exactRings, applied]);

  const found = outcome?.ok ? outcome : null;
  const suggested = !applied && found?.significant === true;
  const value = applied ?? (suggested ? found : null);
  const widths = useMemo(() => {
    if (!value) return null;
    const ringsWith = (distortion: typeof value | null) =>
      ringsOf(data, computeProfile(image, { ...data, distortion }));
    return widthsBeforeAfter(ringsWith(null), ringsWith(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
  }, [image, centre, profile, addedRings, removedRings, exactRings, value]);

  const use = (on: boolean) =>
    update(
      distortionPatch(
        image,
        data,
        on && found
          ? {
              ratio: found.ratio,
              azimuth: found.azimuth,
              ratioError: found.ratioError,
              azimuthError: found.azimuthError,
            }
          : null,
      ),
    );
  const off = found ? Math.hypot(found.shift.x, found.shift.y) : 0;

  return (
    <section class="process-step is-on" aria-labelledby="distortion-title">
      <h3 id="distortion-title" class="process-step-title">
        Elliptical distortion{' '}
        <HelpTip term="elliptical distortion">
          <p>
            The lenses of the microscope often stretch a diffraction pattern slightly along one
            direction, so the rings are ellipses, typically by one to a few per cent. Averaged
            around circles, such rings become broader and close ones run together. The stretch is
            measured from the radius of each ring on 36 arcs of 10°. The correction makes the rings
            round and keeps their area, so the calibration stays as it is.
          </p>
          <p>
            A tilted or strained film also gives elliptical rings. Do not correct when that is what
            you want to measure.
          </p>
        </HelpTip>
      </h3>
      <div class="radiation-fields">
        <label class="check">
          <input
            type="checkbox"
            checked={applied !== null}
            disabled={!applied && !suggested}
            onChange={(e) => use(e.currentTarget.checked)}
          />{' '}
          Correct elliptical distortion
        </label>
      </div>
      <p class="field-hint" role="status">
        {outcome === null
          ? 'Measuring the rings in every direction…'
          : !outcome.ok
            ? `Not determined${applied ? ' again' : ''}: ${NOT_DETERMINED[outcome.reason]}`
            : applied
              ? outcome.significant
                ? `The rings now give a ratio of ${outcome.ratio.toFixed(4)} ± ${outcome.ratioError.toFixed(4)} at ${outcome.azimuth.toFixed(0)}°, which differs from the correction in use.`
                : 'Corrected. The rings are round now, within the uncertainty.'
              : outcome.significant
                ? 'The rings are measurably elliptical. Correcting them is suggested.'
                : `No distortion found: the ratio of the axes is ${outcome.ratio.toFixed(4)} ± ${outcome.ratioError.toFixed(4)}, too close to 1 to matter. There is nothing to correct.`}
      </p>
      {applied && found?.significant && (
        <button type="button" class="btn btn-quiet" onClick={() => use(true)}>
          Use the new value
        </button>
      )}
      {value && (
        <dl class="summary-grid">
          <div>
            <dt>Long axis / short axis</dt>
            <dd>
              {value.ratio.toFixed(4)} ± {value.ratioError.toFixed(4)}
            </dd>
          </div>
          <div>
            <dt>Direction of the long axis, anticlockwise from horizontal</dt>
            <dd>
              {value.azimuth.toFixed(1)}° ± {value.azimuthError.toFixed(1)}°
            </dd>
          </div>
          {widths && (
            <div>
              <dt>
                Ring width, median FWHM of {widths.rings} ring{widths.rings === 1 ? '' : 's'}
              </dt>
              <dd>
                {widths.before.toFixed(1)} px before, {widths.after.toFixed(1)} px corrected
              </dd>
            </div>
          )}
          {found && (
            <div>
              <dt>Measured on</dt>
              <dd>
                {found.rings} ring{found.rings === 1 ? '' : 's'}: {found.sectors} of{' '}
                {36 * found.rings} arcs of 10°
              </dd>
            </div>
          )}
        </dl>
      )}
      {suggested && found?.rings === 1 && (
        <p class="field-hint">
          This rests on a single ring. Two rings run together with uneven texture can look the same,
          so check that the ellipse follows the ring.
        </p>
      )}
      {found && centre && off > Math.max(0.15, 4 * found.shiftError) && (
        <p class="field-hint">
          The rings also place the centre {off.toFixed(2)} px away, at (
          {(centre.x + found.shift.x).toFixed(2)}, {(centre.y + found.shift.y).toFixed(2)}). You can
          type this in the Centre step.
        </p>
      )}
    </section>
  );
}
