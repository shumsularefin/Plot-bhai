import type { ComponentChildren } from 'preact';
import { DEFAULT_B } from '../../core/xrd/analysis/directComparison';
import { BRADLEY_JAY_FROM } from '../../core/xrd/reference/extrapolate';
import { formatHkl } from '../../core/xrd/reference/hkl';
import type { Estimate } from '../../core/xrd/size/methods';
import { sizeCoefficient } from '../../core/xrd/size/warrenAverbach';
import { formatWithSigma } from '../../ui/format';
import { HelpTip } from '../../ui/HelpTip';
import { PlotPanel } from '../../ui/plot/PlotPanel';
import type { SeriesSource } from '../../ui/plot/series';
import type { StepContext } from '../../ui/wizard/types';
import type { AssignmentResult, LatticeSummary, PhaseAssignment } from './assignment';
import { downloadCsv } from './csv';
import { DEFAULT_OPTICS, type PowderResult, type PowderSettings, type XrdData } from './data';
import { CheckLog, MethodSection, TableBox } from './MethodDetails';
import { NumberInput } from './NumberInput';
import {
  cellParameters,
  EXTRAPOLATION_KINDS,
  EXTRAPOLATION_NAMES,
  faultResults,
  fractionResult,
  isReported,
  latticeOf,
  powderOf,
  preciseLattice,
  vegardResult,
  warrenResults,
} from './powderResults';
import './powder.css';

export interface BlockProps extends StepContext<XrdData> {
  assignment: AssignmentResult;
  pattern: { id: string; name: string };
}

export const setPowder = (
  { data, update }: StepContext<XrdData>,
  patch: Partial<PowderSettings>,
): void => update({ powder: { ...powderOf(data), ...patch } });

const text = (e: Estimate, scale = 1) => formatWithSigma(e.value * scale, e.sigma * scale);

/** Puts one result into the exported tables and the methods text. */
export function ReportCheck({ id, ...context }: StepContext<XrdData> & { id: PowderResult }) {
  const report = powderOf(context.data).report ?? [];
  return (
    <label class="check">
      <input
        type="checkbox"
        checked={isReported(context.data, id)}
        onChange={(e) =>
          setPowder(context, {
            report: e.currentTarget.checked ? [...report, id] : report.filter((r) => r !== id),
          })
        }
      />
      Report this result (adds it to the exported tables and the methods text)
    </label>
  );
}

function Notes({ notes }: { notes: readonly string[] }) {
  return <CheckLog messages={notes.map((n) => ({ level: 'info' as const, text: n }))} />;
}

function Refusal({ children }: { children: ComponentChildren }) {
  return (
    <p class="message is-info">
      <strong>Not calculated:</strong> {children}
    </p>
  );
}

/** Straight line or curve through [from, to] as a plot source. */
export function curveSource(
  name: string,
  from: number,
  to: number,
  f: (x: number) => number,
): SeriesSource {
  const x = Float64Array.from({ length: 101 }, (_, i) => from + ((to - from) * i) / 100);
  return { id: name, name, x, y: x.map(f), unit: '', colorIndex: 0 };
}

const AXIS_LABEL = {
  'nelson-riley': '½(cos²θ/sin θ + cos²θ/θ)',
  'bradley-jay': 'cos²θ',
  displacement: 'cos²θ/sin θ',
  zero: 'cot θ',
};

