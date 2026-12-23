import { useMemo, useState } from 'preact/hooks';
import {
  BIN_METHOD_NAMES,
  countWarning,
  cumulative,
  lognormalPdf,
  normalPdf,
  type BinMethod,
} from '../../core/particles/distribution';
import type { AndersonDarling } from '../../core/particles/statistics';
import { UNIT_LABELS, type LengthUnit } from '../../core/particles/geometry';
import { HelpTip } from '../../ui/HelpTip';
import { SessionSection } from '../../ui/SessionSection';
import { DEFAULT_EXPORT_SETTINGS, downloadBlob, fileStem } from '../../ui/plot/export';
import type { ExportSettings } from '../../ui/plot/export';
import { stepIndex } from '../../ui/wizard/StepButton';
import type { StepContext } from '../../ui/wizard/types';
import { downloadCsv } from '../xrd/csv';
import { annotatedImage } from './annotate';
import {
  newId,
  SIZE_MEASURE_NAMES,
  type DistributionSettings,
  type ParticleData,
  type SizeMeasure,
} from './data';
import { DetectPrompt } from './DetectPrompt';
import { downloadParticles } from './DetectStep';
import { grayOf } from './grayImage';
import { HistogramChart } from './HistogramChart';
import { ShapeSection } from './ShapeSection';
import { GREY_GROUPS, measureColumns } from './measureColumns';
import { particleSteps } from './steps';
import { useImage } from './useImage';
import { keptParticles, poolEntryOf } from './sizes';
import { PARTICLE_SESSION_HINT, particleSession } from './session';
import { StereologySection } from './StereologySection';
import { distributionResults, MEASURE_WORDS } from './results';
import { GoTo } from './GoTo';

const fmt = (value: number, digits = 4) =>
  Number.isFinite(value) ? String(Number(value.toPrecision(digits))) : '–';

/** Anderson–Darling result in words: a guide, never proof that a fit is right. */
const adText = (a: AndersonDarling | null) =>
  a
    ? `A² ${fmt(a.a2, 3)} ${a.rejected ? '>' : '≤'} ${fmt(a.critical5, 3)}: ${a.rejected ? 'not consistent' : 'consistent'}`
    : '–';

