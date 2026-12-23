import { useState } from 'preact/hooks';
import type { Point } from '../../core/particles/geometry';
import type { Vec2 } from '../../core/saed/spotLattice';
import { DEFAULT_SPOT_SEARCH } from '../../core/saed/spots';
import { HelpTip } from '../../ui/HelpTip';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import { NumberInput } from '../xrd/NumberInput';
import { spotDataOf, type SaedData, type SpotData } from './data';
import { ImageGate } from './ImageGate';
import { PatternViewer } from './PatternViewer';
import {
  addSpotPatch,
  clickReach,
  removeSpotPatch,
  spotDistance,
  spotNear,
  spotSettingsOf,
  useSpots,
} from './spotAnalysis';
import { SpotGoTo } from './SpotGoTo';
import { SpotOverlay } from './SpotOverlay';

/** Wizard step 3 of the spot analysis: the spots and the lattice they form. */
export function SpotsStep(context: StepContext<SaedData>) {
  return (
    <div class="particle-step saed-step">
      <ImageGate data={context.data}>
        {(image) => <SpotsView {...context} image={image} />}
      </ImageGate>
    </div>
  );
}

type SpotTool = 'look' | 'add' | 'remove';

const SPOT_TOOLS: { tool: SpotTool; label: string; hint: string }[] = [
  {
    tool: 'look',
    label: 'Just look',
    hint: 'Drag to move the image; zoom with the Zoom in button or Ctrl + scroll. Clicks do nothing.',
  },
  {
    tool: 'add',
    label: 'Add a spot',
    hint: 'Click a spot that has no circle. The mark snaps to the middle of the spot.',
  },
  {
    tool: 'remove',
    label: 'Remove a spot',
    hint: 'Click a circle that is not on a real spot of this crystal.',
  },
];

/** Detection presets: smallest signal-to-noise and height (% of the brightest). */
const SENSITIVITY = {
  fewer: { minSnr: 20, minHeightPercent: 5, label: 'Fewer spots (only clear ones)' },
  normal: { ...DEFAULT_SPOT_SEARCH, label: 'Normal' },
  more: { minSnr: 5, minHeightPercent: 0.3, label: 'More spots (faint ones too)' },
} as const;
type Sensitivity = keyof typeof SENSITIVITY;
const LEVELS = Object.keys(SENSITIVITY) as Sensitivity[];

