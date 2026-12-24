import { h, render } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { niceTicks } from './axes';
import {
  downloadBlob,
  EXPORT_FONTS,
  figureSize,
  fileStem,
  svgToPng,
  type ExportSettings,
} from './export';

export type IntensityScale = 'linear' | 'sqrt' | 'log';

export interface HeatMapData {
  from: number;
  to: number;
  /** One row of intensities per pattern, all of the same length; NaN where there are no data. */
  rows: readonly Float64Array[];
  /** One name per row; the first row is drawn at the bottom. */
  names: readonly string[];
}

/** Ten even steps of matplotlib's viridis map (CC0), dark to light: readable without colour. */
const COLOURS = [
  [68, 1, 84],
  [72, 40, 120],
  [62, 73, 137],
  [49, 104, 142],
  [38, 130, 142],
  [31, 158, 137],
  [53, 183, 121],
  [110, 206, 88],
  [181, 222, 43],
  [253, 231, 37],
] as const;

/** Colour of a fraction 0 to 1 as red, green and blue. */
export function heatColour(fraction: number): [number, number, number] {
  const at = Math.min(1, Math.max(0, fraction)) * (COLOURS.length - 1);
  const i = Math.min(COLOURS.length - 2, Math.floor(at));
  const mix = (k: 0 | 1 | 2) => {
    const [low, high] = [COLOURS[i]?.[k] ?? 0, COLOURS[i + 1]?.[k] ?? 0];
    return Math.round(low + (high - low) * (at - i));
  };
  return [mix(0), mix(1), mix(2)];
}

/**
 * The range of values the colours cover. Linear and square root start at the lowest value (not
 * below 0 for the root); the logarithm covers at most four decades below the highest.
 */
export function heatRange(rows: readonly Float64Array[], scale: IntensityScale): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const row of rows)
    for (const v of row)
      if (Number.isFinite(v)) {
        low = Math.min(low, v);
        high = Math.max(high, v);
      }
  if (!(high > low)) return [0, 1];
  if (scale === 'linear') return [low, high];
  if (scale === 'sqrt') return [Math.max(0, low), Math.max(high, 0)];
  return [Math.max(low, high * 1e-4), high];
}

const shape = (v: number, scale: IntensityScale) =>
  scale === 'linear' ? v : scale === 'sqrt' ? Math.sqrt(Math.max(0, v)) : Math.log(v);

/** Position of a value on the colour bar, 0 to 1. */
export function heatFraction(
  value: number,
  [low, high]: readonly [number, number],
  scale: IntensityScale,
): number {
  const [a, b] = [shape(low, scale), shape(high, scale)];
  return (shape(Math.max(value, low), scale) - a) / (b - a);
}

/**
 * The map as a PNG with one pixel column per value; missing values stay clear. Every pattern is
 * several pixels high, so that smoothing keeps narrow peaks without mixing the patterns.
 */
function rasterUrl(rows: readonly Float64Array[], scale: IntensityScale): string {
  const width = rows[0]?.length ?? 0;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  const tall = Math.max(1, Math.ceil(480 / Math.max(1, rows.length)));
  canvas.height = Math.max(1, rows.length * tall);
  const context = canvas.getContext('2d');
  if (!context || width === 0) return '';
  const image = context.createImageData(width, rows.length * tall);
  const range = heatRange(rows, scale);
  rows.forEach((row, r) => {
    const line = (rows.length - 1 - r) * tall;
    row.forEach((v, c) => {
      if (!Number.isFinite(v)) return;
      const colour = [...heatColour(heatFraction(v, range, scale)), 255];
      for (let k = 0; k < tall; k++) image.data.set(colour, 4 * ((line + k) * width + c));
    });
  });
  context.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

/** Values marked on the colour bar. */
function barTicks([low, high]: [number, number], scale: IntensityScale) {
  if (scale !== 'log') return niceTicks(low, high, 5);
  const out: { value: number; label: string }[] = [];
  for (let e = Math.ceil(Math.log10(low)); e <= Math.log10(high) + 1e-9; e++) {
    const value = 10 ** e;
    out.push({ value, label: String(Number(value.toPrecision(1))) });
  }
  return out;
}

interface HeatSvgProps {
  data: HeatMapData;
  url: string;
  scale: IntensityScale;
  xLabel: string;
  valueLabel: string;
  width: number;
  height: number;
  fontSize: number;
  print?: { fontFamily: string };
  svgAttributes?: Record<string, string>;
}

const clip = (name: string, most: number) =>
  name.length > most ? `${name.slice(0, Math.max(1, most - 1))}…` : name;

function HeatSvg(props: HeatSvgProps) {
  const { data, url, scale, xLabel, valueLabel, width, height, fontSize, print } = props;
  const most = Math.max(6, Math.floor((width * 0.28) / (fontSize * 0.55)));
  const longest = Math.max(0, ...data.names.map((n) => clip(n, most).length));
  const m = {
    top: fontSize * 0.8,
    right: fontSize * 7,
    bottom: fontSize * 3.6,
    left: fontSize * (1.4 + 0.55 * longest),
  };
  const innerW = Math.max(1, width - m.left - m.right);
  const innerH = Math.max(1, height - m.top - m.bottom);
  const px = (x: number) => ((x - data.from) / (data.to - data.from)) * innerW;
  const slot = innerH / Math.max(1, data.names.length);
  // Names that would run into each other are thinned out evenly.
  const every = Math.max(1, Math.ceil((fontSize * 1.15) / slot));
  const range = heatRange(data.rows, scale);
  const ticks = niceTicks(data.from, data.to, Math.max(2, Math.round(innerW / (fontSize * 5))));
  const barX = innerW + fontSize;
  const barY = (v: number) => innerH * (1 - heatFraction(v, range, scale));
  const ink = print ? '#000000' : undefined;
  const text = print ? { 'font-family': print.fontFamily, 'font-size': fontSize, fill: ink } : {};
  const textClass = print ? undefined : 'plot-text';
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      class={print ? undefined : 'plot-svg'}
      {...props.svgAttributes}
    >
      {print && <rect width={width} height={height} fill="#ffffff" />}
      <g transform={`translate(${m.left} ${m.top})`}>
        <image href={url} width={innerW} height={innerH} preserveAspectRatio="none" />
        {Array.from({ length: 48 }, (_, i) => (
          <rect
            key={i}
            x={barX}
            y={innerH * (1 - (i + 1) / 48)}
            width={fontSize}
            height={innerH / 48 + 0.5}
            fill={`rgb(${heatColour((i + 0.5) / 48).join(' ')})`}
          />
        ))}
        <g
          class={print ? undefined : 'plot-ink'}
          stroke={ink}
          stroke-width={print ? 0.75 : 1}
          fill="none"
        >
          <rect width={innerW} height={innerH} fill="none" />
          <rect x={barX} width={fontSize} height={innerH} fill="none" />
          {ticks.map((t) => (
            <path key={t.value} d={`M${px(t.value).toFixed(2)} ${innerH}v${fontSize * 0.4}`} />
          ))}
          {barTicks(range, scale).map((t) => (
            <path
              key={t.value}
              d={`M${barX + fontSize} ${barY(t.value).toFixed(2)}h${fontSize * 0.3}`}
            />
          ))}
        </g>
        <g class={textClass} {...text}>
          {ticks.map((t) => (
            <text key={t.value} x={px(t.value)} y={innerH + fontSize * 1.5} text-anchor="middle">
              {t.label}
            </text>
          ))}
          <text x={innerW / 2} y={innerH + fontSize * 3} text-anchor="middle">
            {xLabel}
          </text>
          {data.names.map((name, i) =>
            i % every === 0 ? (
              <text
                key={i}
                x={-fontSize * 0.5}
                y={innerH - slot * (i + 0.5)}
                dy="0.35em"
                text-anchor="end"
              >
                {clip(name, most)}
              </text>
            ) : null,
          )}
          {barTicks(range, scale).map((t) => (
            <text key={t.value} x={barX + fontSize * 1.5} y={barY(t.value)} dy="0.35em">
              {t.label}
            </text>
          ))}
          <text
            transform={`translate(${innerW + m.right - fontSize * 0.5} ${innerH / 2}) rotate(-90)`}
            text-anchor="middle"
          >
            {valueLabel}
          </text>
        </g>
      </g>
    </svg>
  );
}