/** Lattice parameter with the systematic errors of the peak positions extrapolated away. */
export function PreciseLattice(props: BlockProps) {
  const { data, assignment } = props;
  const shown = assignment.phases.flatMap((p) => {
    const lattice = latticeOf(p);
    return lattice && lattice.peaks.length > 1
      ? [{ p, lattice, precise: preciseLattice(data, lattice) }]
      : [];
  });
  const first = shown[0];
  if (!first) return null;
  const kind = first.precise.kind;
  const headline = shown
    .flatMap(({ p, precise }) => {
      if (!precise.outcome.ok) return [];
      const edges = precise.outcome.result.fit.edges.map((e) => `${e.name} = ${text(e.a)} Å`);
      return [`${shown.length > 1 ? `${p.phase.name} ` : ''}${edges.join(', ')}`];
    })
    .join('; ');
  return (
    <MethodSection
      id="powder-lattice"
      title="Precise lattice parameter"
      headline={headline || 'needs more indexed peaks'}
    >
      <p class="field-hint">
        A displaced sample or a zero error moves every peak, and moves the calculated cell with it.
        These errors shrink towards 2θ = 180°. Refining one of them with the cell removes it.{' '}
        <HelpTip term="extrapolation to 180°">
          <p>
            Each peak gives its own apparent a. Plotted against a function of θ that falls to zero
            at 180°, the points lie on a line, and the line meets the axis at the corrected a₀. For
            cells with more than one parameter the same is done with all of them at once (Cohen’s
            method). The displacement function fits a flat sample too high or too low in its holder,
            which is the usual error in a diffractometer. Nelson–Riley also allows for absorption in
            a capillary.
          </p>
        </HelpTip>
      </p>
      <label class="inline-field">
        Error to correct
        <select
          value={kind}
          onChange={(e) =>
            setPowder(props, { extrapolation: e.currentTarget.value as typeof kind })
          }
        >
          {EXTRAPOLATION_KINDS.map((k) => {
            const rms = first.precise.rms[k] ?? NaN;
            return (
              <option key={k} value={k} disabled={!Number.isFinite(rms) && k !== kind}>
                {EXTRAPOLATION_NAMES[k]}
                {Number.isFinite(rms)
                  ? `, RMS ${rms.toFixed(4)}°`
                  : k === 'bradley-jay'
                    ? ` (needs peaks above ${BRADLEY_JAY_FROM}°)`
                    : ''}
              </option>
            );
          })}
        </select>
      </label>
      <p class="field-hint">
        The RMS is what is left between observed and calculated 2θ. The four choices can differ by
        more than the uncertainties below, which do not include the choice itself.
      </p>
      {shown.map(({ p, lattice, precise }) => (
        <PreciseCard key={p.phase.id} {...props} phase={p} lattice={lattice} precise={precise} />
      ))}
      <ReportCheck id="lattice" data={data} update={props.update} />
    </MethodSection>
  );
}

