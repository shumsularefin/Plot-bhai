import type { Point } from '../../core/particles/geometry';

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
 * original image pixels to the screen and `zoom` is screen pixels per image pixel.
 */
export function RingOverlay({
  s,
  zoom,
  centre,
  rings = [],
  points = [],
  circle = null,
}: {
  s: (p: Point) => Point;
  zoom: number;
  centre: Point | null;
  rings?: readonly OverlayRing[];
  points?: readonly Point[];
  /** A circle with its own centre, for example one fitted to clicked points (image pixels). */
  circle?: { x: number; y: number; r: number } | null;
}) {
  const c = centre ? s(centre) : null;
  return (
    <g class="saed-overlay">
      {c &&
        rings.map((ring, i) => {
          const r = ring.radius * zoom;
          const cls = `saed-ring is-${ring.kind}${ring.strong ? ' is-strong' : ''}`;
          const { angle, left } = labelPlacement(i);
          return (
            <g key={`${ring.kind}-${i}`}>
              <circle cx={c.x} cy={c.y} r={r} class="saed-ring-halo" fill="none" />
              <circle cx={c.x} cy={c.y} r={r} class={cls} fill="none" />
              {ring.label && (
                <text
                  x={c.x + r * Math.cos(angle)}
                  y={c.y + r * Math.sin(angle)}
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