const PT_PER_MM = 72 / 25.4;

interface HeatMapProps {
  data: HeatMapData;
  scale: IntensityScale;
  xLabel: string;
  valueLabel: string;
  description: string;
  exportSettings: ExportSettings;
  exportName: string;
}

/** Colour map of several patterns that fills its container, with SVG and PNG export. */
export function HeatMap(props: HeatMapProps) {
  const { data, scale, xLabel, valueLabel, description, exportSettings } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    setWidth(Math.floor(element.getBoundingClientRect().width));
    return () => observer.disconnect();
  }, []);
  const url = useMemo(() => rasterUrl(data.rows, scale), [data.rows, scale]);
  const stem = fileStem(props.exportName);
  const markup = () => {
    const size = figureSize(exportSettings);
    const host = document.createElement('div');
    render(
      h(HeatSvg, {
        data,
        url,
        scale,
        xLabel,
        valueLabel,
        width: size.widthMm * PT_PER_MM,
        height: size.heightMm * PT_PER_MM,
        fontSize: exportSettings.fontSizePt,
        print: { fontFamily: EXPORT_FONTS[exportSettings.font].family },
        svgAttributes: { width: `${size.widthMm}mm`, height: `${size.heightMm}mm` },
      }),
      host,
    );
    const svg = host.firstElementChild;
    const text = svg ? new XMLSerializer().serializeToString(svg) : '';
    render(null, host);
    return `<?xml version="1.0" encoding="UTF-8"?>\n${text}\n`;
  };
  const png = async (dpi: number) => {
    try {
      downloadBlob(
        await svgToPng(markup(), figureSize(exportSettings), dpi),
        `${stem}-${dpi}dpi.png`,
      );
      setStatus(`Saved ${stem}-${dpi}dpi.png.`);
    } catch {
      setStatus(`This browser could not create a ${dpi} dpi image. Try 300 dpi or SVG.`);
    }
  };
  return (
    <figure class="heat-map">
      <div ref={ref} role="img" aria-label={description}>
        {width > 0 && (
          <HeatSvg
            {...{ data, url, scale, xLabel, valueLabel, width }}
            height={Math.round(Math.min(480, Math.max(260, width * 0.5)))}
            fontSize={12}
          />
        )}
      </div>
      <div class="export-actions">
        <button
          type="button"
          class="btn"
          onClick={() => {
            downloadBlob(new Blob([markup()], { type: 'image/svg+xml' }), `${stem}.svg`);
            setStatus(`Saved ${stem}.svg.`);
          }}
        >
          Download SVG
        </button>
        <button type="button" class="btn" onClick={() => void png(300)}>
          PNG 300 dpi
        </button>
        <button type="button" class="btn" onClick={() => void png(600)}>
          PNG 600 dpi
        </button>
        <p class="field-hint" role="status">
          {status ?? 'Uses the figure size and font set under Export figure.'}
        </p>
      </div>
    </figure>
  );
}