/** Wizard step 5: size distribution, fits, pooling of images, and export of figure, tables and text. */
export function DistributionStep({ data, update }: StepContext<ParticleData>) {
  const s = data.distribution;
  const set = (patch: Partial<DistributionSettings>) =>
    update({ distribution: { ...s, ...patch } });
  const [exportSettings, setExportSettings] = useState<ExportSettings>({
    ...DEFAULT_EXPORT_SETTINGS,
    heightMm: 65,
  });
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const imageState = useImage(data.image);

  const {
    collected,
    current,
    scaled,
    unitLabel,
    factor,
    sorted,
    summary,
    hist,
    normal,
    lognormal,
    better,
    stats,
    methods,
  } = useMemo(() => distributionResults(data), [data]);
  const warning = countWarning(sorted.length);

  const measureName = SIZE_MEASURE_NAMES[s.measure];
  const xLabel = `${measureName} (${unitLabel})`;
  const figure = useMemo(() => {
    const lo = hist.edges[0] as number;
    const hi = hist.edges[hist.edges.length - 1] as number;
    const points = Array.from({ length: 121 }, (_, i) => lo + ((hi - lo) * i) / 120);
    const fit =
      s.showFit === 'lognormal' && lognormal
        ? {
            name: 'Lognormal fit',
            x: points,
            y: points.map((x) => sorted.length * hist.binWidth * lognormalPdf(x, lognormal)),
          }
        : s.showFit === 'normal' && normal
          ? {
              name: 'Normal fit',
              x: points,
              y: points.map(
                (x) =>
                  sorted.length *
                  hist.binWidth *
                  normalPdf(x, { mean: normal.mean, sigma: normal.sigma }),
              ),
            }
          : null;
    return {
      histogram: hist,
      fit,
      cumulative: s.showCumulative ? cumulative(sorted) : null,
      xLabel,
    };
  }, [hist, s.showFit, s.showCumulative, lognormal, normal, sorted, xLabel]);

  const hasImage = data.image !== null;

  const stem = fileStem(data.image?.name.replace(/\.[^.]+$/, '') ?? 'particles');

  const addToPool = () => {
    if (!data.image || current.equalArea.length === 0) return;
    const name = data.image.name;
    const replaced = data.pool.some((p) => p.name === name);
    update({
      pool: [...data.pool.filter((p) => p.name !== name), poolEntryOf(newId(), name, current)],
    });
    setNote(
      replaced
        ? `Replaced the saved numbers of ${name}.`
        : `Saved ${current.equalArea.length} particles of ${name}. You can load the next image in the Upload step; the pool is kept.`,
    );
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(methods);
      setCopied('Copied.');
    } catch {
      setCopied('Copying is blocked in this browser. Select the text and copy it by hand.');
    }
  };

  const downloadAnnotated = async () => {
    if (imageState.status !== 'ready') return;
    try {
      const blob = await annotatedImage(imageState.image, keptParticles(data).kept, data.crop);
      downloadBlob(blob, `${stem}-annotated.png`);
      setNote(`Saved ${stem}-annotated.png.`);
    } catch {
      setNote('This browser could not create the annotated image.');
    }
  };

  const downloadSummary = () => {
    if (!summary) return;
    const N = 'number';
    const SPHERES = 'assumes spheres';
    const rows = [
      ['Number of particles', summary.count, '', N],
      ['Mean', summary.mean, unitLabel, N],
      ['Standard deviation (sample, n - 1)', summary.sd, unitLabel, N],
      ['Median', summary.median, unitLabel, N],
      ['Smallest', summary.min, unitLabel, N],
      ['Largest', summary.max, unitLabel, N],
      ['D10', summary.d10, unitLabel, N],
      ['D50', summary.d50, unitLabel, N],
      ['D90', summary.d90, unitLabel, N],
      ['Span (D90 - D10) / D50', summary.span, '', N],
      ...(stats?.interval
        ? [
            ['Standard error of the mean (SD / sqrt n)', stats.interval.sem, unitLabel, N],
            ['95 % confidence interval of the mean, lower', stats.interval.lower, unitLabel, N],
            ['95 % confidence interval of the mean, upper', stats.interval.upper, unitLabel, N],
            ['Student t used (0.975, n - 1)', stats.interval.t, '', ''],
          ]
        : []),
      ...(stats
        ? [
            ['Coefficient of variation (SD / mean)', stats.cv * 100, '%', N],
            ['D[1,0] (arithmetic mean)', stats.moments.d10, unitLabel, N],
            ['D[3,2] (Sauter mean)', stats.moments.d32, unitLabel, `surface, ${SPHERES}`],
            ['D[4,3] (De Brouckere mean)', stats.moments.d43, unitLabel, `volume, ${SPHERES}`],
            ['Dv10', stats.volume.dv10, unitLabel, `volume, ${SPHERES}`],
            ['Dv50', stats.volume.dv50, unitLabel, `volume, ${SPHERES}`],
            ['Dv90', stats.volume.dv90, unitLabel, `volume, ${SPHERES}`],
            ['Volume span (Dv90 - Dv10) / Dv50', stats.volume.span, '', `volume, ${SPHERES}`],
          ]
        : []),
      ...(lognormal
        ? [
            ['Lognormal median (exp mu)', lognormal.median, unitLabel, N],
            ['Lognormal mean', lognormal.mean, unitLabel, N],
            ['Lognormal geometric SD (exp sigma)', lognormal.geometricSd, '', N],
            ['Lognormal mu (of ln of the size in ' + unitLabel + ')', lognormal.mu, '', N],
            ['Lognormal sigma (of ln of the size)', lognormal.sigma, '', N],
          ]
        : []),
      ...(stats?.adLognormal
        ? [
            ['Lognormal fit: Anderson-Darling A2 (on ln size)', stats.adLognormal.a2, '', ''],
            ['Lognormal fit: A2 critical value, 5 %', stats.adLognormal.critical5, '', ''],
          ]
        : []),
      ...(normal
        ? [
            ['Normal mean', normal.mean, unitLabel, N],
            ['Normal sigma (maximum likelihood, n)', normal.sigma, unitLabel, N],
          ]
        : []),
      ...(stats?.adNormal
        ? [
            ['Normal fit: Anderson-Darling A2', stats.adNormal.a2, '', ''],
            ['Normal fit: A2 critical value, 5 %', stats.adNormal.critical5, '', ''],
          ]
        : []),
    ] as [string, number, string, string][];
    downloadCsv(
      `${stem}-distribution-summary`,
      `Size distribution of the ${MEASURE_WORDS[s.measure]} from ${collected.sources.length} image(s). D10, D50 and D90 are number-based percentiles (linear interpolation between sorted values). The Weighting column says what each number is weighted by; surface- and volume-weighted values treat every particle as a sphere of its measured diameter, and Dv values are the smallest measured size at which the cumulative volume share is reached (no interpolation). The 95 % interval uses Student t with n - 1 degrees of freedom. Anderson-Darling A2 above its 5 % critical value (Stephens 1974, mean and SD estimated) means the fit is unlikely; below it, the data are consistent with the fit but it is not proved.`,
      rows,
      [
        { header: 'Quantity', value: (r) => r[0] },
        { header: 'Value', value: (r) => r[1] },
        { header: 'Unit', value: (r) => r[2] },
        { header: 'Weighting', value: (r) => r[3] },
      ],
    );
  };

  const downloadSizes = () => {
    const rows: { source: string; n: number; value: number }[] = [];
    let at = 0;
    for (const source of collected.sources) {
      for (let i = 0; i < source.count; i++) {
        rows.push({
          source: source.name,
          n: i + 1,
          value: (collected.values[at++] as number) * factor,
        });
      }
    }
    downloadCsv(
      `${stem}-sizes`,
      `${measureName} of every particle used in the distribution, in ${unitLabel}.`,
      rows,
      [
        { header: 'Image', value: (r) => r.source },
        { header: 'Particle', value: (r) => r.n },
        { header: `${measureName} (${unitLabel})`, value: (r) => r.value },
      ],
    );
  };

  const downloadDetected = () => {
    const { kept, scale, perPixelNm, edgeArea } = keptParticles(data);
    downloadParticles(
      kept.slice().sort((a, b) => a.id - b.id),
      scale,
      perPixelNm,
      edgeArea,
      data.image?.name.replace(/\.[^.]+$/, '') ?? 'particles',
      measureColumns(
        // Grey values need the image; leave those columns out while it is not loaded.
        imageState.status === 'ready'
          ? data.detect.columns
          : data.detect.columns.filter((g) => !GREY_GROUPS.has(g)),
        {
          scale,
          gray: imageState.status === 'ready' ? grayOf(imageState.image) : null,
          nmPerPixel: perPixelNm,
        },
      ),
    );
  };

  const session = (
    <SessionSection
      codec={particleSession}
      data={data}
      update={update}
      step={stepIndex(particleSteps, 'results')}
      stem={stem}
      hint={PARTICLE_SESSION_HINT}
    />
  );

  if (!hasImage && data.pool.length === 0) {
    return (
      <>
        <p>No image is loaded.</p>
        <GoTo to="upload" />
        {session}
      </>
    );
  }

  return (
    <div class="export-step dist-step">
      <section aria-labelledby="dist-sources">
        <h3 id="dist-sources" class="export-title">
          What goes into the distribution
        </h3>
        <div class="export-grid">
          <label class="export-field">
            Size measure{' '}
            <select
              value={s.measure}
              onChange={(e) => set({ measure: e.currentTarget.value as SizeMeasure })}
            >
              {(Object.keys(SIZE_MEASURE_NAMES) as SizeMeasure[]).map((key) => (
                <option key={key} value={key}>
                  {SIZE_MEASURE_NAMES[key]}
                </option>
              ))}
            </select>
          </label>
          <HelpTip term="size measure">
            <p>
              The equal-area diameter is the diameter of the circle with the same area as the
              particle: the usual single number for a round-ish particle. The Feret (caliper)
              diameters are the longest and the shortest distance between two parallel lines that
              touch the particle; use the longest one for rods. Say which one you report.
            </p>
          </HelpTip>
          {scaled && (
            <label class="export-field">
              Unit{' '}
              <select
                value={s.unit}
                onChange={(e) => set({ unit: e.currentTarget.value as LengthUnit })}
              >
                {(Object.keys(UNIT_LABELS) as LengthUnit[]).map((key) => (
                  <option key={key} value={key}>
                    {UNIT_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {hasImage && (
          <>
            <label class="check">
              <input
                type="checkbox"
                checked={s.useCurrent}
                onChange={(e) => set({ useCurrent: e.currentTarget.checked })}
              />
              Use the particles of {data.image?.name} ({current.equalArea.length - current.hand}{' '}
              detected)
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={s.includeHand}
                onChange={(e) => set({ includeHand: e.currentTarget.checked })}
              />
              Also use the {data.measurements.length} hand measurement
              {data.measurements.length === 1 ? '' : 's'} from the Detect step
            </label>
            <div class="export-actions">
              <button
                type="button"
                class="btn"
                disabled={current.equalArea.length === 0}
                onClick={addToPool}
              >
                Save this image for pooling
              </button>
              <HelpTip term="pooling">
                <p>
                  One image rarely holds enough particles. Save the numbers of each image here, load
                  the next image in the Upload step, detect or measure it, and save it too. The
                  distribution below then combines all saved images. Images with a scale and images
                  without (pixels) cannot be combined.
                </p>
              </HelpTip>
            </div>
          </>
        )}
        {data.pool.length > 0 && (
          <ul class="pool-list">
            {data.pool.map((entry) => (
              <li key={entry.id}>
                {entry.name}: {entry.equalArea.length} particles ({entry.unit})
                {collected.skipped.includes(entry) && ' – not used, its unit differs from the rest'}
                {s.useCurrent &&
                  entry.name === data.image?.name &&
                  ' – counted once, from the image on screen'}{' '}
                <button
                  type="button"
                  class="btn"
                  aria-label={`Remove ${entry.name} from the pool`}
                  onClick={() => update({ pool: data.pool.filter((p) => p.id !== entry.id) })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {!scaled && sorted.length > 0 && (
          <p class="message is-warning">
            <strong>No scale:</strong> sizes are in pixels. Set the scale bar in the Scale step to
            get nm or µm.
          </p>
        )}
        {collected.values.length > sorted.length && (
          <p class="message is-warning">
            {collected.values.length - sorted.length} value(s) of zero or less were left out.
          </p>
        )}
        {note && (
          <p class="export-status" role="status">
            {note}
          </p>
        )}
      </section>

      {!summary ? (
        <section aria-label="No distribution yet">
          <DetectPrompt
            data={data}
            update={update}
            image={imageState.status === 'ready' ? imageState.image : null}
          />
        </section>
      ) : (
        <>
          {warning && (
            <p class="message is-warning" role="alert">
              <strong>Check:</strong> {warning}
            </p>
          )}
          <section aria-labelledby="dist-figure">
            <h3 id="dist-figure" class="export-title">
              Histogram
            </h3>
            <div class="export-grid">
              <label class="export-field">
                Bins{' '}
                <select
                  value={s.binMethod}
                  onChange={(e) => set({ binMethod: e.currentTarget.value as BinMethod })}
                >
                  {(Object.keys(BIN_METHOD_NAMES) as BinMethod[]).map((key) => (
                    <option key={key} value={key}>
                      {BIN_METHOD_NAMES[key]}
                    </option>
                  ))}
                </select>
              </label>
              {s.binMethod === 'manual' && (
                <label class="export-field">
                  Number of bins
                  <input
                    type="number"
                    min={1}
                    max={200}
                    step={1}
                    value={s.manualBins}
                    onChange={(e) => {
                      const value = Number(e.currentTarget.value);
                      if (Number.isFinite(value))
                        set({ manualBins: Math.min(200, Math.max(1, value)) });
                    }}
                  />
                </label>
              )}
              <HelpTip term="number of bins">
                <p>
                  Freedman–Diaconis sets the bin width from the spread of the middle half of the
                  data (2 × IQR / n<sup>1/3</sup>) and copes well with outliers. Sturges uses ⌈log
                  <sub>2</sub> n⌉ + 1 bins and suits roughly bell-shaped data. Either is a starting
                  point; the histogram of a few particles changes a lot with the bins.
                </p>
              </HelpTip>
              <label class="export-field">
                Curve{' '}
                <select
                  value={s.showFit}
                  onChange={(e) =>
                    set({ showFit: e.currentTarget.value as DistributionSettings['showFit'] })
                  }
                >
                  <option value="lognormal">Lognormal fit</option>
                  <option value="normal">Normal fit</option>
                  <option value="none">None</option>
                </select>
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  checked={s.showCumulative}
                  onChange={(e) => set({ showCumulative: e.currentTarget.checked })}
                />
                Cumulative curve
              </label>
            </div>
            <HistogramChart
              figure={figure}
              description={`Histogram of the ${MEASURE_WORDS[s.measure]} of ${summary.count} particles in ${unitLabel}`}
              exportName={`${stem}-histogram`}
              settings={exportSettings}
              onSettings={(patch) => setExportSettings({ ...exportSettings, ...patch })}
            />
          </section>

          <section aria-labelledby="dist-numbers">
            <h3 id="dist-numbers" class="export-title">
              Numbers{' '}
              <HelpTip term="D10, D50, D90">
                <p>
                  D10, D50 and D90 are the sizes below which 10 %, 50 % and 90 % of the particles
                  lie, counted by number (not by volume), using linear interpolation between the
                  sorted values. D50 is the median. The span (D90 − D10) / D50 tells how wide the
                  distribution is compared with its middle.
                </p>
              </HelpTip>
            </h3>
            <div
              class="table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Distribution numbers, scrolls sideways"
            >
              <table class="peak-table">
                <thead>
                  <tr>
                    <th scope="col">Count</th>
                    <th scope="col">Mean ({unitLabel})</th>
                    <th scope="col">SD ({unitLabel})</th>
                    <th scope="col">Median ({unitLabel})</th>
                    <th scope="col">D10 ({unitLabel})</th>
                    <th scope="col">D50 ({unitLabel})</th>
                    <th scope="col">D90 ({unitLabel})</th>
                    <th scope="col">Span</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{summary.count}</td>
                    <td>{fmt(summary.mean)}</td>
                    <td>{fmt(summary.sd)}</td>
                    <td>{fmt(summary.median)}</td>
                    <td>{fmt(summary.d10)}</td>
                    <td>{fmt(summary.d50)}</td>
                    <td>{fmt(summary.d90)}</td>
                    <td>{fmt(summary.span, 3)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p class="field-hint">
              Counted by number. SD is the sample standard deviation (divisor n − 1).
            </p>
            {stats && (
              <>
                <h4 class="export-title">
                  Further statistics{' '}
                  <HelpTip term="weighting">
                    <p>
                      Number-based values count every particle once. Surface- and volume-weighted
                      values give large particles more weight: each particle counts with d² or d³,
                      as if it were a sphere of its measured diameter, which an image cannot check.
                      D[3,2] = Σd³/Σd² (Sauter) and D[4,3] = Σd⁴/Σd³ (De Brouckere) are the means
                      that laser diffraction reports; Dv10, Dv50 and Dv90 are the sizes below which
                      10 %, 50 % and 90 % of the particle volume lies, read at a measured size (no
                      interpolation). A few large particles hold much of the volume, so the volume
                      values change most when more particles are measured.
                    </p>
                    <p>
                      The confidence interval of the mean is mean ± t·SD/√n with Student t at n − 1
                      degrees of freedom (NIST/SEMATECH e-Handbook of Statistical Methods,
                      §1.3.5.2). It says how well the mean is known if the particles are a random
                      sample, not how wide the distribution is; the SD and the CV say that.
                    </p>
                    <p>
                      The polydispersity index (PDI) of dynamic light scattering is a different
                      quantity, so it is not reported for sizes measured on images; the CV (SD/mean)
                      and the span describe the width of this distribution.
                    </p>
                  </HelpTip>
                </h4>
                <div
                  class="table-scroll"
                  tabIndex={0}
                  role="region"
                  aria-label="Further statistics, scrolls sideways"
                >
                  <table class="peak-table">
                    <thead>
                      <tr>
                        <th scope="col">Quantity</th>
                        <th scope="col">Value</th>
                        <th scope="col">Weighting</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.interval && (
                        <>
                          <tr>
                            <th scope="row">Standard error of the mean</th>
                            <td>
                              {fmt(stats.interval.sem)} {unitLabel}
                            </td>
                            <td>number</td>
                          </tr>
                          <tr>
                            <th scope="row">95 % confidence interval of the mean</th>
                            <td>
                              {fmt(stats.interval.lower)} – {fmt(stats.interval.upper)} {unitLabel}
                            </td>
                            <td>number (Student t = {fmt(stats.interval.t)})</td>
                          </tr>
                        </>
                      )}
                      <tr>
                        <th scope="row">Coefficient of variation (SD/mean)</th>
                        <td>{fmt(stats.cv * 100, 3)} %</td>
                        <td>number</td>
                      </tr>
                      <tr>
                        <th scope="row">D[1,0], arithmetic mean</th>
                        <td>
                          {fmt(stats.moments.d10)} {unitLabel}
                        </td>
                        <td>number</td>
                      </tr>
                      <tr>
                        <th scope="row">D[3,2], Sauter mean</th>
                        <td>
                          {fmt(stats.moments.d32)} {unitLabel}
                        </td>
                        <td>surface (assumes spheres)</td>
                      </tr>
                      <tr>
                        <th scope="row">D[4,3], De Brouckere mean</th>
                        <td>
                          {fmt(stats.moments.d43)} {unitLabel}
                        </td>
                        <td>volume (assumes spheres)</td>
                      </tr>
                      <tr>
                        <th scope="row">Dv10 / Dv50 / Dv90</th>
                        <td>
                          {fmt(stats.volume.dv10)} / {fmt(stats.volume.dv50)} /{' '}
                          {fmt(stats.volume.dv90)} {unitLabel}
                        </td>
                        <td>volume (assumes spheres)</td>
                      </tr>
                      <tr>
                        <th scope="row">Volume span (Dv90 − Dv10)/Dv50</th>
                        <td>{fmt(stats.volume.span, 3)}</td>
                        <td>volume (assumes spheres)</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <h4 class="export-title">
              Fits by maximum likelihood{' '}
              <HelpTip term="maximum likelihood fit">
                <p>
                  The normal fit uses the mean and the spread of the sizes. The lognormal fit does
                  the same for ln(size); size distributions of nanoparticles are often skewed to the
                  right, which a lognormal follows. The higher log-likelihood describes the data
                  better, but neither fit is proved right by it: look at the curve on the histogram.
                  The fits are estimates and depend on the particles chosen.
                </p>
              </HelpTip>
            </h4>
            <div
              class="table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Fit results, scrolls sideways"
            >
              <table class="peak-table">
                <thead>
                  <tr>
                    <th scope="col">Fit</th>
                    <th scope="col">Centre ({unitLabel})</th>
                    <th scope="col">Spread</th>
                    <th scope="col">Log-likelihood</th>
                    <th scope="col">Anderson–Darling (5 %)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Lognormal</th>
                    <td>{lognormal ? `median ${fmt(lognormal.median)}` : '–'}</td>
                    <td>{lognormal ? `geometric SD ${fmt(lognormal.geometricSd, 3)}` : '–'}</td>
                    <td>{lognormal ? fmt(lognormal.logLikelihood, 6) : '–'}</td>
                    <td>{adText(stats?.adLognormal ?? null)}</td>
                  </tr>
                  <tr>
                    <th scope="row">Normal</th>
                    <td>{normal ? `mean ${fmt(normal.mean)}` : '–'}</td>
                    <td>{normal ? `σ ${fmt(normal.sigma)} ${unitLabel}` : '–'}</td>
                    <td>{normal ? fmt(normal.logLikelihood, 6) : '–'}</td>
                    <td>{adText(stats?.adNormal ?? null)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {better && (
              <p class="field-hint">
                The {better} fit has the higher log-likelihood for these sizes.
              </p>
            )}
            <p class="field-hint">
              Anderson–Darling is a guide: A² above the 5 % critical value (adjusted for the number
              of particles, Stephens 1974) means the sizes are unlikely to follow that fit; below
              it, they are consistent with it, which does not prove it. With few particles almost
              any fit passes, with many almost none.{' '}
              <HelpTip term="Anderson–Darling">
                <p>
                  A² = −n − Σ (2i − 1)/n · [ln F(Y<sub>i</sub>) + ln(1 − F(Y<sub>n+1−i</sub>))] for
                  the sorted sizes Y (NIST/SEMATECH e-Handbook, §1.3.5.14), with the normal F of the
                  sample mean and SD; for the lognormal fit it is taken on ln(size). The mean and SD
                  come from the same data, which is why the critical value 0.752 is smaller than for
                  a fully specified distribution. It is used here instead of the Kolmogorov–Smirnov
                  test, whose usual critical values are not valid when the parameters are estimated
                  from the data.
                </p>
              </HelpTip>
            </p>
          </section>

          <ShapeSection data={data} update={update} stem={stem} />

          <StereologySection
            data={data}
            update={update}
            stem={stem}
            particleNm={
              scaled
                ? {
                    mean: summary.mean / factor,
                    median: summary.median / factor,
                    measure: MEASURE_WORDS[s.measure],
                  }
                : null
            }
          />

          <section aria-labelledby="dist-export">
            <h3 id="dist-export" class="export-title">
              Export
            </h3>
            <div class="export-actions">
              <button type="button" class="btn btn-primary" onClick={downloadSummary}>
                Summary (CSV)
              </button>
              <button type="button" class="btn" onClick={downloadSizes}>
                All sizes (CSV)
              </button>
              <button
                type="button"
                class="btn"
                disabled={data.detect.particles.length === 0}
                onClick={downloadDetected}
              >
                Detected particles (CSV)
              </button>
              <button
                type="button"
                class="btn"
                disabled={imageState.status !== 'ready' || data.detect.particles.length === 0}
                onClick={() => void downloadAnnotated()}
              >
                Annotated image (PNG)
              </button>
            </div>
            <p class="field-hint">
              The histogram has its own SVG and PNG buttons above. The annotated image shows the
              outline and number of every detected particle that passed the filters.
            </p>
          </section>

          <section aria-labelledby="dist-methods">
            <h3 id="dist-methods" class="export-title">
              Methods text
            </h3>
            <p class="field-hint">
              Written only from the settings you used. Add the microscope, the sample preparation
              and the voltage yourself; the image file does not say them reliably.
            </p>
            <textarea
              class="methods-text"
              readOnly
              rows={10}
              value={methods}
              aria-label="Methods paragraph"
            />
            <div class="export-actions">
              <button type="button" class="btn" onClick={() => void copy()}>
                Copy text
              </button>
            </div>
            <p class="export-status" role="status">
              {copied}
            </p>
          </section>
        </>
      )}
      {session}
    </div>
  );
}
