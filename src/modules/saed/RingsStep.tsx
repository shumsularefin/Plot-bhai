import { useState } from 'preact/hooks';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import { NumberInput } from '../xrd/NumberInput';
import { roundRadius } from '../../core/saed/ellipse';
import { distortionPatch, useRings, type Ring } from './analysis';
import { DistortionSection } from './DistortionSection';
import {
  addRingPatch,
  moveRingPatch,
  nearestRing,
  removeRingPatch,
  resetRingsPatch,
} from './ringEdits';
import { DEFAULT_PROFILE, haloWindowOf, innerRadiusOf, type SaedData } from './data';
import { ImageGate } from './ImageGate';
import { RingOverlay } from './overlay';
import { PatternViewer } from './PatternViewer';
import { SaedPlot } from './SaedPlot';
import { GoTo } from './GoTo';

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

type RingTool = 'select' | 'add' | 'remove';

const RING_TOOLS: { tool: RingTool; label: string; hint: string }[] = [
  {
    tool: 'select',
    label: 'Select a ring',
    hint: 'Click a ring on the image or a peak on the plot to select it, then move or remove it below.',
  },
  {
    tool: 'add',
    label: 'Add a ring',
    hint: 'Click on a ring of the pattern (or a peak on the plot) that has no blue circle. The new ring snaps to the nearest peak of the profile.',
  },
  {
    tool: 'remove',
    label: 'Remove a ring',
    hint: 'Click a blue circle on the image (or its peak on the plot) that is not on a real ring.',
  },
];

/** Detection presets: smallest ring height (% of range) and signal-to-noise. */
const SENSITIVITY = {
  fewer: { prominencePercent: 4, minSnr: 6, label: 'Fewer rings (only clear ones)' },
  normal: {
    prominencePercent: DEFAULT_PROFILE.prominencePercent,
    minSnr: DEFAULT_PROFILE.minSnr,
    label: 'Normal',
  },
  more: { prominencePercent: 1, minSnr: 2.5, label: 'More rings (faint ones too)' },
} as const;
type Sensitivity = keyof typeof SENSITIVITY;

function sensitivityOf(p: SaedData['profile']): Sensitivity | 'custom' {
  for (const key of Object.keys(SENSITIVITY) as Sensitivity[])
    if (
      SENSITIVITY[key].prominencePercent === p.prominencePercent &&
      SENSITIVITY[key].minSnr === p.minSnr
    )
      return key;
  return 'custom';
}

const SOURCE_TEXT: Record<Ring['source'], string> = {
  auto: 'found',
  added: 'added by click',
  exact: 'placed by hand',
};

