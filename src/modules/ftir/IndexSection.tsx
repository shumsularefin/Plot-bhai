import { useMemo } from 'preact/hooks';
import { INDEX_PRESETS } from '../../core/ftir/bandIndex';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import { NO_VARIABLE, SampleTrend, type SampleQuantity } from '../shared/SampleTrend';
import { NumberInput } from '../xrd/NumberInput';
import { bandIndexResult, indexSettings, indexText, presetOf } from './bandIndex';
import type { BandIndexSettings, FtirData } from './data';
import { GoTo } from './GoTo';

/** The uncertainty, or 0 (none shown) when it is so small that only rounding is left. */
const seen = (value: number, sigma: number) => (sigma >= 1e-4 * Math.abs(value) ? sigma : 0);

/** Results: the ratio of two bands across the samples, against time, temperature or composition. */
export function IndexSection({ data, update }: Pick<StepContext<FtirData>, 'data' | 'update'>) {
  const { spectra, processing, index } = data;
  const result = useMemo(
    () => bandIndexResult({ spectra, processing, ...(index && { index }) }),
    [spectra, processing, index],
  );
  const set = (patch: Partial<BandIndexSettings>) =>
    index && update({ index: { ...index, ...patch } });
  const preset = index ? presetOf(index) : null;
  const quantities = useMemo((): SampleQuantity[] => {
    if (!result) return [];
    const ratio: SampleQuantity = {
      id: 'ratio',
      name: 'Band ratio',
      csvName: 'Band ratio',
      values: result.rows.map((r) =>
        r.ratio
          ? { value: r.ratio.value, sigma: seen(r.ratio.value, r.ratio.sigma) }
          : (r.problem ?? '–'),
      ),
    };
    if (!result.settings.conversion) return [ratio];
    return [
      {
        id: 'conversion',
        name: 'Degree of conversion (%)',
        csvName: 'Degree of conversion (%)',
        values: result.rows.map((r) =>
          r.conversion
            ? {
                value: r.conversion.percent,
                sigma: seen(r.conversion.percent, r.conversion.sigma),
              }
            : r.id === result.settings.unreactedId
              ? 'unreacted'
              : '–',
        ),
      },
      ratio,
    ];
  }, [result]);
  const weak = result?.rows.filter((r) => r.ratio && !r.ratio.detected).map((r) => r.name) ?? [];
  const pair = (key: 'band' | 'reference', name: string) =>
    index && (
      <div class="radiation-fields">
        {([0, 1] as const).map((k) => (
          <NumberInput
            key={k}
            label={k === 0 ? `${name} from (cm⁻¹)` : 'to (cm⁻¹)'}
            value={index[key][k]}
            min={0}
            onChange={(v) => {
              const next: [number | null, number | null] = [...index[key]];
              next[k] = v;
              set({ [key]: next });
            }}
          />
        ))}
      </div>
    );

  return (
    <section aria-labelledby="index-title">
      <h3 id="index-title" class="export-title">
        Compare a band ratio{' '}
        <HelpTip term="band ratio">
          <p>
            The size of one band divided by that of a band that does not change. The division
            removes the effect of the amount of sample, so the ratio can be followed against time,
            temperature or composition.
          </p>
          <p>
            The ± comes from the noise of the spectrum only. Repeat measurements usually differ by
            more, because of the baseline and the sample itself.
          </p>
        </HelpTip>
      </h3>
      <label class="inline-field">
        Ratio
        <select
          value={index?.preset ?? ''}
          onChange={(e) => update({ index: indexSettings(e.currentTarget.value) })}
        >
          <option value="">none</option>
          {INDEX_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          <option value="own">My own two bands</option>
        </select>
      </label>
      {index && (
        <>
          {preset && (
            <p class="field-hint">
              {preset.note} Source: {preset.source}.
            </p>
          )}
          {pair('band', 'Band')}
          {pair('reference', 'Reference band')}
          <div class="radiation-fields">
            <label class="inline-field">
              Measure
              <select
                value={index.measure}
                onChange={(e) =>
                  set({ measure: e.currentTarget.value as BandIndexSettings['measure'] })
                }
              >
                <option value="area">area</option>
                <option value="height">height of the maximum</option>
              </select>
            </label>
            <label class="inline-field">
              Above
              <select
                value={index.baseline}
                onChange={(e) =>
                  set({ baseline: e.currentTarget.value as BandIndexSettings['baseline'] })
                }
              >
                <option value="ends">the line between the range ends</option>
                <option value="zero">zero of the processed spectrum</option>
              </select>
            </label>
          </div>
          <label class="check">
            <input
              type="checkbox"
              checked={index.conversion}
              onChange={(e) => set({ conversion: e.currentTarget.checked })}
            />
            Give the degree of conversion against an unreacted sample
          </label>
          {index.conversion && (
            <label class="inline-field">
              Unreacted sample
              <select
                value={index.unreactedId ?? ''}
                onChange={(e) => set({ unreactedId: e.currentTarget.value || null })}
              >
                <option value="">choose a spectrum</option>
                {spectra.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!result && <p class="field-hint">Give both ranges to calculate the ratio.</p>}
        </>
      )}
      {result && (
        <SampleTrend
          samples={spectra}
          variable={data.variable ?? NO_VARIABLE}
          onVariable={(variable) => update({ variable })}
          quantities={quantities}
          settings={data.plot}
          onSettingsChange={(plot) => update({ plot: { ...data.plot, ...plot } })}
          exportName="ftir-band-ratio"
          csvNote={`Ratio of two bands: ${indexText(result.settings)}.${preset ? ` ${preset.name}: ${preset.source}.` : ''} Uncertainties come from the spectral noise only.`}
          placeholder="for example Exposure time (h)"
        >
          {result.noBaseline.length > 0 && (
            <div class="message is-warning">
              <p>
                <strong>Check:</strong> this ratio is measured from zero, but no baseline correction
                is on for {result.noBaseline.join(', ')}. A raised or sloping background goes
                straight into the result.
              </p>
              <GoTo to="clean" />
            </div>
          )}
          {weak.length > 0 && (
            <p class="message is-info">
              <strong>Note:</strong> the band does not stand above 3 times the noise in{' '}
              {weak.join(', ')}, so the ratio there is only an upper limit.
            </p>
          )}
        </SampleTrend>
      )}
    </section>
  );
}
