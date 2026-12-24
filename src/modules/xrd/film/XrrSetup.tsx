import { useMemo } from 'preact/hooks';
import { HelpTip } from '../../../ui/HelpTip';
import type { StepContext } from '../../../ui/wizard/types';
import { NumberInput } from '../NumberInput';
import { CellNumber } from '../shared/CellNumber';
import { JobStatus } from '../shared/JobStatus';
import { useJob } from '../shared/useJob';
import {
  currentFit,
  densityFromCritical,
  filmModel,
  firstEstimates,
  fitKey,
  opticsOf,
  xrrCurve,
} from './analysis';
import { newLayer, type FilmData, type LayerInput } from './data';
import { fitInWorker } from './filmClient';
import { GoTo } from './GoTo';
import { XrrPlot } from './XrrPlot';

const MAX_LAYERS = 5;

/** Reflectivity settings: first estimates, the layer model and the fit. */
export function XrrSetup(context: StepContext<FilmData>) {
  const { data, update } = context;
  const { xrr } = data;
  const job = useJob();
  const { scan, axis, fromDeg, toDeg } = xrr;
  const estimates = useMemo(
    () => firstEstimates(data),
    // The estimates depend on the curve and its range only.
    [scan, axis, fromDeg, toDeg, data.radiation], // eslint-disable-line react-hooks/exhaustive-deps
  );
  if (!scan)
    return (
      <div class="message">
        <p>No reflectivity curve is loaded.</p>
        <GoTo to="upload" />
      </div>
    );
  const set = (patch: Partial<FilmData['xrr']>) => update({ xrr: { ...xrr, ...patch } });
  const setLayer = (id: string, patch: Partial<LayerInput>) =>
    set(
      id === xrr.substrate.id
        ? { substrate: { ...xrr.substrate, ...patch } }
        : { layers: xrr.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) },
    );
  const model = filmModel(data);
  const fit = currentFit(data);
  const peaks = estimates?.fringes?.peaks ?? [];
  // The edge belongs to the film unless that is thin and light, so the top layer is named.
  const named = xrr.layers[0]?.formula.trim() || xrr.substrate.formula;
  const namedOptics = opticsOf(named, data);
  const start = () => {
    const curve = xrrCurve(data);
    if (!curve || !model.ok) return;
    const key = fitKey(data);
    job.run(
      (onProgress) =>
        fitInWorker(
          curve.theta.slice(curve.fromIndex, curve.toIndex),
          curve.intensity.slice(curve.fromIndex, curve.toIndex),
          model.model,
          onProgress,
        ),
      ({ fit: result }) => result && update({ xrr: { ...xrr, result: { key, fit: result } } }),
    );
  };

  const rows = [...xrr.layers, xrr.substrate];
  return (
    <>
      <section class="process-step is-on" aria-labelledby="xrr-first">
        <h3 id="xrr-first" class="process-step-title">
          Read from the curve
        </h3>
        <p>
          Critical angle:{' '}
          {estimates?.criticalTwoTheta
            ? `2θ = ${estimates.criticalTwoTheta.toFixed(3)}°` +
              (namedOptics.ok
                ? `, which for ${named} would mean ${densityFromCritical(estimates.criticalTwoTheta, namedOptics.optics).toFixed(2)} g/cm³`
                : '')
            : 'not seen, the scan does not show the plateau and its edge'}
          .{' '}
          <HelpTip term="critical angle">
            <p>
              Below this angle the beam is totally reflected. It grows with the density. For a thick
              or dense film it belongs to the film, for a thin light film to the substrate. Read at
              half of the plateau, it is a rough guide; the fit gives the density.
            </p>
          </HelpTip>
        </p>
        <p>
          Thickness from the fringes:{' '}
          {peaks.length > 0
            ? peaks
                .slice(0, 3)
                .map(
                  (p) => `${(p.thickness / 10).toFixed(1)} nm (± ${(p.halfWidth / 10).toFixed(1)})`,
                )
                .join(', ')
            : 'no clear fringes were found. Type a starting thickness you expect'}
          .{' '}
          <HelpTip term="Kiessig fringes">
            <p>
              Waves reflected at the top and the bottom of a layer interfere. The distance between
              the fringes gives the thickness. A stack of layers also shows sums of thicknesses.
            </p>
          </HelpTip>
        </p>
        {peaks[0] && xrr.layers.length === 1 && (
          <button
            type="button"
            class="btn"
            onClick={() =>
              setLayer((xrr.layers[0] as LayerInput).id, {
                thickness: Number(((peaks[0]?.thickness ?? 0) / 10).toFixed(1)),
              })
            }
          >
            Use {((peaks[0]?.thickness ?? 0) / 10).toFixed(1)} nm for the layer
          </button>
        )}
      </section>
      <h3 class="export-title">Layer model, from the surface down</h3>
      <div
        class="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Layer model, scrolls sideways"
      >
        <table class="peak-table edit-table">
          <thead>
            <tr>
              <th scope="col">Layer</th>
              <th scope="col">Formula</th>
              <th scope="col">Density (g/cm³)</th>
              <th scope="col">Thickness (nm)</th>
              <th scope="col">Roughness (nm)</th>
              <th scope="col">
                <span class="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l, i) => {
              const last = i === rows.length - 1;
              const name = last ? 'Substrate' : `Layer ${i + 1}`;
              const cell = (
                key: 'density' | 'thickness' | 'roughness',
                fitted: 'fitDensity' | 'fitThickness' | 'fitRoughness',
              ) => (
                <div class="fit-cell">
                  <CellNumber
                    label={`${name} ${key}`}
                    value={l[key]}
                    min={0}
                    onChange={(v) => setLayer(l.id, { [key]: v })}
                  />
                  <label class="check">
                    <input
                      type="checkbox"
                      checked={l[fitted]}
                      onChange={(e) => setLayer(l.id, { [fitted]: e.currentTarget.checked })}
                    />
                    fit<span class="visually-hidden"> {`${name} ${key}`}</span>
                  </label>
                </div>
              );
              return (
                <tr key={l.id}>
                  <td>{name}</td>
                  <td>
                    <input
                      type="text"
                      class="formula-input"
                      aria-label={`${name} formula`}
                      placeholder="TiO2"
                      value={l.formula}
                      onInput={(e) => setLayer(l.id, { formula: e.currentTarget.value })}
                    />
                  </td>
                  <td>{cell('density', 'fitDensity')}</td>
                  <td>{last ? 'thick' : cell('thickness', 'fitThickness')}</td>
                  <td>{cell('roughness', 'fitRoughness')}</td>
                  <td>
                    {!last && xrr.layers.length > 1 && (
                      <button
                        type="button"
                        class="btn btn-quiet"
                        onClick={() => set({ layers: xrr.layers.filter((x) => x.id !== l.id) })}
                      >
                        Remove<span class="visually-hidden"> {name}</span>
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div class="upload-actions">
        <button
          type="button"
          class="btn btn-quiet"
          disabled={xrr.layers.length >= MAX_LAYERS}
          onClick={() => set({ layers: [...xrr.layers, newLayer(crypto.randomUUID())] })}
        >
          Add a layer above the substrate
        </button>
      </div>
      <p class="field-hint">
        Start with one layer. Add another only when the simplest model does not fit and you know of
        a reason, for example an oxide. Write formulas with whole numbers (Si4Ge, not Si0.8Ge0.2).
        Fitted densities may move from 0.6 to 1.25 times the typed value, thicknesses from 0.4 to
        1.8 times, roughness up to 3 nm or three times the typed value.
      </p>
      <details>
        <summary>Range, beam and sample</summary>
        <div class="radiation-fields narrow-fields">
          <NumberInput
            label="Fit from 2θ (°)"
            value={fromDeg}
            min={0}
            onChange={(v) => set({ fromDeg: v })}
          />
          <NumberInput label="to (°)" value={toDeg} min={0} onChange={(v) => set({ toDeg: v })} />
          <NumberInput
            label="Beam width (mm)"
            value={xrr.beamWidth}
            min={0}
            onChange={(v) => set({ beamWidth: v })}
          />
          <NumberInput
            label="Sample length (mm)"
            value={xrr.sampleLength}
            min={0}
            onChange={(v) => set({ sampleLength: v })}
          />
          <NumberInput
            label="Resolution, FWHM in 2θ (°)"
            value={xrr.resolution}
            min={0}
            max={0.5}
            onChange={(v) => set({ resolution: v })}
          />
        </div>
        <p class="field-hint">
          An empty start means the top of the plateau. At very low angles the beam is wider than the
          sample seen from the source; give beam width and sample length to correct for that.
        </p>
      </details>
      {!model.ok && (
        <p class="message is-warning">
          <strong>Still needed:</strong> {model.error}
        </p>
      )}
      <JobStatus
        label={fit ? 'Fit again' : 'Fit the layer model'}
        busyLabel="Trying layer models…"
        progress={job.progress}
        failed={job.failed}
        disabled={!model.ok}
        onStart={start}
        onStop={job.stop}
      />
      {fit && (
        <p class="message is-info" role="status">
          Fitted. The mean difference is {fit.rms.toFixed(3)} in log₁₀ (intensity), about{' '}
          {(100 * (10 ** fit.rms - 1)).toFixed(0)} %, counting noise included. Press Next for the
          values.
        </p>
      )}
      <XrrPlot {...context} />
    </>
  );
}