function RingsView({ data, update, image }: StepContext<SaedData> & { image: DecodedImage }) {
  const [withBackground, setWithBackground] = useState(false);
  const [ringTool, setRingTool] = useState<RingTool>('select');
  const [selected, setSelected] = useState<number | null>(null);
  const [step, setStep] = useState(0.5);
  const { profile, rings, scale } = useRings(image, data);
  const settings = data.profile;
  const setProfile = (patch: Partial<SaedData['profile']>) =>
    update({ profile: { ...settings, ...patch } });

  if (!data.centre)
    return (
      <div class="message">
        <p>The centre is not set yet.</p>
        <GoTo to="centre" />
      </div>
    );
  const centre = data.centre;

  const selectedRing = selected === null ? null : nearestRing(rings, selected, 0.01);
  const tolerance = Math.max(4, 0.015 * Math.min(image.width, image.height));
  const removeRing = (ring: Ring) => {
    update(removeRingPatch(data, ring));
    if (selectedRing && ring.radius === selectedRing.radius) setSelected(null);
  };
  const moveRing = (ring: Ring, radius: number) => {
    if (!(radius > 0)) return;
    update(moveRingPatch(data, ring, radius));
    setSelected(radius);
  };
  /** What a click at this radius does, with the current tool. */
  const clickAt = (radius: number) => {
    const hit = nearestRing(rings, radius, tolerance);
    if (ringTool === 'add') update(addRingPatch(data, radius));
    else if (ringTool === 'remove') {
      if (hit) removeRing(hit);
    } else setSelected(hit ? hit.radius : null);
  };
  const dOf = (radius: number) => (scale ? `, d = ${(1 / scale.toG(radius)).toFixed(4)} Å` : '');
  const sensitivity = sensitivityOf(settings);
  const edited =
    data.addedRings.length + data.removedRings.length + (data.exactRings ?? []).length > 0;

  return (
    <>
      <p class="field-hint saed-lead">
        The blue circles are the rings found from the profile below. Check that each one sits on a
        ring of the pattern: zoom in (Zoom in button, or Ctrl + scroll) and drag to move the image.
        Then choose what a click does:
      </p>
      <div class="tool-buttons" role="group" aria-label="What a click does">
        {RING_TOOLS.map((t) => (
          <button
            key={t.tool}
            type="button"
            class="btn"
            aria-pressed={ringTool === t.tool}
            onClick={() => setRingTool(t.tool)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p class="field-hint" role="status">
        {RING_TOOLS.find((t) => t.tool === ringTool)?.hint}
      </p>

      <PatternViewer
        data={data}
        update={update}
        image={image}
        tool="select"
        onPick={(p) => clickAt(roundRadius(data.distortion, p.x - centre.x, p.y - centre.y))}
        label="Diffraction pattern with the rings found. Click a ring to select, add or remove it."
        overlay={(s, zoom) => (
          <RingOverlay
            s={s}
            zoom={zoom}
            centre={centre}
            distortion={data.distortion}
            rings={rings.map((r) => ({
              radius: r.radius,
              kind: 'measured' as const,
              label: String(r.n),
              strong: selectedRing !== null && r.radius === selectedRing.radius,
            }))}
          />
        )}
      />

      {selectedRing && (
        <section class="saed-notice saed-selected" aria-labelledby="selected-ring-title">
          <h3 id="selected-ring-title" class="process-step-title">
            Ring {selectedRing.n} selected: radius {fmt(selectedRing.radius, 2)} px
            {dOf(selectedRing.radius)}
          </h3>
          <p class="field-hint">
            Move it until the highlighted circle lies on the middle of the ring all the way round.
          </p>
          <div class="radiation-fields">
            <button
              type="button"
              class="btn"
              onClick={() => moveRing(selectedRing, selectedRing.radius - step)}
            >
              ← Move in
            </button>
            <button
              type="button"
              class="btn"
              onClick={() => moveRing(selectedRing, selectedRing.radius + step)}
            >
              Move out →
            </button>
            <label class="inline-field">
              by
              <select value={String(step)} onChange={(e) => setStep(Number(e.currentTarget.value))}>
                <option value="0.1">0.1 px</option>
                <option value="0.5">0.5 px</option>
                <option value="1">1 px</option>
                <option value="5">5 px</option>
              </select>
            </label>
            <NumberInput
              label="Radius (px)"
              value={Number(selectedRing.radius.toFixed(2))}
              min={0}
              onChange={(v) => v !== null && moveRing(selectedRing, v)}
            />
            <button type="button" class="btn btn-quiet" onClick={() => removeRing(selectedRing)}>
              Remove this ring
            </button>
            <button type="button" class="btn btn-quiet" onClick={() => setSelected(null)}>
              Done
            </button>
          </div>
        </section>
      )}

      <section class="process-step is-on" aria-labelledby="detect-title">
        <h3 id="detect-title" class="process-step-title">
          Ring detection
        </h3>
        <div class="radiation-fields">
          <label class="inline-field">
            Find
            <select
              value={sensitivity}
              onChange={(e) => {
                const key = e.currentTarget.value as Sensitivity | 'custom';
                if (key === 'custom') return;
                const { prominencePercent, minSnr } = SENSITIVITY[key];
                setProfile({ prominencePercent, minSnr });
              }}
            >
              {(Object.keys(SENSITIVITY) as Sensitivity[]).map((key) => (
                <option key={key} value={key}>
                  {SENSITIVITY[key].label}
                </option>
              ))}
              {sensitivity === 'custom' && <option value="custom">Custom (see below)</option>}
            </select>
          </label>
          <label class="check">
            <input
              type="checkbox"
              checked={settings.removeHalo ?? true}
              onChange={(e) => setProfile({ removeHalo: e.currentTarget.checked })}
            />{' '}
            Spotty rings (nanoparticles)
            <HelpTip term="spotty rings">
              <p>
                On for patterns made of many small spots on a glow around the direct beam, as from
                nanoparticles: the glow is removed before the rings are found. Turn it off for
                smooth, continuous rings, for example from a fine-grained film.
              </p>
            </HelpTip>
          </label>
          {edited && (
            <button type="button" class="btn btn-quiet" onClick={() => update(resetRingsPatch)}>
              Undo all ring edits
            </button>
          )}
        </div>
      </section>

      {profile && <DistortionSection data={data} update={update} image={image} />}

      {!profile ? (
        <p class="message is-warning">
          <strong>Check:</strong> there is no profile outside the inner radius. Lower "Ignore rings
          inside" under More settings, or check the centre in the Centre step.
        </p>
      ) : (
        <SaedPlot
          data={data}
          update={update}
          profile={profile}
          rings={rings}
          scale={scale}
          withBackground={withBackground}
          onPlotClick={clickAt}
          hint={
            ringTool === 'add'
              ? 'Click a peak that was missed to add it as a ring.'
              : ringTool === 'remove'
                ? 'Click a numbered peak to remove that ring.'
                : 'Click a numbered peak to select that ring.'
          }
          exportName={`${data.image?.name ?? 'saed'}-radial-profile`}
        />
      )}

      <section class="process-step is-on" aria-labelledby="rings-title">
        <h3 id="rings-title" class="process-step-title">
          Rings ({rings.length})
        </h3>
        {rings.length === 0 ? (
          <p class="field-hint">
            No rings found. Choose "More rings" above, check the centre in the Centre step, or add
            rings by clicking them.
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
                  <th scope="col">How</th>
                  <th scope="col">
                    <span class="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rings.map((ring) => {
                  const isSelected = selectedRing !== null && ring.radius === selectedRing.radius;
                  return (
                    <tr
                      key={`${ring.n}-${ring.radius}`}
                      class={isSelected ? 'is-selected' : undefined}
                    >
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
                      <td>{SOURCE_TEXT[ring.source]}</td>
                      <td class="saed-row-actions">
                        <button
                          type="button"
                          class="btn btn-quiet"
                          aria-label={`Select ring ${ring.n}`}
                          aria-pressed={isSelected}
                          onClick={() => setSelected(isSelected ? null : ring.radius)}
                        >
                          {isSelected ? 'Selected' : 'Select'}
                        </button>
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
                  );
                })}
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

      <details class="advanced">
        <summary>More settings</summary>
        <section class="process-step is-on" aria-labelledby="profile-title">
          <h3 id="profile-title" class="process-step-title">
            Radial profile{' '}
            <HelpTip term="radial profile">
              <p>
                The grey levels averaged around circles about the centre, from the centre outwards:
                a ring of the pattern becomes a peak. A smooth background (the tail of the direct
                beam and inelastic scattering) is estimated under the peaks with the SNIP filter and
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
                  setProfile({
                    statistic: e.currentTarget.value as SaedData['profile']['statistic'],
                  })
                }
              >
                <option value="mean">Mean (less noise)</option>
                <option value="median">Median (ignores spots)</option>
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
                    About the full width of the broadest ring. Too small and the background cuts
                    into broad rings; too large and it does not follow the fall of the direct beam.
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
          </div>
          <div class="radiation-fields">
            {(settings.removeHalo ?? true) && (
              <NumberInput
                label="Halo window (pixels)"
                value={Math.round(haloWindowOf(data))}
                min={3}
                onChange={(v) => setProfile({ haloWindow: v })}
                help={
                  <HelpTip term="halo removal">
                    <p>
                      With "Spotty rings" on, everything broader than this window is removed before
                      the profile is taken (a white top-hat filter), keeping the spots and sharp
                      rings. Make the window larger than the biggest spot and narrower than the gap
                      between rings.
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
            <label class="check">
              <input
                type="checkbox"
                checked={settings.maskBeamStop ?? true}
                onChange={(e) => setProfile({ maskBeamStop: e.currentTarget.checked })}
              />{' '}
              Leave out the beam stop
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={withBackground}
                onChange={(e) => setWithBackground(e.currentTarget.checked)}
              />{' '}
              Show the profile with its background
            </label>
          </div>
          <button
            type="button"
            class="btn btn-quiet"
            onClick={() =>
              update({
                profile: DEFAULT_PROFILE,
                ...resetRingsPatch,
                ...distortionPatch(image, data, null),
              })
            }
          >
            Reset all settings and ring edits
          </button>
        </section>
      </details>
    </>
  );
}
