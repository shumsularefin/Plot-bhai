import type { SaedCalibration } from '../../core/saed/calibration';
import { distance, type Point } from '../../core/particles/geometry';
import type { DecodedImage } from '../particles/decode';
import type { SaedData } from './data';
import { spotDistance, useSpots } from './spotAnalysis';
import { SpotOverlay, type OverlaySpot } from './SpotOverlay';

/** Screen pixels between neighbouring spots that a d-spacing needs. */
const LABEL_ROOM = 60;

/** What the steps shared with the ring analysis show for a spot pattern. */
interface MarksProps {
  image: DecodedImage;
  data: SaedData;
  s: (p: Point) => Point;
  zoom: number;
}

/** Step 2: the spots found, and where each would lie turned by 180° about the centre. */
export function CentreSpotMarks({ image, data, s, zoom }: MarksProps) {
  const { spots } = useSpots(image, data);
  const { centre } = data;
  const marks: OverlaySpot[] = spots.flatMap((p) => [
    { x: p.x, y: p.y, radius: p.fwhm, kind: 'found' as const },
    ...(centre
      ? [{ x: 2 * centre.x - p.x, y: 2 * centre.y - p.y, radius: p.fwhm, kind: 'mirror' as const }]
      : []),
  ]);
  return <SpotOverlay s={s} zoom={zoom} centre={centre} spots={marks} />;
}

/** The help on the centre of a spot pattern. */
export function SpotCentreHelp() {
  return (
    <p>
      Every distance and angle is measured from the direct beam. The automatic search uses the
      symmetry of the pattern: turned by 180° about the true centre, a spot pattern lies on itself.
      Blue circles mark the spots found, dashed yellow circles where each of them lies after that
      turn; most yellow circles should have a spot in them. The centre need not be exact, because
      the lattice fitted to the spots in the next step finds it again to a fraction of a pixel.
    </p>
  );
}

/** Step 4: the spots with their d-spacings, or their numbers without a calibration. */
export function CalibrateSpotMarks({ image, data, s, zoom }: MarksProps) {
  const { spots, lattice, scale } = useSpots(image, data);
  const centre = lattice?.centre ?? data.centre;
  // Close together, only the innermost spots are labelled; zooming in brings the others.
  const room = !lattice || lattice.lengthA * zoom >= LABEL_ROOM;
  return (
    <SpotOverlay
      s={s}
      zoom={zoom}
      centre={centre}
      spots={spots.map((p) => ({
        x: p.x,
        y: p.y,
        radius: p.fwhm,
        kind: 'found' as const,
        label:
          !room && p.n > 4
            ? ''
            : scale && centre
              ? `${(1 / scale.toG(distance(p, centre))).toFixed(2)} Å`
              : String(p.n),
      }))}
    />
  );
}

/** Step 4: choosing the spot whose spacing is known. */
export function SpotChoice({
  image,
  data,
  cal,
  set,
}: {
  image: DecodedImage;
  data: SaedData;
  cal: Extract<SaedCalibration, { kind: 'ring' }>;
  set: (next: SaedCalibration) => void;
}) {
  const analysis = useSpots(image, data);
  return (
    <label class="inline-field">
      Spot
      <select
        value={cal.radiusPx === null ? '' : String(cal.radiusPx)}
        onChange={(e) => {
          const v = e.currentTarget.value;
          set({ ...cal, radiusPx: v === '' ? null : Number(v) });
        }}
      >
        <option value="">Choose a spot</option>
        {analysis.spots.map((p) => {
          const r = spotDistance(analysis, data, p);
          return (
            <option key={p.n} value={String(r)}>
              Spot {p.n}, {r.toFixed(2)} px from the centre
            </option>
          );
        })}
      </select>
    </label>
  );
}
