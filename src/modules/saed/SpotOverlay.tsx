import type { Point } from '../../core/particles/geometry';
import { RingOverlay } from './overlay';

export interface OverlaySpot extends Point {
  /** Radius of the mark, image pixels; at least 6 screen pixels are drawn. */
  radius?: number;
  label?: string;
  kind: 'found' | 'outside' | 'mirror';
}

export interface OverlayPrediction extends Point {
  label: string;
  kind: 'allowed' | 'double' | 'missing';
}

const MARK = 6;

/**
 * Marks of a spot pattern, in screen coordinates: circles on the spots, squares where a solution
 * predicts them, labels and the direct beam. `s` maps original image pixels to the screen.
 */
export function SpotOverlay({
  s,
  zoom,
  centre,
  spots = [],
  predictions = [],
  basis = null,
}: {
  s: (p: Point) => Point;
  zoom: number;
  centre: Point | null;
  spots?: readonly OverlaySpot[];
  predictions?: readonly OverlayPrediction[];
  /** Ends of the two shortest lattice vectors from the centre, with their names. */
  basis?: readonly (Point & { label: string })[] | null;
}) {
  const c = centre ? s(centre) : null;
  return (
    <g class="saed-overlay">
      {spots.map((spot, i) => {
        const p = s(spot);
        const r = Math.max(MARK, (spot.radius ?? 0) * zoom);
        return (
          <g key={`spot-${i}`}>
            <circle cx={p.x} cy={p.y} r={r} class="saed-ring-halo" fill="none" />
            <circle cx={p.x} cy={p.y} r={r} class={`saed-spot is-${spot.kind}`} fill="none" />
            {spot.label && (
              <text x={p.x + r + 2} y={p.y - r + 2} class="shape-label saed-spot-label">
                {spot.label}
              </text>
            )}
          </g>
        );
      })}
      {predictions.map((spot, i) => {
        const p = s(spot);
        const cls = `saed-prediction is-${spot.kind}`;
        const box = { x: p.x - MARK, y: p.y - MARK, width: 2 * MARK, height: 2 * MARK };
        return (
          <g key={`prediction-${i}`}>
            <rect {...box} class="saed-ring-halo" fill="none" />
            <rect {...box} class={cls} fill="none" />
            {spot.label && (
              <text
                x={p.x}
                y={p.y - MARK - 4}
                text-anchor="middle"
                class={`shape-label saed-spot-label is-${spot.kind}`}
              >
                {spot.label}
              </text>
            )}
          </g>
        );
      })}
      {c &&
        basis?.map((end) => {
          const p = s(end);
          return (
            <g key={end.label}>
              <line x1={c.x} y1={c.y} x2={p.x} y2={p.y} class="shape-halo" />
              <line x1={c.x} y1={c.y} x2={p.x} y2={p.y} class="saed-basis" />
              <text
                x={(c.x + p.x) / 2 + 6}
                y={(c.y + p.y) / 2 - 6}
                class="shape-label saed-basis-label"
              >
                {end.label}
              </text>
            </g>
          );
        })}
      <RingOverlay s={s} zoom={zoom} centre={centre} />
    </g>
  );
}