/** More spots than this are marked without their numbers, which would cover the pattern. */
const MAX_NUMBERED = 80;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function SpotsView({ data, update, image }: StepContext<SaedData> & { image: DecodedImage }) {
  const [tool, setTool] = useState<SpotTool>('look');
  const [at, setAt] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const analysis = useSpots(image, data);
  const { search, spots, lattice, scale } = analysis;
  const kept = spotDataOf(data);
  const settings = spotSettingsOf(data);
  const setSpots = (patch: Partial<SpotData>) => update({ spots: { ...kept, ...patch } });
  const setSearch = (patch: SpotData['settings']) =>
    setSpots({ settings: { ...kept.settings, ...patch } });

  if (!data.centre || !search)
    return (
      <div class="message">
        <p>The centre is not set yet.</p>
        <SpotGoTo to="centre" />
      </div>
    );

  const centre = lattice?.centre ?? data.centre;
  const pick = (p: Point) => {
    if (tool === 'add') update(addSpotPatch(image, data, p));
    if (tool === 'remove') {
      const hit = spotNear(spots, p, clickReach(image));
      if (hit) update(removeSpotPatch(image, data, hit));
    }
  };
  const sensitivity =
    LEVELS.find(
      (key) =>
        SENSITIVITY[key].minSnr === settings.minSnr &&
        SENSITIVITY[key].minHeightPercent === settings.minHeightPercent,
    ) ?? 'custom';
  const edits = kept.added.length + kept.removed.length;
  const end = (v: Vec2, label: string) => ({ x: centre.x + v[0], y: centre.y - v[1], label });
  /** A length in pixels, with its spacing when the pattern is calibrated. */
  const length = (r: number) =>
    `${r.toFixed(2)} px${scale ? ` (d = ${(1 / scale.toG(r)).toFixed(3)} Å)` : ''}`;
  const outside = lattice ? spots.length - lattice.explained : 0;

  return (
    <>
      <p class="field-hint saed-lead">
        Each circle marks a spot that was found. Blue spots lie on one lattice; orange ones do not.
        Check that the spots of your crystal are marked, then choose what a click does:
      </p>
      <div class="tool-buttons" role="group" aria-label="What a click does">
        {SPOT_TOOLS.map((t) => (
          <button
            key={t.tool}
            type="button"
            class="btn"
            aria-pressed={tool === t.tool}
            onClick={() => setTool(t.tool)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p class="field-hint" role="status">
        {SPOT_TOOLS.find((t) => t.tool === tool)?.hint}
      </p>

      <PatternViewer
        data={data}
        update={update}
        image={image}
        tool={tool === 'look' ? 'pan' : 'select'}
        onPick={pick}
        label="Diffraction pattern with the spots found"
        overlay={(s, zoom) => (
          <SpotOverlay
            s={s}
            zoom={zoom}
            centre={centre}
            spots={spots.map((p, i) => ({
              x: p.x,
              y: p.y,
              radius: p.fwhm,
              kind: lattice && !lattice.spots[i] ? ('outside' as const) : ('found' as const),
              ...(spots.length <= MAX_NUMBERED && { label: String(p.n) }),
            }))}
            basis={lattice && [end(lattice.a, 'g1'), end(lattice.b, 'g2')]}
          />
        )}
      />

      <section class="process-step is-on" aria-labelledby="spot-detect-title">
        <h3 id="spot-detect-title" class="process-step-title">
          Spot detection
        </h3>
        <div class="radiation-fields">
          <label class="inline-field">
            Find
            <select
              value={sensitivity}
              onChange={(e) => {
                const key = e.currentTarget.value;
                if (key === 'custom') return;
                const { minSnr, minHeightPercent } = SENSITIVITY[key as Sensitivity];
                setSearch({ minSnr, minHeightPercent });
              }}
            >
              {LEVELS.map((key) => (
                <option key={key} value={key}>
                  {SENSITIVITY[key].label}
                </option>
              ))}
              {sensitivity === 'custom' && <option value="custom">Custom (see below)</option>}
            </select>
          </label>
          {edits > 0 && (
            <button
              type="button"
              class="btn btn-quiet"
              onClick={() => setSpots({ added: [], removed: [] })}
            >
              Undo all spot edits
            </button>
          )}
        </div>
      </section>

      <section class="process-step is-on" aria-labelledby="lattice-title">
        <h3 id="lattice-title" class="process-step-title">
          Lattice{' '}
          <HelpTip term="lattice of spots">
            <p>
              The spots of one crystal form a net: every spot is a whole number of steps g1 and g2
              from the direct beam. The two shortest steps, the angle between them and the position
              of the direct beam are fitted to all the spots together. Spots off the net can come
              from a second crystal, a twin or noise; they are left out of the indexing.
            </p>
          </HelpTip>
        </h3>
        {lattice ? (
          <>
            <p>
              {lattice.explained} of {plural(spots.length, 'spot')} lie on one lattice, within{' '}
              {lattice.rms.toFixed(2)} pixels of it (root mean square).
            </p>
            <dl class="summary-grid">
              <div>
                <dt>|g1|</dt>
                <dd>{length(lattice.lengthA)}</dd>
              </div>
              <div>
                <dt>|g2|</dt>
                <dd>{length(lattice.lengthB)}</dd>
              </div>
              <div>
                <dt>|g2| / |g1|</dt>
                <dd>{(lattice.lengthB / lattice.lengthA).toFixed(4)}</dd>
              </div>
              <div>
                <dt>Angle between them</dt>
                <dd>{lattice.angle.toFixed(2)}°</dd>
              </div>
            </dl>
            <p class="field-hint">
              The lattice puts the direct beam at ({lattice.centre.x.toFixed(2)},{' '}
              {lattice.centre.y.toFixed(2)}), {lattice.shift.toFixed(2)} pixels from the centre set
              in the Centre step. This finer position is used from here on.
            </p>
            {outside > lattice.explained / 2 && (
              <p class="message is-warning">
                <strong>Check:</strong> {plural(outside, 'spot')} do not lie on the lattice. The
                pattern may show several crystals or a twin. Only one lattice is indexed; remove the
                spots of the others to choose which.
              </p>
            )}
          </>
        ) : (
          <p class="message is-warning">
            <strong>Check:</strong> no lattice fits these spots. At least a few spots in two
            directions around the direct beam are needed. Check the centre in the Centre step,
            choose "More spots", or add spots by clicking them. For a pattern of rings, choose Rings
            at the top.
          </p>
        )}
      </section>

      <section class="process-step is-on" aria-labelledby="spots-title">
        <h3 id="spots-title" class="process-step-title">
          Spots ({spots.length})
        </h3>
        {spots.length > 0 && (
          <div
            class="table-scroll saed-spot-scroll"
            role="region"
            tabIndex={0}
            aria-label="Table of spots"
          >
            <table class="peak-table saed-table">
              <thead>
                <tr>
                  <th scope="col">Spot</th>
                  <th scope="col" class="is-number">
                    x (px)
                  </th>
                  <th scope="col" class="is-number">
                    y (px)
                  </th>
                  <th scope="col" class="is-number">
                    Distance (px)
                  </th>
                  {scale && (
                    <th scope="col" class="is-number">
                      d (Å)
                    </th>
                  )}
                  <th scope="col" class="is-number">
                    Intensity
                  </th>
                  <th scope="col">On the lattice</th>
                  <th scope="col">How</th>
                  <th scope="col">
                    <span class="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {spots.map((p, i) => {
                  const r = spotDistance(analysis, data, p);
                  return (
                    <tr key={`${p.x} ${p.y}`}>
                      <td>{p.n}</td>
                      <td class="is-number">{p.x.toFixed(2)}</td>
                      <td class="is-number">{p.y.toFixed(2)}</td>
                      <td class="is-number">{r.toFixed(2)}</td>
                      {scale && <td class="is-number">{(1 / scale.toG(r)).toFixed(3)}</td>}
                      <td class="is-number">{Math.round(p.intensity)}</td>
                      <td>{lattice?.spots[i] ? 'yes' : 'no'}</td>
                      <td>{p.source === 'found' ? 'found' : 'added by hand'}</td>
                      <td class="saed-row-actions">
                        <button
                          type="button"
                          class="btn btn-quiet"
                          aria-label={`Remove spot ${p.n}`}
                          onClick={() => update(removeSpotPatch(image, data, p))}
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
        <p class="field-hint">
          Distances are from the direct beam. The intensity is the sum of the grey levels of a spot
          above its background; it is only a guide, because bright spots are often saturated.
        </p>
        {kept.removed.length > 0 && (
          <button type="button" class="btn btn-quiet" onClick={() => setSpots({ removed: [] })}>
            Bring back {plural(kept.removed.length, 'removed spot')}
          </button>
        )}
      </section>

      <details class="advanced">
        <summary>More settings</summary>
        <section class="process-step is-on" aria-labelledby="spot-search-title">
          <h3 id="spot-search-title" class="process-step-title">
            Spot search{' '}
            <HelpTip term="spot search">
              <p>
                The image is smoothed slightly and everything broader than the largest spot is
                removed (a white top-hat filter), which takes away the glow around the direct beam.
                A spot is a local maximum that stands above the noise at its distance from the
                centre. Its position is the intensity-weighted middle of the pixels above half its
                height. Streaks, single hot pixels, scale bars, labels and the beam stop are left
                out.
              </p>
            </HelpTip>
          </h3>
          <div class="radiation-fields">
            <NumberInput
              label="Largest spot (pixels)"
              value={Math.round(settings.window ?? search.window / image.workScale)}
              min={3}
              onChange={(window) => setSearch({ window })}
            />
            <NumberInput
              label="Ignore spots inside (pixels)"
              value={Math.round(settings.innerRadius ?? search.innerRadius / image.workScale)}
              min={-1}
              onChange={(innerRadius) => setSearch({ innerRadius })}
            />
            <NumberInput
              label="Smallest signal-to-noise"
              value={settings.minSnr}
              min={0}
              onChange={(v) => v !== null && setSearch({ minSnr: v })}
            />
            <NumberInput
              label="Smallest height (% of the brightest)"
              value={settings.minHeightPercent}
              min={-1}
              max={100}
              onChange={(v) => v !== null && setSearch({ minHeightPercent: v })}
            />
          </div>
          <label class="check">
            <input
              type="checkbox"
              checked={settings.maskAnnotations}
              onChange={(e) => setSearch({ maskAnnotations: e.currentTarget.checked })}
            />{' '}
            Leave out scale bars and labels
          </label>
          <div class="radiation-fields">
            <NumberInput
              label="Add a spot at x (pixels)"
              value={at.x}
              min={-1}
              max={image.width}
              onChange={(x) => setAt({ ...at, x })}
            />
            <NumberInput
              label="and y (pixels)"
              value={at.y}
              min={-1}
              max={image.height}
              onChange={(y) => setAt({ ...at, y })}
            />
            <button
              type="button"
              class="btn"
              disabled={at.x === null || at.y === null}
              onClick={() =>
                at.x !== null &&
                at.y !== null &&
                update(addSpotPatch(image, data, { x: at.x, y: at.y }))
              }
            >
              Add this spot
            </button>
          </div>
          <button
            type="button"
            class="btn btn-quiet"
            onClick={() => setSpots({ settings: {}, added: [], removed: [] })}
          >
            Reset all settings and spot edits
          </button>
        </section>
      </details>
    </>
  );
}
