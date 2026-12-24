import { useMemo, useState } from 'preact/hooks';
import type { Cell } from '../../core/xrd/reference/powder';
import {
  sectionAxes,
  type DensityMap,
  type DensityPeak,
  type Section,
} from '../../core/xrd/structure/density';
import {
  atomsNearPlane,
  drawSection,
  PLANE_REACH,
  planeDistance,
} from '../../core/xrd/structure/densitySection';
import { parseSymop } from '../../core/xrd/reference/symmetry';
import type { CellAtom, Vec3 } from '../../core/xrd/structure/geometry';
import { applySymop } from '../../core/xrd/structure/geometry';
import { downloadBlob, fileStem } from '../../ui/plot/export';

const AXIS_NAMES = ['a', 'b', 'c'] as const;
const AXIS_VARIABLES = ['x', 'y', 'z'] as const;
const MARGIN = 0.1;

interface DensityPlotProps {
  map: DensityMap;
  cell: Cell;
  /** Cell axis the section is cut across and its fractional height. */
  axis: Section['axis'];
  height: number;
  step: number;
  atoms: readonly CellAtom[];
  ops: readonly string[];
  /** Difference peaks to mark, numbered as in the table. */
  peaks: readonly DensityPeak[];
  title: string;
}

/** Colours of an exported drawing: a light page whatever the theme. */
const EXPORT_STYLE = {
  '.density-frame': 'fill:none;stroke:#000000;stroke-width:1',
  '.density-positive': 'fill:none;stroke:#0072b2;stroke-width:1',
  '.density-negative': 'fill:none;stroke:#b42318;stroke-width:1;stroke-dasharray:4 3',
  '.density-atom': 'fill:#ffffff;stroke:#000000;stroke-width:1',
  '.density-peak': 'fill:none;stroke:#000000;stroke-width:1.5',
  text: 'font-family:Arial,Helvetica,sans-serif;fill:#000000;stroke:none',
};

