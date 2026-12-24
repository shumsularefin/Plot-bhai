import { useMemo, useState } from 'preact/hooks';
import { GAP_READING_NAMES } from '../../core/uvvis/gapMethods';
import { TRANSITIONS } from '../../core/uvvis/tauc';
import { formatWithSigma } from '../../ui/format';
import { HelpTip } from '../../ui/HelpTip';
import { NO_VARIABLE, SampleTrend, type SampleQuantity } from '../shared/SampleTrend';
import type { StepContext } from '../../ui/wizard/types';
import { downloadCsv } from '../xrd/csv';
import { BandEdgeSection } from './BandEdgeSection';
import { useBandGaps } from './bandGapClient';
import type { UvvisData } from './data';
import {
  gapComparisons,
  gapMethodJobs,
  gapMethodRows,
  recommendedText,
  type GapComparison,
} from './gapMethods';

export interface ComparisonState {
  /** Spectra with a band gap, or null while the analyses run. */
  comparisons: GapComparison[] | null;
  error: string | null;
}

/** Reads the gap of every spectrum with every method, in the band gap worker. */
export function useGapComparisons(data: UvvisData): ComparisonState {
  // Only these decide the gaps, so typing the variable does not analyse anything again.
  const { spectra: loaded, cleaning, bandGap } = data;
  const { spectra, jobs } = useMemo(
    () => gapMethodJobs({ spectra: loaded, cleaning, bandGap }),
    [loaded, cleaning, bandGap],
  );
  const gaps = useBandGaps(jobs);
  const comparisons = useMemo(
    () =>
      gaps.analyses && gaps.analyses.length === jobs.length
        ? gapComparisons({ bandGap }, spectra, gaps.analyses).filter((c) => c.used.fit)
        : null,
    [bandGap, spectra, jobs, gaps.analyses],
  );
  return { comparisons, error: gaps.error };
}

/** Results: every band gap method side by side, the samples compared, and rough band edges. */
export function CompareSection({
  state,
  data,
  update,
}: { state: ComparisonState } & Pick<StepContext<UvvisData>, 'data' | 'update'>) {
  const { comparisons, error } = state;
  if (error)
    return (
      <p class="message is-warning" role="alert">
        The methods could not be compared: {error}
      </p>
    );
  if (!comparisons) return <p role="status">Comparing the band gap methods…</p>;
  if (comparisons.length === 0) return null;
  return (
    <>
      <MethodsTable comparisons={comparisons} />
      {comparisons.length > 1 && (
        <SamplesTable comparisons={comparisons} data={data} update={update} />
      )}
      <BandEdgeSection comparisons={comparisons} data={data} update={update} />
    </>
  );
}

