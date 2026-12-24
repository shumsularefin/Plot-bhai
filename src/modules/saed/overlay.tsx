import type { Point } from '../../core/particles/geometry';
import { ringPoint, type Distortion } from '../../core/saed/ellipse';

/**
 * Where the label of the i-th ring sits: alternately on the upper left and upper right of the
 * ring, with a small stagger, so labels of neighbouring rings do not collide.
 */
export function labelPlacement(i: number): { angle: number; left: boolean } {
  const left = i % 2 === 0;
  const stagger = ((i >> 1) % 3) * 0.14;
  return { angle: left ? (-3 * Math.PI) / 4 + stagger : -Math.PI / 4 - stagger, left };
}

export interface OverlayRing {
  radius: number;
  label?: string;
  kind: 'measured' | 'phase' | 'fit';
  /** Highlighted (for example the ring chosen in a table). */
  strong?: boolean;
}

/**
 * Marks over the pattern, in screen coordinates: the centre, rings and clicked points. `s` maps
 * original image pixels to the screen and `zoom` is screen pixels per image pixel. With a
 * corrected distortion the rings are drawn as the ellipses they are on the image.
 */
export function RingOverlay({
  s,
  zoom,
  centre,
  rings = [],
  points = [],
  circle = null,
  distortion = null,
}: {
  s: (p: Point) => Point;
  zoom: number;
  centre: Point | null;
  rings?: readonly OverlayRing[];
  points?: readonly Point[];
  /** A circle with its own centre, for example one fitted to clicked points (image pixels). */
  circle?: { x: number; y: number; r: number } | null;
  /** Elliptical distortion of the pattern, when it is corrected. */
  distortion?: Distortion | null | undefined;
}) {
  const c = centre ? s(centre) : null;
  const stretch = Math.sqrt(distortion?.ratio ?? 1);
  return (
    <g class="saed-overlay">
      {c &&
        rings.map((ring, i) => {
          const r = ring.radius * zoom;
          const cls = `saed-ring is-${ring.kind}${ring.strong ? ' is-strong' : ''}`;
          const { angle, left } = labelPlacement(i);
          const at = ringPoint(distortion, r, angle);
          const shape = {
            cx: c.x,
            cy: c.y,
            rx: r * stretch,
            ry: r / stretch,
            // SVG turns clockwise; the azimuth is given anticlockwise.
            transform: distortion ? `rotate(${-distortion.azimuth} ${c.x} ${c.y})` : undefined,
          };
          return (
            <g key={`${ring.kind}-${i}`}>
              <ellipse {...shape} class="saed-ring-halo" fill="none" />
              <ellipse {...shape} class={cls} fill="none" />
              {ring.label && (
                <text
                  x={c.x + at.x}
                  y={c.y + at.y}
                  class={`shape-label saed-ring-label is-${ring.kind}`}
                  text-anchor={left ? 'end' : 'start'}
                >
                  {ring.label}
                </text>
              )}
            </g>
          );
        })}
      {circle && (
        <>
          <circle
            cx={s(circle).x}
            cy={s(circle).y}
            r={circle.r * zoom}
            class="saed-ring-halo"
            fill="none"
          />
          <circle
            cx={s(circle).x}
            cy={s(circle).y}
            r={circle.r * zoom}
            class="saed-ring is-fit"
            fill="none"
          />
        </>
      )}
      {points.map((p, i) => {
        const q = s(p);
        return <circle key={i} cx={q.x} cy={q.y} r={4} class="saed-point" />;
      })}
      {c && (
        <g class="saed-centre">
          <line x1={c.x - 10} y1={c.y} x2={c.x + 10} y2={c.y} class="shape-halo" />
          <line x1={c.x} y1={c.y - 10} x2={c.x} y2={c.y + 10} class="shape-halo" />
          <line x1={c.x - 10} y1={c.y} x2={c.x + 10} y2={c.y} class="saed-centre-mark" />
          <line x1={c.x} y1={c.y - 10} x2={c.x} y2={c.y + 10} class="saed-centre-mark" />
        </g>
      )}
    </g>
  );
}
