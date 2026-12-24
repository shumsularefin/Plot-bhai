import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { linearFit, type LinearFit } from '../../core/math/linearFit';
import { downloadCsv } from '../xrd/csv';
import { NumberInput } from '../xrd/NumberInput';
import { formatWithSigma } from '../../ui/format';
import { PlotPanel, type PlotSettings } from '../../ui/plot/PlotPanel';
import './SampleTrend.css';

/** What was changed from sample to sample, saved with the analysis. */
export interface SampleVariable {
  /** Name and unit as the user writes them, for example "Mn (at.%)". */
  name: string;
  /** Its value per spectrum id; missing or null when not given. */
  values: Record<string, number | null>;
}

export const NO_VARIABLE: SampleVariable = { name: '', values: {} };

/** A measured number of a sample. */
export interface SampleValue {
  value: number;
  /** Standard uncertainty; NaN when unknown, 0 when it does not apply. */
  sigma: number;
}

/** One measured quantity over the samples. */
export interface SampleQuantity {
  id: string;
  /** Column heading and plot axis, with the unit. */
  name: string;
  /** Heading in the CSV file, plain ASCII. */
  csvName: string;
  /** The value per sample, in the order of `samples`; a string says why there is none. */
  values: readonly (SampleValue | string)[];
}

const usable = (v: SampleValue | string | undefined): v is SampleValue =>
  typeof v === 'object' && Number.isFinite(v.value);

/** Fewest samples with a value for a straight line. */
const FEWEST = 3;

/** Unweighted straight line of a quantity against the variable; null with fewer than 3 samples. */
export function sampleLine(
  variable: SampleVariable,
  samples: readonly { id: string }[],
  quantity: SampleQuantity,
): LinearFit | null {
  const points = samples.flatMap((s, i) => {
    const x = variable.values[s.id];
    const v = quantity.values[i];
    return typeof x === 'number' && usable(v) ? [[x, v.value] as const] : [];
  });
  if (points.length < FEWEST) return null;
  return linearFit(
    points.map((p) => p[0]),
    points.map((p) => p[1]),
  );
}

interface SampleTrendProps {
  samples: readonly { id: string; name: string }[];
  variable: SampleVariable;
  onVariable: (variable: SampleVariable) => void;
  quantities: readonly SampleQuantity[];
  settings: PlotSettings;
  onSettingsChange: (patch: Partial<PlotSettings>) => void;
  /** File name of the CSV file and the figure. */
  exportName: string;
  csvNote: string;
  /** Example of a variable, shown in the empty field. */
  placeholder: string;
  children?: ComponentChildren;
}

/**
 * Compares samples: a table of one or more quantities per sample with a field for what was changed
 * (dopant, time, temperature), and a plot of one quantity against it with a straight line.
 */
export function SampleTrend(props: SampleTrendProps) {
  const { samples, variable, onVariable, quantities, exportName } = props;
  const [chosen, setChosen] = useState(quantities[0]?.id);
  const quantity = quantities.find((q) => q.id === chosen) ?? quantities[0];
  const axis = variable.name.trim() || 'Your variable';
  const line = useMemo(
    () => (quantity ? sampleLine(variable, samples, quantity) : null),
    [variable, samples, quantity],
  );
  const points = useMemo(
    () =>
      samples.flatMap((s, i) => {
        const x = variable.values[s.id];
        const v = quantity?.values[i];
        if (typeof x !== 'number' || !usable(v)) return [];
        return [{ x, y: v.value, ...(v.sigma > 0 && { error: v.sigma }) }];
      }),
    [samples, variable, quantity],
  );
  const sources = useMemo(() => {
    if (points.length < 2) return [];
    const sorted = [...points].sort((a, b) => a.x - b.x);
    // Joined points when there are too few for a line, so the plot still has its axes.
    const x = Float64Array.from(sorted, (p) => p.x);
    const ends = Float64Array.of(x[0] as number, x[x.length - 1] as number);
    return ends[0] === ends[1]
      ? []
      : [
          line
            ? {
                id: 'line',
                name: 'Straight line',
                x: ends,
                y: ends.map((v) => line.intercept + line.slope * v),
                unit: '',
              }
            : {
                id: 'joined',
                name: 'Samples',
                x,
                y: Float64Array.from(sorted, (p) => p.y),
                unit: '',
                dashed: true,
              },
        ];
  }, [points, line]);
  const text = (v: SampleValue | string | undefined) =>
    typeof v === 'string' ? v : usable(v) ? formatWithSigma(v.value, v.sigma, 4) : '–';

  return (
    <>
      <label class="inline-field">
        What changes between the samples, with its unit
        <input
          type="text"
          value={variable.name}
          placeholder={props.placeholder}
          onInput={(e) => onVariable({ ...variable, name: e.currentTarget.value })}
        />
      </label>
      <div
        class="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Samples compared, scrolls sideways"
      >
        <table class="peak-table sample-table">
          <thead>
            <tr>
              <th scope="col">Sample</th>
              <th scope="col">{axis}</th>
              {quantities.map((q) => (
                <th key={q.id} scope="col">
                  {q.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {samples.map((s, i) => (
              <tr key={s.id}>
                <th scope="row">{s.name}</th>
                <td>
                  <NumberInput
                    label={`${axis} of ${s.name}`}
                    value={variable.values[s.id] ?? null}
                    onChange={(v) =>
                      onVariable({ ...variable, values: { ...variable.values, [s.id]: v } })
                    }
                  />
                </td>
                {quantities.map((q) => (
                  <td key={q.id}>{text(q.values[i])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.children}
      <div class="export-actions">
        {quantities.length > 1 && (
          <label class="inline-field">
            Plot
            <select value={quantity?.id} onChange={(e) => setChosen(e.currentTarget.value)}>
              {quantities.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          class="btn"
          onClick={() =>
            downloadCsv(
              exportName,
              props.csvNote,
              samples.map((s, i) => ({ s, i })),
              [
                { header: 'Sample', value: (r) => r.s.name },
                { header: axis, value: (r) => variable.values[r.s.id] ?? '' },
                ...quantities.flatMap((q) => [
                  {
                    header: q.csvName,
                    value: (r: { i: number }) => {
                      const v = q.values[r.i];
                      return usable(v) ? v.value : (v as string);
                    },
                  },
                  {
                    header: `${q.csvName} uncertainty`,
                    value: (r: { i: number }) => {
                      const v = q.values[r.i];
                      return usable(v) && Number.isFinite(v.sigma) ? v.sigma : '';
                    },
                  },
                ]),
              ],
            )
          }
        >
          Download comparison (CSV)
        </button>
      </div>
      {quantity && sources.length > 0 ? (
        <>
          {line ? (
            <p class="field-hint">
              Straight line: slope {formatWithSigma(line.slope, line.slopeSigma)} per unit of {axis}
              , R² = {line.rSquared.toFixed(3)} ({line.n} samples). It describes these points only
              and is no proof that the relation is linear.
            </p>
          ) : (
            <p class="field-hint">A straight line needs at least {FEWEST} samples with a value.</p>
          )}
          <PlotPanel
            sources={sources}
            points={points}
            settings={props.settings}
            onSettingsChange={props.onSettingsChange}
            showOverlayOptions={false}
            dock="manual"
            labels={() => ({ x: axis, y: quantity.name, yValues: true })}
            xName={axis}
            xUnit=""
            exportName={exportName}
          />
        </>
      ) : (
        <p class="field-hint">
          Type the value of each sample in the table to plot the results against it.
        </p>
      )}
    </>
  );
}