function MethodsTable({ comparisons }: { comparisons: GapComparison[] }) {
  const [id, setId] = useState(comparisons[0]?.spectrum.id);
  const shown = comparisons.find((c) => c.spectrum.id === id) ?? comparisons[0];
  if (!shown) return null;
  return (
    <section aria-labelledby="gap-methods-title">
      <h3 id="gap-methods-title" class="export-title">
        Band gap methods side by side{' '}
        <HelpTip term="comparing band gap methods">
          <p>
            Every method reads the gap from the same spectrum in its own way. The recommended value
            is the Tauc gap you use in the table above. Its ± here is the larger of the fit
            uncertainty and half the distance between the lowest and the highest method that counts,
            so it shows how much the answer depends on the method.
          </p>
          <p>
            It does not include a wrong transition type: a direct and an indirect gap of the same
            spectrum often differ by some tenths of an eV.
          </p>
        </HelpTip>
      </h3>
      {comparisons.length > 1 && (
        <label class="inline-field">
          Spectrum
          <select value={shown.spectrum.id} onChange={(e) => setId(e.currentTarget.value)}>
            {comparisons.map((c) => (
              <option key={c.spectrum.id} value={c.spectrum.id}>
                {c.spectrum.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p class="message is-info">{recommendedText(shown)}</p>
      <div
        class="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Band gap methods, scrolls sideways"
      >
        <table class="peak-table">
          <thead>
            <tr>
              <th scope="col">Method</th>
              <th scope="col">
                E<sub>g</sub> (eV)
              </th>
              <th scope="col">Counts</th>
              <th scope="col">Note</th>
            </tr>
          </thead>
          <tbody>
            {shown.estimates.map((e) => (
              <tr key={e.reading}>
                <th scope="row">{GAP_READING_NAMES[e.reading]}</th>
                <td>
                  {e.egEv === null
                    ? '–'
                    : e.sigma === null
                      ? e.egEv.toFixed(2)
                      : formatWithSigma(e.egEv, Math.max(e.sigma, 0.0005))}
                </td>
                <td>{e.egEv === null ? '–' : e.counted ? 'yes' : 'no'}</td>
                <td>{e.why || '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class="export-actions">
        <button
          type="button"
          class="btn"
          onClick={() =>
            downloadCsv(
              'uvvis-gap-methods',
              'Band gap of each spectrum read with every method, for the transition type in use. Uncertainties are those of the fits. Methods marked "no" are listed for comparison and left out of the spread, for the reason given.',
              gapMethodRows(comparisons),
              [
                { header: 'Sample', value: (r) => r.sample },
                { header: 'Method', value: (r) => r.method },
                { header: 'Eg (eV)', value: (r) => r.egEv ?? '' },
                { header: 'Eg uncertainty (eV)', value: (r) => r.sigma ?? '' },
                {
                  header: 'Counts towards the spread',
                  value: (r) => (r.egEv === null ? '' : r.counted ? 'yes' : 'no'),
                },
                { header: 'Note', value: (r) => r.why },
              ],
            )
          }
        >
          Download method comparison (CSV)
        </button>
      </div>
    </section>
  );
}

function SamplesTable({
  comparisons,
  data,
  update,
}: { comparisons: GapComparison[] } & Pick<StepContext<UvvisData>, 'data' | 'update'>) {
  const samples = useMemo(() => comparisons.map((c) => c.spectrum), [comparisons]);
  const quantities = useMemo(
    (): SampleQuantity[] => [
      {
        id: 'eg',
        name: 'Band gap (eV)',
        csvName: 'Eg (eV)',
        values: comparisons.map((c) =>
          c.used.fit ? { value: c.used.fit.egEv, sigma: c.used.fit.egSigma } : 'no gap',
        ),
      },
      {
        id: 'eu',
        name: 'Urbach energy (meV)',
        csvName: 'Urbach energy (meV)',
        values: comparisons.map((c) =>
          c.urbach
            ? { value: c.urbach.euEv * 1000, sigma: c.urbach.euSigma * 1000 }
            : 'no clear tail',
        ),
      },
    ],
    [comparisons],
  );
  const transitions = new Set(comparisons.map((c) => c.choice.transition));
  const readings = new Set(comparisons.map((c) => c.used.method));
  return (
    <section aria-labelledby="samples-title">
      <h3 id="samples-title" class="export-title">
        Compare the samples{' '}
        <HelpTip term="comparing samples">
          <p>
            Type the dopant content, temperature or time of each sample to plot the band gap or the
            Urbach energy against it. The Urbach energy is the slope of the exponential tail below
            the edge and grows with disorder. It is given only where ln of the absorption is a
            straight line (R² of at least 0.95) over a rise of at least a factor e; without such a
            tail the number would describe the background.
          </p>
        </HelpTip>
      </h3>
      <SampleTrend
        samples={samples}
        variable={data.variable ?? NO_VARIABLE}
        onVariable={(variable) => update({ variable })}
        quantities={quantities}
        settings={data.taucPlot}
        onSettingsChange={(p) => update({ taucPlot: { ...data.taucPlot, ...p } })}
        exportName="uvvis-samples"
        csvNote="Band gap (Tauc, with the settings of each spectrum) and Urbach energy per sample. Uncertainties are those of the straight-line fits only."
        placeholder="for example Mn (at.%)"
      >
        {(transitions.size > 1 || readings.size > 1) && (
          <p class="message is-warning">
            <strong>Check:</strong> the samples do not all use the same{' '}
            {transitions.size > 1
              ? `transition type (${[...transitions].map((t) => TRANSITIONS[t].label.toLowerCase()).join(', ')})`
              : 'way of reading the gap'}
            , which can shift the band gap more than the samples differ. Set the same choice for all
            in the Band gap step.
          </p>
        )}
      </SampleTrend>
    </section>
  );
}
