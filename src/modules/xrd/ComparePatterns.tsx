import { useMemo, useState } from 'preact/hooks';
import {
  onAxis,
  patternDifference,
  patternMap,
  type XAxis,
} from '../../core/xrd/analysis/comparePatterns';
import type { ProcessingResult } from '../../core/xrd/process/pipeline';
import { ANODES } from '../../core/xrd/radiation';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import { HeatMap, type IntensityScale } from '../../ui/plot/HeatMap';
import { PlotPanel } from '../../ui/plot/PlotPanel';
import type { SeriesSource } from '../../ui/plot/series';
import type { StepContext } from '../../ui/wizard/types';
import { downloadCsv } from './csv';
import type { XrdData } from './data';
import { ExpansionBlock } from './ExpansionBlock';
import { ProcessedFeed } from './ExportStep';
import { xrdLabels } from './labels';
import { DEFAULT_SERIES, seriesValue } from './seriesReport';

type View = 'waterfall' | 'map' | 'difference';
const VIEWS: Record<View, string> = {
  waterfall: 'Curves',
  map: 'Heat map',
  difference: 'Difference of two',
};
const AXES: Record<XAxis, { name: string; unit: string; label: string }> = {
  twoTheta: { name: '2θ', unit: '°', label: '2θ (°)' },
  d: { name: 'd', unit: 'Å', label: 'd (Å)' },
  q: { name: 'Q', unit: 'Å⁻¹', label: 'Q (Å⁻¹)' },
};
const COLUMNS = 1200;

interface Props extends StepContext<XrdData> {
  phases: readonly ReferencePhase[] | null;
}

/**
 * Results step, with two or more patterns: all cleaned patterns as curves (over each other, offset
 * or stacked), as a heat map, or the difference of two, against 2θ, d or Q; and the thermal
 * expansion of the cell when the patterns are a temperature series.
 */