function PreciseCard({
  phase,
  lattice,
  precise,
  data,
  update,
  pattern,
}: BlockProps & {
  phase: PhaseAssignment;
  lattice: LatticeSummary;
  precise: ReturnType<typeof preciseLattice>;
}) {
  const { kind, outcome } = precise;
  const result = outcome.ok ? outcome.result : null;
  const sources = result
    ? [
        curveSource(
          'Least-squares line',
          0,
          Math.max(...result.points.map((p) => p.f)) * 1.05,
          (f) => result.intercept + result.slope * f,
        ),
      ]
    : [];
  const name = phase.phase.name;
  if (!result)
    return (
      <Refusal>
        {name}: {outcome.ok ? '' : outcome.reason}
      </Refusal>
    );
  const edge = result.fit.edges[0]?.name ?? 'a';
  const uncorrected = [...cellParameters(result.uncorrected)];
  const rows = [
    ...cellParameters(result.fit).map((c, i) => ({
      name: `${c.label} (${c.unit})`,
      corrected: c.value,
      before: uncorrected[i]?.value ?? null,
    })),
    ...(result.fit.beta
      ? [{ name: 'β (°)', corrected: result.fit.beta, before: result.uncorrected.beta }]
      : []),
  ];
  return (
    <div class="lattice-card">
      <h5 class="lattice-title">{name}</h5>
      <TableBox
        label={`Precise lattice parameter of ${name}`}
        onExport={() =>
          downloadCsv(
            `${pattern.name}-${phase.phase.id}-extrapolation`,
            `Extrapolation of the lattice parameter of ${name}, ${pattern.name}. f = ${AXIS_LABEL[kind]}. ${rows.map((r) => `${r.name}: ${r.corrected.value} ± ${r.corrected.sigma}`).join('; ')}. K = ${result.drift.value} ± ${result.drift.sigma}.`,
            result.points,
            [
              { header: '(hkl)', value: (p) => formatHkl([[...p.hkl]]) },
              { header: '2θ (°)', value: (p) => p.twoTheta },
              { header: 'f(θ)', value: (p) => p.f },
              { header: `Apparent ${edge} (Å)`, value: (p) => p.a },
              { header: 'σ (Å)', value: (p) => p.sigma },
            ],
          )
        }
      >
        <thead>
          <tr>
            <th scope="col">Parameter</th>
            <th scope="col">Corrected</th>
            <th scope="col">Without correction</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <th scope="row">{r.name}</th>
              <td>{text(r.corrected)}</td>
              <td>{r.before ? text(r.before) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </TableBox>
      <p class="field-hint">
        {result.fit.n} peaks, {result.fit.dof} to spare, RMS {result.fit.rms.toFixed(4)}° 2θ.{' '}
        {kind === 'displacement' &&
          `Displacement s/R = ${text(result.drift, 1e3)} × 10⁻³, which is ${text(result.drift, 2e5)} µm on a goniometer radius of 200 mm (positive: the sample sits too low).`}
        {lattice.skipped > 0 && ` ${lattice.skipped} peaks without a unique index were left out.`}
      </p>
      <Notes notes={result.notes} />
      <PlotPanel
        sources={sources}
        settings={data.plot}
        onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
        dock="manual"
        labels={() => ({ x: AXIS_LABEL[kind], y: `Apparent ${edge} (Å)`, yValues: true })}
        xName={AXIS_LABEL[kind]}
        xUnit=""
        exportName={`${pattern.name}-${phase.phase.id}-extrapolation`}
        showOverlayOptions={false}
        points={result.points.map((p) => ({
          x: p.f,
          y: p.a,
          ...(p.sigma > 0 && { error: p.sigma }),
        }))}
      />
    </div>
  );
}

/** Composition of a solid solution from its cell. */
export function VegardBlock(props: BlockProps) {
  const { data, assignment } = props;
  const settings = powderOf(data).vegard ?? {};
  const set = (patch: Partial<NonNullable<PowderSettings['vegard']>>) =>
    setPowder(props, { vegard: { ...settings, ...patch } });
  const result = vegardResult(data, assignment);
  if (!result) return null;
  const { parameter, outcome } = result;
  const nameB = settings.nameB?.trim() || 'B';
  const field = (label: string, key: 'nameA' | 'nameB', placeholder: string) => (
    <label class="inline-field">
      {label}
      <input
        value={settings[key] ?? ''}
        placeholder={placeholder}
        onInput={(e) => set({ [key]: e.currentTarget.value })}
      />
    </label>
  );
  return (
    <MethodSection
      id="powder-vegard"
      title="Composition by Vegard’s law"
      headline={
        outcome?.ok
          ? `x = ${text(outcome.x)}`
          : outcome
            ? 'not possible'
            : 'type the two end members'
      }
    >
      <p class="field-hint">
        For a solid solution A₍₁₋ₓ₎Bₓ whose cell changes evenly from A to B. Take both end members
        from one source, measured at the temperature of your sample.
      </p>
      <div class="radiation-fields">
        {assignment.phases.length > 1 && (
          <label class="inline-field">
            Phase
            <select
              value={result.phase.id}
              onChange={(e) => set({ phaseId: e.currentTarget.value })}
            >
              {assignment.phases
                .filter((p) => latticeOf(p))
                .map((p) => (
                  <option key={p.phase.id} value={p.phase.id}>
                    {p.phase.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label class="inline-field">
          Parameter
          <select
            value={parameter.key}
            onChange={(e) => set({ parameter: e.currentTarget.value, a: null, b: null })}
          >
            {result.parameters.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label} = {text(p.value)} {p.unit}
              </option>
            ))}
          </select>
        </label>
        {field('Name of A', 'nameA', 'for example Si')}
        <NumberInput
          label={`${parameter.label} of A (${parameter.unit})`}
          value={settings.a ?? null}
          min={0}
          onChange={(a) => set({ a })}
        />
        {field('Name of B', 'nameB', 'for example Ge')}
        <NumberInput
          label={`${parameter.label} of B (${parameter.unit})`}
          value={settings.b ?? null}
          min={0}
          onChange={(b) => set({ b })}
        />
        <NumberInput
          label={`Bowing (${parameter.unit})`}
          value={settings.bowing ?? null}
          onChange={(bowing) => set({ bowing })}
          help={
            <HelpTip term="bowing">
              <p>
                Many real systems bend away from the straight line: p(x) = (1 − x) p(A) + x p(B) − b
                x(1 − x). Positive b is a cell smaller than the line. Leave it empty for the
                straight line, or take b from a paper on your system.
              </p>
            </HelpTip>
          }
        />
      </div>
      {outcome && !outcome.ok && <Refusal>{outcome.reason}</Refusal>}
      {outcome?.ok && (
        <>
          <p class="powder-result">
            Fraction of {nameB}: <strong>x = {text(outcome.x)}</strong>
          </p>
          <p class="message is-warning">
            <strong>Check:</strong> the ± comes from the measured {parameter.label} only
            {result.corrected ? '' : ', which is not corrected for a displaced sample here'}.{' '}
            {settings.bowing
              ? 'It assumes that the bowing you typed holds for your material.'
              : `Vegard’s law is a rule of thumb: a bowing of only 1 % of the difference between A and B would change x by ${Math.abs(outcome.perPercentBowing).toFixed(3)}.`}{' '}
            Strain in a film or a different oxygen content changes the cell too.
          </p>
        </>
      )}
      <ReportCheck id="vegard" data={data} update={props.update} />
    </MethodSection>
  );
}

/** Volume fractions by direct comparison, as for retained austenite. */
export function FractionBlock(props: BlockProps) {
  const { data, assignment, pattern } = props;
  const result = fractionResult(data, pattern.id, assignment);
  if (!result) return null;
  const settings = powderOf(data).fractions ?? {};
  const set = (patch: Partial<NonNullable<PowderSettings['fractions']>>) =>
    setPowder(props, { fractions: { ...settings, ...patch } });
  const excluded = settings.excluded ?? [];
  const optics = data.rietveld.optics ?? DEFAULT_OPTICS;
  return (
    <MethodSection
      id="powder-fractions"
      title="Volume fractions by direct comparison (retained austenite)"
      headline={
        result.ok
          ? result.fractions.map((f) => `${f.name} ${(100 * f.fraction).toFixed(1)} %`).join(', ')
          : 'not calculated'
      }
    >
      <p class="field-hint">
        Each peak area is divided by the intensity R that the pure phase would give, calculated from
        its structure for {data.radiation.anode} Kα. The average I/R of a phase is in proportion to
        its volume. This is the method of ASTM E975 for retained austenite in steel.{' '}
        <HelpTip term="the R factor">
          <p>
            R = Σ|F|² · Lp · e^(−2M) / v², with F the structure factor with anomalous dispersion, Lp
            the Lorentz-polarisation factor, e^(−2M) the temperature factor and v the cell volume.
            It assumes grains in random directions, a flat sample thicker than the X-rays reach, and
            phases that absorb alike.
          </p>
        </HelpTip>
      </p>
      {result.ok ? (
        <dl class="fit-values">
          {result.fractions.map((f) => (
            <div key={f.id}>
              <dt>{f.name}</dt>
              <dd>
                {Number.isFinite(f.sigma) && f.sigma > 0
                  ? `(${text({ value: f.fraction, sigma: f.sigma }, 100)}) % by volume`
                  : `${(100 * f.fraction).toFixed(1)} % by volume`}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <Refusal>{result.reason}</Refusal>
      )}
      <NumberInput
        label="Phases without measured peaks, such as carbides (% by volume)"
        value={settings.undetected ?? null}
        min={-0.001}
        max={99}
        onChange={(undetected) => set({ undetected })}
      />
      {result.lines.length > 0 && (
        <TableBox
          label="Peaks of the direct comparison"
          onExport={() =>
            downloadCsv(
              `${pattern.name}-direct-comparison`,
              `Direct comparison (ASTM E975 method), ${pattern.name}. R from the crystal structures, electrons² Å⁻⁶.`,
              result.lines,
              [
                { header: 'Used', value: (l) => (l.used ? 'yes' : 'no') },
                { header: 'Phase', value: (l) => l.phase.name },
                { header: '(hkl)', value: (l) => l.hkl },
                { header: '2θ (°)', value: (l) => l.twoTheta },
                { header: 'Area I', value: (l) => l.intensity },
                { header: 'σ I', value: (l) => l.sigma },
                { header: 'R', value: (l) => l.r },
                { header: 'I/R', value: (l) => l.intensity / l.r },
              ],
            )
          }
        >
          <thead>
            <tr>
              <th scope="col">Use</th>
              <th scope="col">Phase</th>
              <th scope="col">(hkl)</th>
              <th scope="col">2θ (°)</th>
              <th scope="col">Area I</th>
              <th scope="col">R</th>
              <th scope="col">I/R</th>
            </tr>
          </thead>
          <tbody>
            {result.lines.map((l) => (
              <tr key={l.key}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Use ${l.phase.name} ${l.hkl}`}
                    checked={l.used}
                    onChange={(e) =>
                      set({
                        excluded: e.currentTarget.checked
                          ? excluded.filter((k) => k !== l.key)
                          : [...excluded, l.key],
                      })
                    }
                  />
                </td>
                <th scope="row">{l.phase.name}</th>
                <td>{l.hkl}</td>
                <td>{l.twoTheta.toFixed(2)}</td>
                <td>{formatWithSigma(l.intensity, l.sigma)}</td>
                <td>{l.r.toPrecision(4)}</td>
                <td>{(l.intensity / l.r).toPrecision(4)}</td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
      <p class="field-hint">
        I/R should be alike for all peaks of one phase. Where it is not, the grains are not in
        random directions, and more peaks are needed. Untick peaks that overlap a carbide.{' '}
        {optics.monochromator === 'none'
          ? 'No monochromator is assumed; set yours in the Rietveld step.'
          : 'The monochromator is the one set in the Rietveld step.'}
        {result.ok &&
          result.assumedB.length > 0 &&
          ` ${result.assumedB.join(' and ')} had no displacement factors, so B = ${DEFAULT_B} Å² (iron) was used.`}
      </p>
      <ReportCheck id="fractions" data={data} update={props.update} />
    </MethodSection>
  );
}

/** Warren–Averbach sizes and strain, with the size coefficients against column length. */
export function WarrenBlock(props: BlockProps) {
  const { data, assignment, pattern } = props;
  const results = warrenResults(data, assignment);
  const list = typeof results === 'string' ? [] : results;
  const good = list.flatMap((r) => (r.outcome.ok ? [{ ...r, result: r.outcome.result }] : []));
  // All peaks of the phase together when they agree on an answer, else the first direction.
  const known = good.filter((r) => Number.isFinite(r.result.areaSize.sigma));
  const main = known.find((r) => r.label === 'all peaks') ?? known[0] ?? good[0];
  const many = assignment.phases.length > 1;
  const nameOf = (r: { phase: { name: string }; label: string }) =>
    many ? `${r.phase.name}, ${r.label}` : r.label;
  const sources = good.map((r, i) => ({
    ...curveSource(nameOf(r), 0, 4 * r.result.volumeSize.value, (l) =>
      sizeCoefficient(r.result, l),
    ),
    colorIndex: i,
  }));
  return (
    <MethodSection
      id="powder-warren"
      title="Warren–Averbach"
      headline={
        main
          ? `D area ${text(main.result.areaSize)} nm, D volume ${text(main.result.volumeSize)} nm (${main.label})`
          : 'needs two orders of a reflection'
      }
    >
      <p class="field-hint">
        Separates size from strain with two or more orders of one reflection, such as 111 and 222:
        size broadening is the same in every order, strain broadening grows.{' '}
        <HelpTip term="the two sizes">
          <p>
            Crystallites are seen as columns of cells along the scattering direction. D area is the
            mean column length weighted by area, D volume the mean weighted by volume, which is
            always larger. Scherrer with the integral breadth gives D volume. The strain is the root
            mean square over a distance of half D volume.
          </p>
        </HelpTip>{' '}
        The coefficients come from the fitted widths and shapes with the instrument removed (the
        double-Voigt form of the method). “All peaks” assumes the same size and strain in every
        direction.
      </p>
      {typeof results === 'string' ? (
        <Refusal>{results}</Refusal>
      ) : list.length === 0 ? (
        <Refusal>
          no two orders of one reflection were fitted without another peak in the way. Measure to
          higher angles, or fit more peaks.
        </Refusal>
      ) : (
        <>
          <TableBox
            label="Warren–Averbach results"
            onExport={() =>
              downloadCsv(
                `${pattern.name}-warren-averbach`,
                `Warren–Averbach (double-Voigt form), ${pattern.name}. L is the column length.`,
                good.flatMap((r) =>
                  Array.from({ length: 61 }, (_, i) => {
                    const l = (i / 15) * r.result.volumeSize.value;
                    return { r, l };
                  }),
                ),
                [
                  { header: 'Phase', value: ({ r }) => r.phase.name },
                  { header: 'Peaks', value: ({ r }) => r.label },
                  { header: 'D area (nm)', value: ({ r }) => r.result.areaSize.value },
                  { header: 'σ D area (nm)', value: ({ r }) => r.result.areaSize.sigma },
                  { header: 'D volume (nm)', value: ({ r }) => r.result.volumeSize.value },
                  { header: 'σ D volume (nm)', value: ({ r }) => r.result.volumeSize.sigma },
                  { header: 'RMS strain', value: ({ r }) => r.result.strain?.value ?? '' },
                  { header: 'σ RMS strain', value: ({ r }) => r.result.strain?.sigma ?? '' },
                  { header: 'L (nm)', value: ({ l }) => l },
                  { header: 'A size (L)', value: ({ r, l }) => sizeCoefficient(r.result, l) },
                ],
              )
            }
          >
            <thead>
              <tr>
                {many && <th scope="col">Phase</th>}
                <th scope="col">Peaks</th>
                <th scope="col">D area (nm)</th>
                <th scope="col">D volume (nm)</th>
                <th scope="col">RMS strain (10⁻³)</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={`${r.phase.id}-${r.label}`}>
                  {many && <th scope="row">{r.phase.name}</th>}
                  <th scope="row">{r.label}</th>
                  {r.outcome.ok ? (
                    <>
                      <td>{text(r.outcome.result.areaSize)}</td>
                      <td>{text(r.outcome.result.volumeSize)}</td>
                      <td>{r.outcome.result.strain ? text(r.outcome.result.strain, 1e3) : '–'}</td>
                    </>
                  ) : (
                    <td colSpan={3} class="peak-notes">
                      {r.outcome.reason}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </TableBox>
          <Notes notes={good.flatMap((r) => r.result.notes.map((n) => `${nameOf(r)}: ${n}`))} />
          {sources.length > 0 && (
            <PlotPanel
              sources={sources}
              settings={data.plot}
              onSettingsChange={(patch) => props.update({ plot: { ...data.plot, ...patch } })}
              dock="manual"
              labels={() => ({
                x: 'Column length L (nm)',
                y: 'Size coefficient A(L)',
                yValues: true,
              })}
              xName="L"
              xUnit="nm"
              exportName={`${pattern.name}-warren-averbach`}
              showOverlayOptions={false}
            />
          )}
        </>
      )}
      <ReportCheck id="warren-averbach" data={data} update={props.update} />
    </MethodSection>
  );
}

/** Stacking faults of fcc metals; nothing for other phases. */
export function FaultBlock(props: BlockProps) {
  const { data, assignment, pattern } = props;
  const results = faultResults(data, assignment);
  if (results.length === 0) return null;
  const headline = results
    .flatMap((f) =>
      f.ok ? [`${f.result.significant ? '' : 'none detected, '}α = ${text(f.result.alpha)}`] : [],
    )
    .join('; ');
  return (
    <MethodSection
      id="powder-faults"
      title="Stacking faults (fcc metal)"
      headline={headline || 'not calculated'}
    >
      <p class="field-hint">
        In an fcc metal a fault in the order of the (111) layers moves 111 and 400 to higher angles
        and 200 and 222 to lower ones. α is the chance of a deformation fault between two
        neighbouring layers (Warren).{' '}
        <HelpTip term="stacking fault probability">
          <p>
            α is found with the cell and the sample displacement, so that neither is mistaken for
            faults. Only 111, 200, 222 and 400 are used: the lines 220 and 311 are uneven mixtures
            of moved and unmoved parts, and their fitted peak does not follow the mean shift.
            Residual stress moves peaks too, so compare with an annealed sample.
          </p>
        </HelpTip>
      </p>
      {results.map((f) =>
        f.ok ? (
          <div key={f.phase.id} class="lattice-card">
            <h5 class="lattice-title">{f.phase.name}</h5>
            <dl class="fit-values">
              <div>
                <dt>Stacking fault probability α</dt>
                <dd>{text(f.result.alpha)}</dd>
              </div>
              {f.result.layers !== null && (
                <div>
                  <dt>One fault in about</dt>
                  <dd>{Number(f.result.layers.toPrecision(2))} layers</dd>
                </div>
              )}
              {f.twins && (
                <div>
                  <dt>Twin fault probability β, from the sizes along [111] and [100]</dt>
                  <dd>{text(f.twins.beta)}</dd>
                </div>
              )}
            </dl>
            {!f.result.significant && (
              <p class="message is-info">
                <strong>Note:</strong> α is not clearly different from zero: no faults were detected
                at this precision.
              </p>
            )}
            {f.twins && (
              <p class="field-hint">
                β assumes that crystallites are equally large in all directions apart from faults,
                so treat it as a rough estimate.
              </p>
            )}
            <Notes notes={f.result.notes} />
            <TableBox
              label="Peak shifts by stacking faults"
              onExport={() =>
                downloadCsv(
                  `${pattern.name}-stacking-faults`,
                  `Stacking faults of ${f.phase.name}, ${pattern.name}. α = ${f.result.alpha.value} ± ${f.result.alpha.sigma}. Shifts after the refined cell and displacement are taken off.`,
                  f.result.points,
                  [
                    { header: '(hkl)', value: (p) => formatHkl([[...p.hkl]]) },
                    { header: '2θ (°)', value: (p) => p.twoTheta },
                    { header: 'Shift observed (°)', value: (p) => p.observed },
                    { header: 'Shift for α (°)', value: (p) => p.predicted },
                  ],
                )
              }
            >
              <thead>
                <tr>
                  <th scope="col">(hkl)</th>
                  <th scope="col">2θ (°)</th>
                  <th scope="col">Shift observed (°)</th>
                  <th scope="col">Shift for α (°)</th>
                </tr>
              </thead>
              <tbody>
                {f.result.points.map((p) => (
                  <tr key={p.hkl.join()}>
                    <th scope="row">{formatHkl([[...p.hkl]])}</th>
                    <td>{p.twoTheta.toFixed(3)}</td>
                    <td>{p.observed.toFixed(4)}</td>
                    <td>{p.predicted.toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </TableBox>
          </div>
        ) : (
          <Refusal key={f.phase.id}>
            {f.phase.name}: {f.reason}
          </Refusal>
        ),
      )}
      <ReportCheck id="faults" data={data} update={props.update} />
    </MethodSection>
  );
}
