import { useMemo } from 'preact/hooks';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import { labelUnit } from '../../core/xrd/rietveld/sequential';
import { formatWithSigma } from '../../ui/format';
import { HelpTip } from '../../ui/HelpTip';
import { PlotPanel } from '../../ui/plot/PlotPanel';
import type { StepContext } from '../../ui/wizard/types';
import { downloadTable } from './csv';
import type { PowderSettings, SeriesSettings, XrdData } from './data';
import { MethodSection, TableBox } from './MethodDetails';
import { NumberInput } from './NumberInput';
import { curveSource, ReportCheck, setPowder } from './PowderBlocks';
import { expansionSeries, expansionTable, perDegree, powderOf } from './powderResults';
import { DEFAULT_SERIES, seriesValue } from './seriesReport';

interface Props extends StepContext<XrdData> {
  phases: readonly ReferencePhase[] | null;
}

/** Cell of every pattern against its temperature, with the thermal expansion coefficients. */
export function ExpansionBlock({ data, update, phases }: Props) {
  const settings = powderOf(data).expansion ?? {};
  const set = (patch: Partial<NonNullable<PowderSettings['expansion']>>) =>
    setPowder({ data, update }, { expansion: { ...settings, ...patch } });
  const series = data.rietveld.series ?? DEFAULT_SERIES;
  const setSeries = (patch: Partial<SeriesSettings>) =>
    update({ rietveld: { ...data.rietveld, series: { ...series, ...patch } } });
  const result = useMemo(() => expansionSeries(data, phases ?? []), [data, phases]);
  const fit = result?.outcome.ok ? result.outcome.fit : null;
  const refined = series.result !== null;
  const unit = labelUnit(series.label);
  const volume = result?.parameter.key === 'volume';
  const sources = useMemo(
    () =>
      result && fit
        ? [curveSource('Weighted fit', fit.range[0], fit.range[1], (t) => fit.at(t))]
        : [],
    [result, fit],
  );
  return (
    <MethodSection
      id="powder-expansion"
      title="Thermal expansion"
      headline={
        fit
          ? `α(${result?.parameter.label}) = ${perDegree(fit.alpha)} per degree`
          : 'for a temperature series'
      }
    >
      <p class="field-hint">
        For patterns of one sample at several temperatures: the cell of each pattern against its
        temperature, and how fast it grows.{' '}
        <HelpTip term="the expansion coefficient">
          <p>
            α = (1/a) da/dT for an edge, and the same with the volume for the volume coefficient. A
            straight line gives one α for the whole range; a curve gives α at the reference
            temperature. The uncertainties of the cells are used as weights and scaled up when the
            points scatter more than they say.
          </p>
        </HelpTip>
      </p>
      <div class="radiation-fields">
        <label class="inline-field">
          Series value and unit
          <input
            value={series.label}
            onInput={(e) => setSeries({ label: e.currentTarget.value })}
          />
        </label>
        {refined && (
          <label class="inline-field">
            Cells from
            <select
              value={settings.source ?? 'peaks'}
              onChange={(e) =>
                set({ source: e.currentTarget.value as NonNullable<typeof settings.source> })
              }
            >
              <option value="peaks">Fitted peaks</option>
              <option value="rietveld">Sequential Rietveld refinement</option>
            </select>
          </label>
        )}
        {result && (
          <>
            <label class="inline-field">
              Parameter
              <select
                value={result.parameter.key}
                onChange={(e) => set({ parameter: e.currentTarget.value })}
              >
                {result.parameters.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label} ({p.unit})
                  </option>
                ))}
              </select>
            </label>
            <label class="inline-field">
              Fit
              <select
                value={result.order}
                onChange={(e) => set({ order: Number(e.currentTarget.value) as 1 | 2 | 3 })}
              >
                <option value={1}>Straight line</option>
                <option value={2}>Quadratic</option>
                <option value={3}>Cubic</option>
              </select>
            </label>
            <NumberInput
              label={`Reference${unit ? ` (${unit})` : ''}`}
              value={settings.reference ?? result.reference}
              onChange={(reference) => set({ reference })}
            />
          </>
        )}
      </div>
      {!result ? (
        <p class="message is-info">
          <strong>Not calculated:</strong> no cell parameters yet. Choose the phase and fit the
          peaks of every pattern, or refine the series in the Rietveld step.
        </p>
      ) : (
        <>
          <TableBox
            label="Cell against temperature"
            onExport={() => downloadTable(expansionTable(data, result))}
          >
            <thead>
              <tr>
                <th scope="col">Pattern</th>
                <th scope="col">{series.label || 'Value'}</th>
                <th scope="col">
                  {result.parameter.label} ({result.parameter.unit})
                </th>
                {fit && <th scope="col">Fitted</th>}
              </tr>
            </thead>
            <tbody>
              {result.points.map((p) => (
                <tr key={p.id}>
                  <th scope="row">{p.name}</th>
                  <td>
                    {settings.source === 'rietveld' ? (
                      p.t
                    ) : (
                      <input
                        class="table-input"
                        type="number"
                        inputMode="decimal"
                        step="any"
                        aria-label={`${series.label || 'Series value'} of ${p.name}`}
                        value={seriesValue(series, data, p.id) ?? ''}
                        onChange={(e) => {
                          const v = e.currentTarget.value.trim();
                          if (v !== '' && Number.isFinite(Number(v)))
                            setSeries({ values: { ...series.values, [p.id]: Number(v) } });
                        }}
                      />
                    )}
                  </td>
                  <td>{formatWithSigma(p.value, p.sigma)}</td>
                  {fit && <td>{formatWithSigma(fit.at(p.t), 0, 6)}</td>}
                </tr>
              ))}
            </tbody>
          </TableBox>
          <p class="field-hint">
            The values start as the last number in each file name; check them. {result.phase}, cells
            from{' '}
            {settings.source === 'rietveld'
              ? 'the sequential Rietveld refinement.'
              : 'the fitted peaks with the correction chosen under Precise lattice parameter.'}
          </p>
          {!result.outcome.ok && (
            <p class="message is-info">
              <strong>Not calculated:</strong> {result.outcome.reason}
            </p>
          )}
        </>
      )}
      {result && fit && (
        <>
          <dl class="fit-values">
            <div>
              <dt>
                {volume ? 'Volume' : 'Linear'} coefficient at {fit.reference}
                {unit && ` ${unit}`}
              </dt>
              <dd>{perDegree(fit.alpha)} per degree</dd>
            </div>
            <div>
              <dt>
                Mean from {fit.range[0]} to {fit.range[1]}
                {unit && ` ${unit}`}
              </dt>
              <dd>{perDegree(fit.mean)} per degree</dd>
            </div>
            <div>
              <dt>
                χ²<sub>ν</sub> of the fit
              </dt>
              <dd>{Number.isFinite(fit.reducedChi2) ? fit.reducedChi2.toFixed(2) : '–'}</dd>
            </div>
          </dl>
          {result.curved && (
            <p class="message is-warning">
              <strong>Check:</strong> the points curve clearly. Choose the quadratic fit, or give α
              only as the mean over the range.
            </p>
          )}
          <PlotPanel
            sources={sources}
            settings={data.plot}
            onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
            dock="manual"
            labels={() => ({
              x: series.label || 'Series value',
              y: `${result.parameter.label} (${result.parameter.unit})`,
              yValues: true,
            })}
            xName="Series value"
            xUnit={unit}
            exportName="thermal-expansion"
            showOverlayOptions={false}
            points={result.points.map((p) => ({
              x: p.t,
              y: p.value,
              ...(p.sigma > 0 && { error: p.sigma }),
            }))}
          />
          <ReportCheck id="expansion" data={data} update={update} />
        </>
      )}
    </MethodSection>
  );
}