export function ComparePatterns({ data, update, phases }: Props) {
  const [processed, setProcessed] = useState<Record<string, ProcessingResult | null>>({});
  const onResult = (id: string, result: ProcessingResult | null) =>
    setProcessed((all) => (all[id] === result ? all : { ...all, [id]: result }));
  const [view, setView] = useState<View>('waterfall');
  const [axis, setAxis] = useState<XAxis>('twoTheta');
  const [scale, setScale] = useState<IntensityScale>('sqrt');
  const [ordered, setOrdered] = useState(false);
  const [each, setEach] = useState(true);
  const [pair, setPair] = useState<[string, string]>([
    data.patterns[0]?.id ?? '',
    data.patterns[1]?.id ?? '',
  ]);
  const [fitScale, setFitScale] = useState(true);
  const [range, setRange] = useState<[string, string]>(['', '']);
  const lambda = ANODES[data.radiation.anode].kAlpha1;
  const x = AXES[axis];
  const series = data.rietveld.series ?? DEFAULT_SERIES;

  const sources = useMemo<SeriesSource[]>(() => {
    const list = data.patterns.flatMap((pattern, i) => {
      const result = processed[pattern.id];
      if (!result) return [];
      const curve = onAxis({ x: result.twoTheta, y: result.intensity }, axis, lambda);
      return [
        {
          id: pattern.id,
          name: pattern.name,
          ...curve,
          unit: pattern.intensityUnit,
          colorIndex: i,
        },
      ];
    });
    const value = (id: string) => seriesValue(series, data, id) ?? Infinity;
    return ordered ? list.sort((p, q) => value(p.id) - value(q.id)) : list;
  }, [data, processed, axis, lambda, ordered, series]);

  const full = useMemo(
    () => [
      Math.min(...sources.map((s) => s.x[0] ?? Infinity)),
      Math.max(...sources.map((s) => s.x[s.x.length - 1] ?? -Infinity)),
    ],
    [sources],
  );
  const map = useMemo(() => {
    if (view !== 'map' || sources.length === 0) return null;
    const typed = range.map((t) => (t.trim() === '' ? NaN : Number(t)));
    const from = Number.isFinite(typed[0]) ? (typed[0] as number) : (full[0] as number);
    const to = Number.isFinite(typed[1]) ? (typed[1] as number) : (full[1] as number);
    if (!(to > from)) return null;
    const result = patternMap(sources, from, to, COLUMNS);
    const rows = each
      ? result.rows.map((row) => {
          const top = row.reduce((m, v) => (v > m ? v : m), 0);
          return top > 0 ? row.map((v) => v / top) : row;
        })
      : result.rows;
    return {
      ...result,
      rows,
      names: sources.map((s) => {
        const v = seriesValue(series, data, s.id);
        return ordered && v !== null ? String(v) : s.name;
      }),
    };
  }, [view, sources, range, full, each, ordered, series, data]);

  const [first, second] = pair.map((id) => sources.find((s) => s.id === id));
  const difference = useMemo(
    () =>
      view === 'difference' && first && second && first !== second
        ? patternDifference(first, second, fitScale ? 'fit' : 'none')
        : null,
    [view, first, second, fitScale],
  );
  const differenceSources = useMemo<SeriesSource[]>(
    () =>
      difference && first && second
        ? [
            { ...first, id: 'a', x: difference.x, y: difference.a, colorIndex: 0 },
            {
              ...second,
              id: 'b',
              name: `${second.name}${fitScale ? ` × ${difference.scale.toPrecision(4)}` : ''}`,
              x: difference.x,
              y: difference.b,
              colorIndex: 1,
            },
          ]
        : [],
    [difference, first, second, fitScale],
  );

  const labels = (normalised: boolean) => {
    const own = xrdLabels(normalised);
    return axis === 'twoTheta' ? own : { ...own, x: x.label };
  };
  const plotProps = {
    settings: data.plot,
    onSettingsChange: (patch: Partial<XrdData['plot']>) =>
      update({ plot: { ...data.plot, ...patch } }),
    labels,
    xName: x.name,
    xUnit: x.unit,
  };
  const choose = (index: 0 | 1, label: string) => (
    <label class="inline-field">
      {label}
      <select
        value={pair[index]}
        onChange={(e) => {
          const next: [string, string] = [...pair];
          next[index] = e.currentTarget.value;
          setPair(next);
        }}
      >
        {data.patterns.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <>
      {data.patterns.map((pattern) => (
        <ProcessedFeed key={pattern.id} pattern={pattern} data={data} onResult={onResult} />
      ))}
      <section class="process-step is-on" aria-labelledby="compare-title">
        <h3 id="compare-title" class="process-step-title">
          Compare the patterns
        </h3>
        <div class="process-step-body">
          <p class="field-hint">
            All patterns as cleaned in the Clean step. d and Q do not depend on the wavelength, so
            use them to compare with data from another X-ray tube.
          </p>
          <div class="radiation-fields">
            <label class="inline-field">
              View
              <select value={view} onChange={(e) => setView(e.currentTarget.value as View)}>
                {(Object.keys(VIEWS) as View[]).map((v) => (
                  <option key={v} value={v}>
                    {VIEWS[v]}
                  </option>
                ))}
              </select>
            </label>
            <label class="inline-field">
              Horizontal axis
              <select
                value={axis}
                onChange={(e) => {
                  setAxis(e.currentTarget.value as XAxis);
                  setRange(['', '']);
                }}
              >
                {(Object.keys(AXES) as XAxis[]).map((a) => (
                  <option key={a} value={a}>
                    {AXES[a].label}
                  </option>
                ))}
              </select>
            </label>
            {view === 'map' && (
              <>
                <label class="inline-field">
                  Colour scale
                  <select
                    value={scale}
                    onChange={(e) => setScale(e.currentTarget.value as IntensityScale)}
                  >
                    <option value="linear">Linear</option>
                    <option value="sqrt">Square root (shows weak peaks)</option>
                    <option value="log">Logarithmic</option>
                  </select>
                </label>
                {(['From', 'To'] as const).map((label, i) => (
                  <label key={label} class="inline-field">
                    {label} ({x.unit})
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      value={range[i]}
                      placeholder={
                        Number.isFinite(full[i]) ? (full[i] as number).toFixed(2) : undefined
                      }
                      onInput={(e) => {
                        const next: [string, string] = [...range];
                        next[i] = e.currentTarget.value;
                        setRange(next);
                      }}
                    />
                  </label>
                ))}
              </>
            )}
            {view === 'difference' && (
              <>
                {choose(0, 'Pattern')}
                {choose(1, 'Minus')}
              </>
            )}
          </div>
          {view !== 'difference' && (
            <label class="check">
              <input
                type="checkbox"
                checked={ordered}
                onChange={(e) => setOrdered(e.currentTarget.checked)}
              />
              Order by {series.label || 'series value'} (typed below, or the last number in the file
              name)
            </label>
          )}
          {view === 'map' && (
            <label class="check">
              <input
                type="checkbox"
                checked={each}
                onChange={(e) => setEach(e.currentTarget.checked)}
              />
              Scale every pattern to its own highest point
            </label>
          )}
          {view === 'difference' && (
            <label class="check">
              <input
                type="checkbox"
                checked={fitScale}
                onChange={(e) => setFitScale(e.currentTarget.checked)}
              />
              Scale the second pattern to fit the first
            </label>
          )}
        </div>
      </section>

      {view === 'waterfall' && sources.length > 0 && (
        <PlotPanel sources={sources} {...plotProps} exportName="xrd-comparison" />
      )}
      {view === 'map' &&
        (map ? (
          <HeatMap
            data={map}
            scale={scale}
            xLabel={x.label}
            valueLabel={each ? 'Intensity / highest' : 'Intensity (a.u.)'}
            description={`Heat map of ${map.names.length} patterns against ${x.name}, from ${map.names[0]} at the bottom to ${map.names[map.names.length - 1]} at the top.`}
            exportSettings={data.plot.export}
            exportName="xrd-heat-map"
          />
        ) : (
          <p class="message is-warning">
            <strong>Check:</strong> the range must run from a lower to a higher value.
          </p>
        ))}
      {view === 'difference' &&
        (difference && first && second ? (
          <>
            <PlotPanel
              sources={differenceSources}
              {...plotProps}
              exportName="xrd-difference"
              showOverlayOptions={false}
              lowerAxis={{ y: 'Difference', description: 'Difference of the two patterns' }}
              residual={{
                id: 'difference',
                name: 'Difference',
                x: difference.x,
                y: difference.difference,
                unit: first.unit,
                colorIndex: 7,
              }}
            />
            <p class="field-hint">
              The lower panel is {first.name} minus {second.name}
              {fitScale ? ` × ${difference.scale.toPrecision(4)} (least squares)` : ''}. The sum of
              the absolute differences is {(100 * difference.relative).toFixed(1)} % of {first.name}
              . A pair of up and down lobes at a peak is a shift, not a change of intensity.
            </p>
            <div class="export-actions">
              <button
                type="button"
                class="btn"
                onClick={() =>
                  downloadCsv(
                    `${first.name}-minus-${second.name}`,
                    `${first.name} minus ${difference.scale} × ${second.name}, cleaned patterns, the second interpolated on the points of the first.`,
                    Array.from(difference.x, (v, i) => ({ v, i })),
                    [
                      { header: x.label, value: (r) => r.v },
                      { header: first.name, value: (r) => difference.a[r.i] ?? '' },
                      {
                        header: `${second.name}, scaled`,
                        value: (r) => difference.b[r.i] ?? '',
                      },
                      { header: 'Difference', value: (r) => difference.difference[r.i] ?? '' },
                    ],
                  )
                }
              >
                Download the difference as CSV
              </button>
            </div>
          </>
        ) : (
          <p class="message is-info">
            <strong>Note:</strong> choose two different patterns that overlap.
          </p>
        ))}
      <ExpansionBlock data={data} update={update} phases={phases} />
    </>
  );
}
