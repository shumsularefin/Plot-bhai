import { useMemo, useState } from 'preact/hooks';
import { regionValue } from '../../../core/xrd/peaks/fit';
import type { ProfileKind } from '../../../core/xrd/peaks/profiles';
import { PEAK_HELP } from './help';
import { HelpTip } from '../../../ui/HelpTip';
import { formatWithSigma } from '../../../ui/format';
import { PlotPanel } from '../../../ui/plot/PlotPanel';
import type { SeriesSource } from '../../../ui/plot/series';
import type { StepContext } from '../../../ui/wizard/types';
import { xrdLabels } from '../labels';
import { NumberInput } from '../NumberInput';
import { fitTilts } from './analysis';
import type { StressData } from './data';
import { GoTo } from './GoTo';

/** Stress wizard step 2: the range of the reflection and the peak position at every tilt. */
export function PeakStep({ data, update }: StepContext<StressData>) {
  const { tilts, radiation, mode, lpa, profile, fromDeg, toDeg } = data;
  const results = useMemo(
    () => fitTilts(tilts, { radiation, mode, lpa, profile, fromDeg, toDeg }),
    [tilts, radiation, mode, lpa, profile, fromDeg, toDeg],
  );
  const measured = results.filter((r) => r.tilt.pattern);
  const [shownId, setShownId] = useState<string | null>(null);
  const shown = measured.find((r) => r.tilt.id === shownId) ?? measured[0];
  if (results.length === 0)
    return (
      <div class="message">
        <p>No tilts are loaded.</p>
        <GoTo to="tilts" />
      </div>
    );

  const sources: SeriesSource[] = [];
  if (shown?.x && shown.y) {
    sources.push({ id: 'data', name: shown.tilt.name, x: shown.x, y: shown.y, unit: '' });
    const fit = shown.fit;
    if (fit)
      sources.push({
        id: 'fit',
        name: 'Fit',
        x: shown.x,
        y: shown.x.map((v) => regionValue(fit, v)),
        unit: '',
        colorIndex: 1,
      });
  } else if (shown?.tilt.pattern) {
    const p = shown.tilt.pattern;
    sources.push({ id: 'data', name: p.name, x: p.twoTheta, y: p.intensity, unit: '' });
  }
  const failed = results.filter((r) => r.problem);
  const low = results.some((r) => r.twoTheta < 100);
  return (
    <div class="clean-step">
      {measured.length > 0 && (
        <>
          <div class="radiation-fields narrow-fields">
            <NumberInput
              label="Fit from 2θ (°)"
              value={fromDeg}
              min={0}
              max={180}
              onChange={(v) => update({ fromDeg: v })}
            />
            <NumberInput
              label="to (°)"
              value={toDeg}
              min={0}
              max={180}
              onChange={(v) => update({ toDeg: v })}
            />
            <label class="inline-field">
              Peak shape
              <select
                value={profile}
                onChange={(e) => update({ profile: e.currentTarget.value as ProfileKind })}
              >
                <option value="pseudo-voigt">Pseudo-Voigt</option>
                <option value="gaussian">Gaussian</option>
                <option value="lorentzian">Lorentzian</option>
              </select>
            </label>
          </div>
          <p class="field-hint">
            The range must hold one reflection and some background on both sides. Leave it empty to
            use the whole of each scan.
          </p>
          <div class="radiation-fields narrow-fields">
            <div class="inline-field">
              <span>
                <label htmlFor="stress-tilt-mode">How the sample was tilted</label>{' '}
                <HelpTip term="tilt method">{PEAK_HELP.mode}</HelpTip>
              </span>
              <select
                id="stress-tilt-mode"
                value={mode}
                onChange={(e) => update({ mode: e.currentTarget.value as StressData['mode'] })}
              >
                <option value="chi">Sideways (χ or ψ axis)</option>
                <option value="omega">Around the θ axis (ω offset)</option>
              </select>
            </div>
            <label class="check">
              <input
                type="checkbox"
                checked={lpa}
                onChange={(e) => update({ lpa: e.currentTarget.checked })}
              />
              LPA correction <HelpTip term="LPA correction">{PEAK_HELP.lpa}</HelpTip>
            </label>
          </div>
          <label class="inline-field">
            Pattern shown
            <select
              value={shown?.tilt.id ?? ''}
              onChange={(e) => setShownId(e.currentTarget.value)}
            >
              {measured.map((r) => (
                <option key={r.tilt.id} value={r.tilt.id}>
                  ψ = {r.tilt.psiDeg ?? '?'}°, {r.tilt.name}
                </option>
              ))}
            </select>
          </label>
          <PlotPanel
            sources={sources}
            settings={data.plot}
            onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
            labels={xrdLabels}
            xName="2θ"
            xUnit="°"
            exportName={`${shown?.tilt.name ?? 'tilt'}-fit`}
            showOverlayOptions={false}
          />
        </>
      )}
      {failed.length > 0 && (
        <div class="message is-warning" role="alert">
          <p>
            <strong>Check:</strong> these tilts have no peak position and are left out.
          </p>
          <ul>
            {failed.map((r) => (
              <li key={r.tilt.id}>
                {r.tilt.name}: {r.problem}
              </li>
            ))}
          </ul>
        </div>
      )}
      {low && (
        <p class="message is-warning">
          <strong>Check:</strong> the line lies below 2θ = 100°. A strain moves a low-angle peak
          very little, so the stress will be uncertain. Choose a line at higher angle if you can.
        </p>
      )}
      <h3 class="export-title">Peak positions</h3>
      <div
        class="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Peak positions, scrolls sideways"
      >
        <table class="peak-table">
          <thead>
            <tr>
              <th scope="col">ψ (°)</th>
              <th scope="col">2θ (°)</th>
              <th scope="col">d (Å)</th>
              <th scope="col">FWHM (°)</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.tilt.id}>
                <td>{r.tilt.psiDeg}</td>
                <td>{formatWithSigma(r.twoTheta, r.twoThetaSigma ?? 0, 6)}</td>
                <td>{formatWithSigma(r.d, r.dSigma ?? 0, 6)}</td>
                <td>{r.fwhm === null ? '–' : r.fwhm.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
