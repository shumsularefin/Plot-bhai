import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { formatHkl } from '../../core/xrd/reference/hkl';
import type { Hkl } from '../../core/xrd/rietveld/reflections';
import type { Estimate, RietveldResult } from '../../core/xrd/rietveld/refine';
import { withUncertainty } from '../../core/xrd/rietveld/report';
import { Advanced } from '../../ui/Advanced';
import { HelpTip } from '../../ui/HelpTip';
import { downloadCsv } from './csv';

const pct = (e: Estimate | null) => (e ? withUncertainty(100 * e.value, 100 * e.esd, 2) : '–');
const num = (e: Estimate, fixed = 5) => withUncertainty(e.value, e.esd, fixed);

/** Crystallite size in nm, or a plain note when no size broadening was found. */
const sizeText = (e: Estimate | null) =>
  !e ? '–' : Number.isFinite(e.value) ? withUncertainty(e.value, e.esd, 1) : 'too large to measure';

/** Wizard step 5: basic Rietveld refinement of the candidate phases (optional). */
/** Agreement indices, refined values, exports and methods text of the last refinement. */
export function RietveldResults({
  result,
  methods,
  name,
  children,
}: {
  result: RietveldResult;
  methods: string;
  name: string;
  /** Further download buttons, shown with the tables. */
  children?: ComponentChildren;
}) {
  const { stats } = result;
  const [copied, setCopied] = useState('');
  const fractions = result.phases.some((p) => p.weightFraction) && result.phases.length > 1;
  const sized = result.phases.some((p) => p.size);
  const strained = result.phases.some((p) => p.microstrain || p.stephens);
  const sizeAxial = result.phases.some((p) => p.sizeAxial);
  const strainAxial = result.phases.some((p) => p.microstrainAxial);
  const hklText = (h: Hkl | null) => (h ? `[${h.join(' ')}]` : '');
  // Results saved by older versions lack the newer fields.
  const correlations = result.correlations ?? [];
  const standard = result.standard ?? null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(methods);
      setCopied('Copied.');
    } catch {
      setCopied('Copying was not allowed here. Select the text and copy it by hand.');
    }
  };
  return (
    <section class="rietveld-results" aria-labelledby="rietveld-results-title">
      <h3 id="rietveld-results-title" class="export-title">
        Refinement results (estimates)
      </h3>
      <dl class="result-summary">
        <div>
          <dt>
            R<sub>wp</sub>{' '}
            <HelpTip term="R_wp">
              <p>
                Weighted profile R-factor: how far the calculated pattern is from the measured one,
                weighting each point by 1/counts. Lower is better; compare it with R_exp.
              </p>
            </HelpTip>
          </dt>
          <dd>{(100 * stats.rwp).toFixed(2)} %</dd>
        </div>
        <div>
          <dt>
            R<sub>exp</sub>{' '}
            <HelpTip term="R_exp">
              <p>
                Expected R-factor: the best R_wp the counting noise allows. An R_wp close to R_exp
                means the model explains the data down to the noise.
              </p>
            </HelpTip>
          </dt>
          <dd>{(100 * stats.rexp).toFixed(2)} %</dd>
        </div>
        <div>
          <dt>
            R<sub>p</sub>
          </dt>
          <dd>{(100 * stats.rp).toFixed(2)} %</dd>
        </div>
        <div>
          <dt>
            χ² (GOF = {stats.gof.toFixed(2)}){' '}
            <HelpTip term="χ² and GOF">
              <p>
                χ² = (R_wp / R_exp)². Near 1 is ideal; well above 1 means the model misses
                something; well below 1 usually means the intensities are not raw counts.
              </p>
            </HelpTip>
          </dt>
          <dd>{stats.chi2.toFixed(2)}</dd>
        </div>
        <div>
          <dt>Zero shift (° 2θ)</dt>
          <dd>{num(result.zero, 4)}</dd>
        </div>
        {Number.isFinite(stats.durbinWatson) && (
          <div>
            <dt>
              Durbin–Watson d{' '}
              <HelpTip term="Durbin–Watson d">
                <p>
                  Tests whether neighbouring points of the difference curve go up and down together.
                  About 2 means they are independent (the fit is down to the noise); well below 2
                  means the peak shape or positions are systematically off, and the standard
                  uncertainties are then too small (Hill and Flack, J. Appl. Cryst. 20 (1987) 356).
                </p>
              </HelpTip>
            </dt>
            <dd>{stats.durbinWatson.toFixed(2)}</dd>
          </div>
        )}
        {Number.isFinite(stats.berarLelann) && (
          <div>
            <dt>
              Bérar–Lelann factor{' '}
              <HelpTip term="Bérar–Lelann factor">
                <p>
                  How much larger the standard uncertainties (±) should be because neighbouring
                  points of the difference curve are correlated. About 1.13 means the residuals are
                  pure noise; larger values mean the profile is systematically misfitted (Bérar and
                  Lelann, J. Appl. Cryst. 24 (1991) 1–5). Tick “Apply the Bérar–Lelann factor to the
                  ±” under “What to refine” to have every ± multiplied by it; otherwise multiply
                  them yourself. It is only right when the intensities are raw counts.
                </p>
              </HelpTip>
            </dt>
            <dd>
              ×{stats.berarLelann.toFixed(2)}
              {stats.berarLelannApplied ? ' (applied to the ±)' : ' (not applied)'}
            </dd>
          </div>
        )}
        {result.transparency?.refined && (
          <div>
            <dt>
              {result.absorption ? 'Capillary displacement Dy (° 2θ)' : 'Transparency T (° 2θ)'}
            </dt>
            <dd>{num(result.transparency, 4)}</dd>
          </div>
        )}
        {result.absorption && (
          <div>
            <dt>Capillary μR{result.absorption.refined ? '' : ' (fixed)'}</dt>
            <dd>{num(result.absorption, 3)}</dd>
          </div>
        )}
        {result.roughness?.[1].refined && (
          <div>
            <dt>Surface roughness A, B</dt>
            <dd>
              {num(result.roughness[0], 3)}, {num(result.roughness[1], 3)}
            </dd>
          </div>
        )}
      </dl>

      {(stats.gof > 3 || stats.rwp > 0.25) && (
        <p class="message is-warning">
          <strong>Poor fit:</strong> the calculated pattern does not match the measured one, so the
          numbers below are not reliable. Check that the phases are right (the Material step) and
          look at the difference curve under the plot.
        </p>
      )}
      {result.warnings.map((w) => (
        <p key={w} class="message is-warning">
          {w}
        </p>
      ))}

      <div
        class="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Refined phases, scrolls sideways"
      >
        <table class="peak-table">
          <thead>
            <tr>
              <th scope="col">Phase</th>
              <th scope="col">a (Å)</th>
              <th scope="col">b (Å)</th>
              <th scope="col">c (Å)</th>
              <th scope="col">α (°)</th>
              <th scope="col">β (°)</th>
              <th scope="col">γ (°)</th>
              <th scope="col">V (Å³)</th>
              {fractions && <th scope="col">Weight %</th>}
              {sized && <th scope="col">Size (nm){sizeAxial && ', across the axis'}</th>}
              {sizeAxial && <th scope="col">Size along the axis (nm)</th>}
              {strained && (
                <th scope="col">Microstrain (10⁻⁶){strainAxial && ', across the axis'}</th>
              )}
              {strainAxial && <th scope="col">Microstrain along the axis (10⁻⁶)</th>}
              <th scope="col">
                R<sub>Bragg</sub> (%)
              </th>
            </tr>
          </thead>
          <tbody>
            {result.phases.map((p) => (
              <tr key={p.id}>
                <th scope="row">{p.name}</th>
                <td>{num(p.cell.a)}</td>
                <td>{num(p.cell.b)}</td>
                <td>{num(p.cell.c)}</td>
                <td>{num(p.cell.alpha, 3)}</td>
                <td>{num(p.cell.beta, 3)}</td>
                <td>{num(p.cell.gamma, 3)}</td>
                <td>{num(p.volume, 3)}</td>
                {fractions && <td>{pct(p.weightFraction)}</td>}
                {sized && <td>{sizeText(p.size)}</td>}
                {sizeAxial && (
                  <td>{p.sizeAxial ? `${sizeText(p.sizeAxial)} ${hklText(p.sizeAxis)}` : '–'}</td>
                )}
                {strained && (
                  <td>
                    {p.microstrain
                      ? num(p.microstrain, 0)
                      : p.strainRange
                        ? `${p.strainRange[0].toFixed(0)}–${p.strainRange[1].toFixed(0)} (Stephens)`
                        : '–'}
                  </td>
                )}
                {strainAxial && (
                  <td>
                    {p.microstrainAxial
                      ? `${num(p.microstrainAxial, 0)} ${hklText(p.strainAxis)}`
                      : '–'}
                  </td>
                )}
                <td>
                  {p.leBail
                    ? 'Le Bail'
                    : Number.isFinite(p.rBragg)
                      ? (100 * p.rBragg).toFixed(2)
                      : '–'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p class="field-hint">
        Numbers in brackets are standard uncertainties in the last digits. They come from the
        least-squares fit and usually underestimate the real uncertainty.
        {(sized || strained) &&
          ' Size and microstrain follow GSAS-II’s definitions (size with a Scherrer constant of 1 on the FWHM; microstrain as the FWHM of the 2θ broadening in radians divided by 10⁻⁶ tan θ).'}
        {result.phases.some((p) => p.stephens) &&
          ' For the generalized (Stephens) model the table shows the range of the microstrain over the reflections; the coefficients are listed below.'}
        {result.axial?.refined &&
          ` Axial divergence SH/L = ${withUncertainty(result.axial.value, result.axial.esd, 4)} (Finger–Cox–Jephcoat, as in GSAS-II).`}
      </p>
      {result.phases
        .filter((p) => p.stephens)
        .map((p) => (
          <p key={p.id} class="field-hint">
            {p.name}, Stephens coefficients S<sub>hkl</sub> (GSAS-II units):{' '}
            {(p.stephens ?? [])
              .map((s) => `${s.name} = ${withUncertainty(s.value.value, s.value.esd, 3)}`)
              .join(', ')}
          </p>
        ))}
      {result.phases.map((p) => {
        const t = p.texture;
        if (!t) return null;
        return (
          <p key={`texture-${p.id}`} class="field-hint">
            {p.name}, spherical-harmonic texture of order {t.order} (Laue class {t.laue}):{' '}
            {t.coefficients
              .map((c) => `${c.name} = ${withUncertainty(c.value.value, c.value.esd, 3)}`)
              .join(', ')}
            . Texture index J = {withUncertainty(t.index.value, t.index.esd, 3)}{' '}
            <HelpTip term="texture index">
              <p>
                J = 1 + Σ C²/(2l + 1) is 1 for a random powder and grows with the strength of the
                texture. The correction multiplies each reflection's intensity; here it runs from{' '}
                {t.range[0].toFixed(2)} to {t.range[1].toFixed(2)}. It is an estimate from one
                pattern: a lab scan sees each crystal direction only at one sample angle.
              </p>
            </HelpTip>
          </p>
        );
      })}
      {standard && (
        <p class="message is-info">
          <strong>Amorphous and unidentified content (estimate):</strong>{' '}
          {withUncertainty(100 * standard.amorphous.value, 100 * standard.amorphous.esd, 1)} wt% of
          the original sample, from{' '}
          {result.phases.find((p) => p.id === standard.phaseId)?.name ?? 'the standard'} weighed in
          at {(100 * standard.fraction).toFixed(2)} wt%. Crystalline phases in the original sample:{' '}
          {result.phases
            .map((p, k) => ({ p, w: standard.phases[k] }))
            .filter((r) => r.w)
            .map(
              ({ p, w }) =>
                `${p.name} ${withUncertainty(100 * (w?.value ?? 0), 100 * (w?.esd ?? 0), 1)} wt%`,
            )
            .join(', ')}
          . The uncertainty does not include the weighing or microabsorption.
        </p>
      )}
      {result.phases.some((p) => p.atoms) && <AtomsTable result={result} name={name} />}

      <Advanced id="rietveld-details" title="Peak shape, orientation and refinement stages">
        <div
          class="table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Profile parameters, scrolls sideways"
        >
          <table class="peak-table">
            <thead>
              <tr>
                <th scope="col">Phase</th>
                <th scope="col">U (deg²)</th>
                <th scope="col">V (deg²)</th>
                <th scope="col">W (deg²)</th>
                <th scope="col">η</th>
                <th scope="col">X, Y (deg)</th>
                <th scope="col">Preferred orientation</th>
                <th scope="col">B (Å²)</th>
                <th scope="col">Asymmetry P1, P2</th>
                <th scope="col">Scale</th>
              </tr>
            </thead>
            <tbody>
              {result.phases.map((p) => (
                <tr key={p.id}>
                  <th scope="row">{p.name}</th>
                  <td>{num(p.u)}</td>
                  <td>{num(p.v)}</td>
                  <td>{num(p.w)}</td>
                  <td>{p.tch ? 'from TCH' : num(p.eta, 3)}</td>
                  <td>{p.tch ? `${num(p.x, 4)}, ${num(p.y, 4)}` : '–'}</td>
                  <td>
                    {p.orientation && p.orientationDirection
                      ? `${num(p.orientation, 3)} along ${formatHkl([p.orientationDirection])}`
                      : p.texture
                        ? `spherical harmonics, J = ${withUncertainty(p.texture.index.value, p.texture.index.esd, 3)}`
                        : '–'}
                  </td>
                  <td>{num(p.overallB, 3)}</td>
                  <td>
                    {p.asymmetry[0].refined
                      ? `${num(p.asymmetry[0], 4)}, ${num(p.asymmetry[1], 4)}`
                      : '–'}
                  </td>
                  <td>{p.scale.value.toExponential(4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {correlations.length > 0 && (
          <>
            <h4 class="export-title">Strongly correlated parameters (|r| ≥ 0.9)</h4>
            <div
              class="table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Correlated parameters, scrolls sideways"
            >
              <table class="peak-table">
                <thead>
                  <tr>
                    <th scope="col">Parameter</th>
                    <th scope="col">Parameter</th>
                    <th scope="col">r</th>
                  </tr>
                </thead>
                <tbody>
                  {correlations.map((c) => (
                    <tr key={`${c.a}|${c.b}`}>
                      <td>{c.a}</td>
                      <td>{c.b}</td>
                      <td>{c.r.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p class="field-hint">
              Pairs near ±1 cannot be told apart by the data; fixing one of them usually makes the
              other better defined. Background terms among themselves are not listed.
            </p>
          </>
        )}
        <p>
          Polarisation coefficient P: {(result.polarisation ?? 0.5).toFixed(4)}
          {result.instrument && '; instrument profile fixed'}
          {(result.excluded ?? []).length > 0 &&
            `; left out: ${(result.excluded ?? []).map(([a, b]) => `${a}–${b}°`).join(', ')}`}
        </p>
        <ol class="rietveld-stages">
          {result.stages.map((s) => (
            <li key={s.name}>
              {s.name}: R<sub>wp</sub> {(100 * s.rwp).toFixed(2)} %
            </li>
          ))}
        </ol>
        {result.displacement.refined && (
          <p>
            {result.absorption
              ? 'Capillary displacement Dx, perpendicular to the beam (° 2θ): '
              : 'Sample displacement coefficient D (° 2θ): '}
            {num(result.displacement, 4)}
          </p>
        )}
      </Advanced>

      <div class="export-actions">
        <button
          type="button"
          class="btn"
          onClick={() =>
            downloadCsv(
              `${name}-rietveld-phases`,
              `Basic Rietveld refinement (estimates). Rwp ${(100 * stats.rwp).toFixed(3)} %, Rexp ${(100 * stats.rexp).toFixed(3)} %, chi2 ${stats.chi2.toFixed(3)}, zero shift ${result.zero.value} deg (s.u. ${result.zero.esd}).`,
              result.phases,
              [
                { header: 'Phase', value: (p) => p.name },
                ...(['a', 'b', 'c', 'alpha', 'beta', 'gamma'] as const).flatMap((k) => [
                  {
                    header: `${k}${k.length === 1 ? ' (A)' : ' (deg)'}`,
                    value: (p: (typeof result.phases)[number]) => p.cell[k].value,
                  },
                  {
                    header: `s.u. ${k}`,
                    value: (p: (typeof result.phases)[number]) => p.cell[k].esd,
                  },
                ]),
                { header: 'V (A^3)', value: (p) => p.volume.value },
                { header: 's.u. V', value: (p) => p.volume.esd },
                { header: 'Weight fraction', value: (p) => p.weightFraction?.value ?? '' },
                { header: 's.u. weight fraction', value: (p) => p.weightFraction?.esd ?? '' },
                { header: 'R_Bragg', value: (p) => (p.leBail ? 'Le Bail' : p.rBragg) },
                {
                  header: 'Size (nm)',
                  value: (p) => (p.size && Number.isFinite(p.size.value) ? p.size.value : ''),
                },
                { header: 's.u. size', value: (p) => p.size?.esd ?? '' },
                { header: 'Microstrain (1e-6)', value: (p) => p.microstrain?.value ?? '' },
                { header: 's.u. microstrain', value: (p) => p.microstrain?.esd ?? '' },
                { header: 'Size model', value: (p) => p.sizeModel ?? 'isotropic' },
                { header: 'Size along axis (nm)', value: (p) => p.sizeAxial?.value ?? '' },
                { header: 's.u. size along axis', value: (p) => p.sizeAxial?.esd ?? '' },
                { header: 'Size axis', value: (p) => hklText(p.sizeAxis ?? null) },
                { header: 'Microstrain model', value: (p) => p.strainModel ?? 'isotropic' },
                {
                  header: 'Microstrain along axis (1e-6)',
                  value: (p) => p.microstrainAxial?.value ?? '',
                },
                {
                  header: 's.u. microstrain along axis',
                  value: (p) => p.microstrainAxial?.esd ?? '',
                },
                { header: 'Microstrain axis', value: (p) => hklText(p.strainAxis ?? null) },
                {
                  header: 'Stephens S_hkl',
                  value: (p) =>
                    (p.stephens ?? [])
                      .map((s) => `${s.name}=${s.value.value}(${s.value.esd})`)
                      .join('; '),
                },
                {
                  header: 'Microstrain range (1e-6)',
                  value: (p) => (p.strainRange ? p.strainRange.join(' to ') : ''),
                },
                { header: 'U (deg^2)', value: (p) => p.u.value },
                { header: 'V (deg^2)', value: (p) => p.v.value },
                { header: 'W (deg^2)', value: (p) => p.w.value },
                { header: 'eta', value: (p) => (p.tch ? '' : p.eta.value) },
                { header: 'TCH X (deg)', value: (p) => (p.tch ? p.x.value : '') },
                { header: 'TCH Y (deg)', value: (p) => (p.tch ? p.y.value : '') },
                { header: 'March-Dollase r', value: (p) => p.orientation?.value ?? '' },
                {
                  header: 'Texture (spherical harmonics)',
                  value: (p) =>
                    p.texture
                      ? `order ${p.texture.order} ${p.texture.laue}: ${p.texture.coefficients
                          .map((c) => `${c.name}=${c.value.value}(${c.value.esd})`)
                          .join('; ')}`
                      : '',
                },
                { header: 'Texture index J', value: (p) => p.texture?.index.value ?? '' },
                { header: 's.u. J', value: (p) => p.texture?.index.esd ?? '' },
                { header: 'B (A^2)', value: (p) => p.overallB.value },
                { header: 'Asymmetry P1', value: (p) => p.asymmetry[0].value },
                { header: 's.u. P1', value: (p) => p.asymmetry[0].esd },
                { header: 'Asymmetry P2', value: (p) => p.asymmetry[1].value },
                { header: 's.u. P2', value: (p) => p.asymmetry[1].esd },
                { header: 'Scale', value: (p) => p.scale.value },
              ],
            )
          }
        >
          Download results CSV
        </button>
        <button
          type="button"
          class="btn"
          onClick={() =>
            downloadCsv(
              `${name}-rietveld-pattern`,
              'Basic Rietveld refinement: measured, calculated and background intensity.',
              result.x.map((_, i) => i),
              [
                { header: '2theta (deg)', value: (i) => result.x[i] as number },
                { header: 'Measured', value: (i) => result.observed[i] as number },
                { header: 'Calculated', value: (i) => result.calculated[i] as number },
                { header: 'Background', value: (i) => result.background[i] as number },
                {
                  header: 'Difference',
                  value: (i) => (result.observed[i] as number) - (result.calculated[i] as number),
                },
              ],
            )
          }
        >
          Download pattern CSV
        </button>
        {result.phases.some((p) => p.reflections) && (
          <button
            type="button"
            class="btn"
            onClick={() => {
              const rows = result.phases.flatMap((p) =>
                (p.reflections ?? []).map((r) => ({ phase: p.name, leBail: p.leBail, r })),
              );
              downloadCsv(
                `${name}-rietveld-reflections`,
                'Rietveld refinement: reflections in the data range. I_obs is the observed intensity shared out in proportion to each calculated profile (Rietveld); intensities are integrated counts x degrees, Ka1 and Ka2 together. |F|^2 per reflection in electron units^2 (extracted from the data for Le Bail phases).',
                rows,
                [
                  { header: 'Phase', value: (x) => x.phase },
                  { header: 'h', value: (x) => x.r.hkl[0] },
                  { header: 'k', value: (x) => x.r.hkl[1] },
                  { header: 'l', value: (x) => x.r.hkl[2] },
                  { header: 'Multiplicity', value: (x) => x.r.multiplicity },
                  { header: 'd (A)', value: (x) => x.r.d },
                  { header: '2theta Ka1 (deg)', value: (x) => x.r.twoTheta },
                  { header: '|F|^2', value: (x) => x.r.f2 },
                  { header: 'I_obs', value: (x) => x.r.iObs },
                  { header: 'I_calc', value: (x) => x.r.iCalc },
                  { header: 'Orientation factor', value: (x) => x.r.orientation },
                  { header: 'Le Bail', value: (x) => (x.leBail ? 'yes' : 'no') },
                ],
              );
            }}
          >
            Download reflections CSV
          </button>
        )}
        {children}
      </div>

      <h4 class="export-title">Methods text</h4>
      <p class="methods-text">{methods}</p>
      <div class="export-actions">
        <button type="button" class="btn" onClick={() => void copy()}>
          Copy text
        </button>
        <p class="export-status" role="status">
          {copied}
        </p>
      </div>
    </section>
  );
}

/** Refined atoms of each phase (structure refinement), with a CSV download. */
function AtomsTable({ result, name }: { result: RietveldResult; name: string }) {
  const hasU = result.phases.some((p) => p.atoms?.some((a) => a.u));
  // Results saved before stage 17b have no substitute field.
  const hasDopant = result.phases.some((p) => p.atoms?.some((a) => a.substitute));
  const rows = result.phases.flatMap((p) =>
    (p.atoms ?? []).map((atom) => ({ phase: p.name, atom })),
  );
  return (
    <>
      <h4 class="export-title">Refined atoms (estimates)</h4>
      <div
        class="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Refined atoms, scrolls sideways"
      >
        <table class="peak-table">
          <thead>
            <tr>
              <th scope="col">Phase</th>
              <th scope="col">Atom</th>
              <th scope="col">x</th>
              <th scope="col">y</th>
              <th scope="col">z</th>
              <th scope="col">Occupancy</th>
              <th scope="col">B (Å²)</th>
              {hasU && <th scope="col">U11, U22, U33, U12, U13, U23 (Å²)</th>}
              {hasDopant && <th scope="col">Dopant, fraction x</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ phase, atom }) => (
              <tr key={`${phase}-${atom.label}`}>
                <td>{phase}</td>
                <th scope="row">{atom.label}</th>
                {atom.x.map((c, i) => (
                  <td key={i}>{num(c)}</td>
                ))}
                <td>{num(atom.occupancy, 3)}</td>
                <td>{Number.isFinite(atom.b.value) ? num(atom.b, 3) : 'anisotropic'}</td>
                {hasU && (
                  <td>
                    {atom.u ? atom.u.map((c) => num(c, 4)).join(', ') : '–'}
                    {!atom.positiveDefinite && ' (not positive definite)'}
                  </td>
                )}
                {hasDopant && (
                  <td>
                    {atom.substitute
                      ? `${atom.substitute.element} ${num(atom.substitute.fraction, 3)}`
                      : '–'}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p class="field-hint">
        Coordinates without brackets are fixed by the site symmetry or were not refined.
      </p>
      <button
        type="button"
        class="btn"
        onClick={() =>
          downloadCsv(
            `${name}-rietveld-atoms`,
            'Rietveld structure refinement (estimates): fractional coordinates, occupancies and isotropic B. s.u. 0 means fixed.',
            rows,
            [
              { header: 'Phase', value: (r) => r.phase },
              { header: 'Atom', value: (r) => r.atom.label },
              { header: 'Element', value: (r) => r.atom.element },
              ...(['x', 'y', 'z'] as const).flatMap((k, i) => [
                { header: k, value: (r: (typeof rows)[number]) => r.atom.x[i]?.value ?? '' },
                {
                  header: `s.u. ${k}`,
                  value: (r: (typeof rows)[number]) => r.atom.x[i]?.esd ?? '',
                },
              ]),
              { header: 'Dopant', value: (r) => r.atom.substitute?.element ?? '' },
              {
                header: 'Dopant fraction x',
                value: (r) => r.atom.substitute?.fraction.value ?? '',
              },
              { header: 's.u. dopant x', value: (r) => r.atom.substitute?.fraction.esd ?? '' },
              { header: 'Occupancy', value: (r) => r.atom.occupancy.value },
              { header: 's.u. occupancy', value: (r) => r.atom.occupancy.esd },
              {
                header: 'B (A^2)',
                value: (r) => (Number.isFinite(r.atom.b.value) ? r.atom.b.value : ''),
              },
              { header: 's.u. B', value: (r) => r.atom.b.esd },
              ...(['U11', 'U22', 'U33', 'U12', 'U13', 'U23'] as const).flatMap((k, i) => [
                {
                  header: `${k} (A^2)`,
                  value: (r: (typeof rows)[number]) => r.atom.u?.[i]?.value ?? '',
                },
                {
                  header: `s.u. ${k}`,
                  value: (r: (typeof rows)[number]) => r.atom.u?.[i]?.esd ?? '',
                },
              ]),
            ],
          )
        }
      >
        Download atoms CSV
      </button>
    </>
  );
}
