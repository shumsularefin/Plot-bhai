import { useState } from 'preact/hooks';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import { ImageViewer } from '../particles/ImageViewer';
import { NumberInput } from '../xrd/NumberInput';
import { useRings, type Ring } from './analysis';
import { DEFAULT_PROFILE, haloWindowOf, innerRadiusOf, type SaedData } from './data';
import { ImageGate } from './ImageGate';
import { RingOverlay } from './overlay';
import { SaedPlot } from './SaedPlot';

/** Wizard step 3: radial profile and its rings. */
export function RingsStep(context: StepContext<SaedData>) {
  return (
    <div class="particle-step saed-step">
      <ImageGate data={context.data}>
        {(image) => <RingsView {...context} image={image} />}
      </ImageGate>
    </div>
  );
}

const fmt = (v: number, digits = 1) => v.toFixed(digits);

function RingsView({ data, update, image }: StepContext<SaedData> & { image: DecodedImage }) {
  const [withBackground, setWithBackground] = useState(false);
  const { profile, rings, scale } = useRings(image, data);
  const settings = data.profile;
  const setProfile = (patch: Partial<SaedData['profile']>) =>
    update({ profile: { ...settings, ...patch } });

  if (!data.centre) return <p>The centre is not set yet. Go back to step 2 to find it.</p>;

  const removeRing = (ring: Ring) =>
    ring.source === 'added'
      ? update({
          addedRings: data.addedRings.filter(
            (r) => Math.abs(r - ring.radius) > Math.max(1.5, 2 * settings.binWidth),
          ),
        })
      : update({ removedRings: [...data.removedRings, ring.radius] });

  return (
    <>
      <ImageViewer
        image={image}
        tool="pan"
        label="Diffraction pattern with the rings found"
        overlay={(s, zoom) => (
          <RingOverlay
            s={s}
            zoom={zoom}
            centre={data.centre}
            rings={rings.map((r) => ({
              radius: r.radius,
              kind: 'measured' as const,
              label: String(r.n),
            }))}
          />
        )}
      />

      <section class="process-step is-on" aria-labelledby="profile-title">
        <h3 id="profile-title" class="process-step-title">
          Radial profile{' '}
          <HelpTip term="radial profile">
            <p>
              The grey levels averaged around circles about the centre, from the centre outwards: a
              ring of the pattern becomes a peak. A smooth background (the tail of the direct beam
              and inelastic scattering) is estimated under the peaks with the SNIP filter and
              subtracted. Peaks are then found as in the XRD tool, and the radius of each ring is
              the centre of a Gaussian fitted to the top half of its peak.
            </p>
          </HelpTip>
        </h3>
        <div class="radiation-fields">
          <label class="inline-field">
            Average around each circle
            <select
              value={settings.statistic}
              onChange={(e) =>
                setProfile({ statistic: e.currentTarget.value as SaedData['profile']['statistic'] })
              }
            >
              <option value="mean">Mean (less noise)</option>
              <option value="median">Median (ignores spots and the beam stop)</option>
            </select>
          </label>
          <NumberInput
            label="Bin width (pixels)"
            value={settings.binWidth}
            min={0}
            max={20}
            onChange={(v) => v !== null && setProfile({ binWidth: v })}
          />
          <NumberInput
            label="Background width (pixels)"
            value={settings.backgroundWidth}
            min={0}
            onChange={(v) => v !== null && setProfile({ backgroundWidth: v })}
            help={
              <HelpTip term="background width">
                <p>
                  About the full width of the broadest ring. Too small and the background cuts into
                  broad rings; too large and it does not follow the fall of the direct beam.
                </p>
              </HelpTip>
            }
          />
        </div>
        <div class="radiation-fields">
          <NumberInput
            label="Ignore rings inside (pixels)"
            value={innerRadiusOf(data)}
            min={-1}
            onChange={(v) => setProfile({ innerRadius: v })}
          />
          <NumberInput
            label="Smallest ring height (% of range)"
            value={settings.prominencePercent}
            min={0}
            max={100}
            onChange={(v) => v !== null && setProfile({ prominencePercent: v })}
          />
          <NumberInput
            label="Smallest signal-to-noise"
            value={settings.minSnr}
            min={-1}
            onChange={(v) => v !== null && setProfile({ minSnr: v })}
          />
          <button
            type="button"
            class="btn btn-quiet"
            onClick={() => update({ profile: DEFAULT_PROFILE, addedRings: [], removedRings: [] })}
          >
            Reset
          </button>
        </div>
        <div class="radiation-fields">
          <label class="check">
            <input
              type="checkbox"
              checked={settings.removeHalo ?? true}
              onChange={(e) => setProfile({ removeHalo: e.currentTarget.checked })}
            />{' '}
            Remove the diffuse halo
          </label>
          {(settings.removeHalo ?? true) && (
            <NumberInput
              label="Halo window (pixels)"
              value={Math.round(haloWindowOf(data))}
              min={3}
              onChange={(v) => setProfile({ haloWindow: v })}
              help={
                <HelpTip term="halo removal">
                  <p>
                    Spotty rings from nanoparticles sit on a broad glow around the direct beam.
                    Before the profile is taken, everything broader than this window is removed (a
                    white top-hat filter), keeping the spots and sharp rings. Make the window larger
                    than the biggest spot and narrower than the gap between rings. Turn it off for
                    smooth, continuous rings that are wider than the window.
                  </p>
                </HelpTip>
              }
            />
          )}
          <label class="check">
            <input
              type="checkbox"
              checked={settings.maskAnnotations ?? true}
              onChange={(e) => setProfile({ maskAnnotations: e.currentTarget.checked })}
            />{' '}
            Leave out scale bars and labels
          </label>
        </div>
        <label class="check">
          <input
            type="checkbox"
            checked={withBackground}
            onChange={(e) => setWithBackground(e.currentTarget.checked)}
          />{' '}
          Show the profile with its background
        </label>
      </section>

      {!profile ? (
        <p class="message is-warning">
          <strong>Check:</strong> there is no profile outside the inner radius. Lower "Ignore rings
          inside", or check the centre in step 2.
        </p>
      ) : (
        <SaedPlot
          data={data}
          update={update}
          profile={profile}
          rings={rings}
          scale={scale}
          withBackground={withBackground}
          onPlotClick={(radius) => update({ addedRings: [...data.addedRings, radius] })}
          hint="Click a peak that was missed to add it as a ring."
          exportName={`${data.image?.name ?? 'saed'}-radial-profile`}
        />
      )}

      <section class="process-step is-on" aria-labelledby="rings-title">
        <h3 id="rings-title" class="process-step-title">
          Rings ({rings.length})
        </h3>
        {rings.length === 0 ? (
          <p class="field-hint">
            No rings found. Lower the smallest ring height or signal-to-noise, check the centre, or
            click the peaks on the plot.
          </p>
        ) : (
          <div class="table-scroll">
            <table class="peak-table saed-table">
              <thead>
                <tr>
                  <th scope="col">Ring</th>
                  <th scope="col" class="is-number">
                    Radius (px)
                  </th>
                  <th scope="col" class="is-number">
                    FWHM (px)
                  </th>
                  <th scope="col" class="is-number">
                    Height
                  </th>
                  {scale && (
                    <>
                      <th scope="col" class="is-number">
                        g (1/nm)
                      </th>
                      <th scope="col" class="is-number">
                        d (Å)
                      </th>
                    </>
                  )}
                  <th scope="col">Found</th>
                  <th scope="col">
                    <span class="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rings.map((ring) => (
                  <tr key={`${ring.n}-${ring.radius}`}>
                    <td>{ring.n}</td>
                    <td class="is-number">{fmt(ring.radius, 2)}</td>
                    <td class="is-number">{ring.fwhm === null ? '–' : fmt(ring.fwhm)}</td>
                    <td class="is-number">{fmt(ring.height)}</td>
                    {scale && (
                      <>
                        <td class="is-number">{(scale.toG(ring.radius) * 10).toFixed(3)}</td>
                        <td class="is-number">{(1 / scale.toG(ring.radius)).toFixed(4)}</td>
                      </>
                    )}
                    <td>{ring.source === 'auto' ? 'automatically' : 'by hand'}</td>
                    <td>
                      <button
                        type="button"
                        class="btn btn-quiet"
                        aria-label={`Remove ring ${ring.n}`}
                        onClick={() => removeRing(ring)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.removedRings.length > 0 && (
          <button type="button" class="btn btn-quiet" onClick={() => update({ removedRings: [] })}>
            Bring back the {data.removedRings.length} removed ring
            {data.removedRings.length === 1 ? '' : 's'}
          </button>
        )}
        {!scale && (
          <p class="field-hint">
            The next step turns the radii into d-spacings. If the pattern is of a known standard
            (for example gold), you can calibrate with one of these rings there.
          </p>
        )}
      </section>
    </>
  );
}