/** One section through a density map: contours in e/Å³, the atoms near the plane and the peaks. */
export function DensityPlot(props: DensityPlotProps) {
  const { map, cell, axis, height, step, atoms, ops, peaks, title } = props;
  const section = useMemo<Section>(() => ({ axis, height }), [axis, height]);
  const [hover, setHover] = useState<string | null>(null);
  const drawing = useMemo(() => drawSection(map, cell, section, step), [map, cell, section, step]);
  const [iu, iv] = sectionAxes(axis);
  const marks = useMemo(() => {
    const [iu, iv] = sectionAxes(section.axis);
    const near = atomsNearPlane(cell, section, atoms);
    const symops = ops.map(parseSymop);
    const crosses = peaks.flatMap((peak, i) => {
      const seen = new Map<string, { n: number; u: number; v: number }>();
      for (const op of symops) {
        const x = applySymop(op, peak.x).map((v) => v - Math.floor(v)) as Vec3;
        // Weak peaks are many and mean little: only those right on the plane are marked.
        const reach = peak.reading === 'weak' ? 0.05 : PLANE_REACH;
        if (planeDistance(cell, section, x) > reach) continue;
        const [u, v] = [x[iu] as number, x[iv] as number];
        seen.set(`${u.toFixed(2)} ${v.toFixed(2)}`, { n: i + 1, u, v });
      }
      return [...seen.values()];
    });
    return { near, crosses };
  }, [cell, section, atoms, ops, peaks]);

  // Sizes in Å: lines keep their width in pixels, marks and letters scale with the drawing.
  const span = Math.max(drawing.width, drawing.height);
  const pad = MARGIN * span;
  const letter = 0.035 * span;
  const radius = 0.014 * span;
  const [ox, oy] = drawing.place(0, 0);
  const [ux, uy] = drawing.place(1, 0);
  const [wx, wy] = drawing.place(0, 1);
  const plane = `${AXIS_VARIABLES[axis]} = ${height.toFixed(3)}`;
  const empty = drawing.positive === '' && drawing.negative === '';

  const move = (e: PointerEvent) => {
    const svg = e.currentTarget as SVGSVGElement;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    const [u, v] = drawing.locate(at.x, at.y);
    if (u < 0 || u > 1 || v < 0 || v > 1) return setHover(null);
    setHover(
      `${AXIS_VARIABLES[iu]} = ${u.toFixed(3)}, ${AXIS_VARIABLES[iv]} = ${v.toFixed(3)}: ${drawing.valueAt(u, v).toFixed(2)} e/Å³`,
    );
  };
  const save = (e: Event) => {
    const svg = (e.currentTarget as HTMLElement)
      .closest('.density-plot')
      ?.querySelector<SVGSVGElement>('svg');
    if (!svg) return;
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', '800');
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = Object.entries(EXPORT_STYLE)
      .map(([k, v]) => `${k}{${v}}`)
      .join('');
    copy.prepend(style);
    downloadBlob(
      new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }),
      `${fileStem(title)}-${AXIS_VARIABLES[axis]}-${height.toFixed(3)}.svg`,
    );
  };

  return (
    <figure class="density-plot">
      <svg
        viewBox={`${-pad} ${-pad} ${drawing.width + 2 * pad} ${drawing.height + 2 * pad}`}
        role="img"
        aria-label={`${title}, section ${plane}. Values from ${drawing.min.toFixed(2)} to ${drawing.max.toFixed(2)} electrons per cubic ångström.`}
        onPointerMove={move}
        onPointerLeave={() => setHover(null)}
      >
        <path class="density-negative" vector-effect="non-scaling-stroke" d={drawing.negative} />
        <path class="density-positive" vector-effect="non-scaling-stroke" d={drawing.positive} />
        <path class="density-frame" vector-effect="non-scaling-stroke" d={drawing.outline} />
        {marks.near.map(({ label, u, v }) => {
          const [x, y] = drawing.place(u, v);
          return (
            <g key={`${label}${u}${v}`}>
              <circle
                class="density-atom"
                vector-effect="non-scaling-stroke"
                cx={x}
                cy={y}
                r={radius}
              />
              <text x={x + 1.4 * radius} y={y - 1.2 * radius} font-size={letter}>
                {label}
              </text>
            </g>
          );
        })}
        {marks.crosses.map(({ n, u, v }) => {
          const [x, y] = drawing.place(u, v);
          const r = radius;
          return (
            <g key={`${n}${u}${v}`}>
              <path
                class="density-peak"
                vector-effect="non-scaling-stroke"
                d={`M${x - r} ${y - r}L${x + r} ${y + r}M${x - r} ${y + r}L${x + r} ${y - r}`}
              />
              <text x={x + 1.4 * r} y={y + 3.2 * r} font-size={letter}>
                {n}
              </text>
            </g>
          );
        })}
        <text x={ox - letter} y={oy + letter} font-size={letter}>
          0
        </text>
        <text x={ux + 0.4 * letter} y={uy + letter} font-size={letter} font-style="italic">
          {AXIS_NAMES[iu]}
        </text>
        <text x={wx - letter} y={wy - 0.4 * letter} font-size={letter} font-style="italic">
          {AXIS_NAMES[iv]}
        </text>
      </svg>
      <figcaption>
        <p class="field-hint">
          Plane {plane}. Lines every {step} e/Å³: solid above zero, dashed below. Values here run
          from {drawing.min.toFixed(2)} to {drawing.max.toFixed(2)} e/Å³.
          {empty &&
            ' No line is drawn because nothing in this plane reaches the contour step.'}{' '}
          Circles are atoms and crosses are numbered peaks within {PLANE_REACH} Å of the plane.
        </p>
        <p class="density-readout">{hover ?? 'Point at the map to read the density.'}</p>
        <button type="button" class="btn" onClick={save}>
          Download section (.svg)
        </button>
      </figcaption>
    </figure>
  );
}
