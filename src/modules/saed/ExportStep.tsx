import { useMemo, useState } from 'preact/hooks';
import { saedMethodsText } from '../../core/saed/methods';
import { ringLattice } from '../../core/saed/phases';
import { formatHkl } from '../../core/xrd/reference/hkl';
import { phaseReference } from '../../core/xrd/reference/source';
import { SessionSection } from '../../ui/SessionSection';
import { downloadBlob, fileStem } from '../../ui/plot/export';
import { SOFTWARE } from '../../ui/software';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import { downloadCsv } from '../xrd/csv';
import { ringPoint } from '../../core/saed/ellipse';
import { displaySource } from '../particles/display';
import {
  beamStopLeftOut,
  effectiveCalibration,
  pixelSizeFromFile,
  ringSpacings,
  useRings,
  type Ring,
} from './analysis';
import { haloWindowOf, type SaedData } from './data';
import { ImageGate } from './ImageGate';
import { useCandidates } from './PhasesStep';
import { labelPlacement } from './overlay';
import { SaedPlot } from './SaedPlot';
import { SAED_SESSION_HINT, saedSession } from './session';

/** Wizard step 6: tables, figure, labelled image and methods text. */
export function ExportStep(context: StepContext<SaedData>) {
  return (
    <div class="particle-step saed-step">
      <ImageGate data={context.data}>
        {(image) => <ExportView {...context} image={image} />}
      </ImageGate>
    </div>
  );
}

/**
 * The pattern with the centre and the numbered rings drawn on it, as PNG (working copy size), in
 * the brightness chosen for the screen.
 */
async function labelledImage(
  image: DecodedImage,
  { distortion, display }: Pick<SaedData, 'distortion' | 'display'>,
  centre: { x: number; y: number },
  rings: readonly Ring[],
  labels: readonly string[],
): Promise<Blob> {
  const source = image.source as { width: number; height: number };
  const { width, height } = source;
  const k = width / image.width;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A canvas is not available in this browser.');
  ctx.drawImage(displaySource(image, display ?? 'normal'), 0, 0, width, height);
  const unit = Math.max(1, Math.max(width, height) / 1000);
  ctx.font = `${Math.round(13 * unit)}px sans-serif`;
  ctx.textBaseline = 'bottom';
  const stretch = Math.sqrt(distortion?.ratio ?? 1);
  rings.forEach((ring, i) => {
    ctx.beginPath();
    ctx.ellipse(
      centre.x * k,
      centre.y * k,
      ring.radius * k * stretch,
      (ring.radius * k) / stretch,
      (-(distortion?.azimuth ?? 0) * Math.PI) / 180,
      0,
      2 * Math.PI,
    );
    ctx.lineWidth = 3 * unit;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.stroke();
    ctx.lineWidth = 1.4 * unit;
    ctx.strokeStyle = '#3d8bfd';
    ctx.stroke();
    const { angle, left } = labelPlacement(i);
    ctx.textAlign = left ? 'right' : 'left';
    const at = ringPoint(distortion, ring.radius, angle);
    const x = (centre.x + at.x) * k;
    const y = (centre.y + at.y) * k;
    ctx.lineWidth = 3 * unit;
    ctx.strokeStyle = '#000000';
    ctx.fillStyle = '#ffff00';
    ctx.strokeText(labels[i] ?? '', x, y);
    ctx.fillText(labels[i] ?? '', x, y);
  });
  ctx.strokeStyle = '#ff3b3b';
  ctx.lineWidth = 2 * unit;
  ctx.beginPath();
  ctx.moveTo(centre.x * k - 10 * unit, centre.y * k);
  ctx.lineTo(centre.x * k + 10 * unit, centre.y * k);
  ctx.moveTo(centre.x * k, centre.y * k - 10 * unit);
  ctx.lineTo(centre.x * k, centre.y * k + 10 * unit);
  ctx.stroke();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The image is too large for this browser.');
  return blob;
}

function ExportView({ data, update, image }: StepContext<SaedData> & { image: DecodedImage }) {
  const [copied, setCopied] = useState<string | null>(null);
  const { profile, rings, scale } = useRings(image, data);
  const spacings = useMemo(() => ringSpacings(rings, scale), [rings, scale]);
  const { shown } = useCandidates(data, spacings);
  const name = data.image?.name.replace(/\.[^.]+$/, '') ?? 'saed';

  const methods = useMemo(() => {
    if (!data.centre || !spacings) return null;
    return saedMethodsText({
      software: SOFTWARE,
      synthetic: data.image?.synthetic ?? false,
      centre: { ...data.centre, points: data.ringPoints.length },
      statistic: data.profile.statistic,
      binWidth: data.profile.binWidth,
      backgroundWidth: data.profile.backgroundWidth,
      haloWindow: (data.profile.removeHalo ?? true) ? haloWindowOf(data) : null,
      annotationsMasked: data.profile.maskAnnotations ?? true,
      beamStopMasked: beamStopLeftOut(image, data),
      distortion: data.distortion ?? null,
      calibration: effectiveCalibration(data),
      calibrationFromFile: pixelSizeFromFile(data),
      correction: data.calibrationCorrection ?? null,
      spacings,
      addedByHand: rings.filter((r) => r.source === 'added').length,
      tolerancePercent: data.tolerancePercent,
      phases: shown.map((c) => {
        const lattice = ringLattice(c.phase, spacings, c.match);
        return {
          name: c.phase.name,
          formula: c.phase.formula,
          source: phaseReference(c.phase),
          explained: c.match.rings.filter((r) => r.lines.length > 0).length,
          total: spacings.length,
          fromStructure: c.fromStructure,
          cell: lattice.ok
            ? lattice.fit.edges
                .map(
                  (e) =>
                    `${e.name} = ${e.a.value.toFixed(4)}${Number.isNaN(e.a.sigma) ? '' : `(${Math.round(e.a.sigma * 1e4)})`} Å`,
                )
                .join(', ')
            : null,
        };
      }),
    });
  }, [data, image, spacings, rings, shown]);

  if (!data.centre || !profile)
    return <p>No radial profile yet. Set the centre in step 2 and check the rings in step 3.</p>;

  const corrected = data.distortion
    ? `; corrected for an elliptical distortion of ratio ${data.distortion.ratio.toFixed(5)}, long axis at ${data.distortion.azimuth.toFixed(2)} degrees anticlockwise from horizontal`
    : '';

  const downloadRings = () =>
    downloadCsv(
      `${name}-rings`,
      `SAED rings of ${data.image?.name ?? 'the pattern'}; radius in pixels of the original image${scale ? '' : '; not calibrated'}${corrected}`,
      rings.map((ring, i) => ({ ring, d: spacings?.[i] ?? null, i })),
      [
        { header: 'ring', value: (r) => r.ring.n },
        { header: 'radius_px', value: (r) => r.ring.radius.toFixed(3) },
        { header: 'fwhm_px', value: (r) => (r.ring.fwhm === null ? '' : r.ring.fwhm.toFixed(3)) },
        { header: 'height', value: (r) => r.ring.height.toFixed(2) },
        { header: 'g_inv_nm', value: (r) => (r.d === null ? '' : (10 / r.d).toFixed(5)) },
        { header: 'd_A', value: (r) => (r.d === null ? '' : r.d.toFixed(5)) },
        { header: 'source', value: (r) => r.ring.source },
        ...shown.map((c) => ({
          header: `${c.phase.name} (hkl); d_A; delta_percent`,
          value: (r: { i: number }) =>
            (c.match.rings[r.i]?.lines ?? [])
              .map(
                (m) =>
                  `${formatHkl(m.line.hkl)}; ${m.line.d.toFixed(5)}; ${m.differencePercent.toFixed(3)}`,
              )
              .join(' | '),
        })),
      ],
    );

  const downloadProfile = () =>
    downloadCsv(
      `${name}-radial-profile`,
      `Radial profile of ${data.image?.name ?? 'the pattern'} about (${data.centre?.x.toFixed(2)}, ${data.centre?.y.toFixed(2)}) px; ${data.profile.statistic} grey level${corrected}`,
      Array.from(profile.r, (_, i) => i),
      [
        { header: 'radius_px', value: (i) => (profile.r[i] as number).toFixed(3) },
        ...(scale
          ? [
              {
                header: 'g_inv_nm',
                value: (i: number) => (scale.toG(profile.r[i] as number) * 10).toFixed(5),
              },
            ]
          : []),
        { header: 'intensity', value: (i) => (profile.value[i] as number).toFixed(3) },
        { header: 'background', value: (i) => (profile.background[i] as number).toFixed(3) },
        { header: 'net', value: (i) => (profile.net[i] as number).toFixed(3) },
      ],
    );

  const downloadImage = async () => {
    const labels = rings.map((r, i) =>
      spacings ? `${r.n}: ${(spacings[i] as number).toFixed(3)} Å` : String(r.n),
    );
    const centre = data.centre;
    if (!centre) return;
    downloadBlob(
      await labelledImage(image, data, centre, rings, labels),
      `${fileStem(name)}-rings.png`,
    );
  };

  const copy = async () => {
    if (!methods) return;
    try {
      await navigator.clipboard.writeText(methods);
      setCopied('Copied.');
    } catch {
      setCopied('Copying was blocked; select the text and copy it instead.');
    }
  };

  return (
    <>
      <SaedPlot
        data={data}
        update={update}
        profile={profile}
        rings={rings}
        scale={scale}
        candidates={shown}
        labelBy={scale ? 'd' : 'number'}
        exportName={`${name}-saed`}
      />

      <section class="material-section" aria-labelledby="saed-downloads">
        <h3 id="saed-downloads" class="export-title">
          Tables and image
        </h3>
        <div class="radiation-fields">
          <button type="button" class="btn" onClick={downloadRings} disabled={rings.length === 0}>
            Rings (CSV)
          </button>
          <button type="button" class="btn" onClick={downloadProfile}>
            Radial profile (CSV)
          </button>
          <button type="button" class="btn" onClick={() => void downloadImage()}>
            Pattern with the rings (PNG)
          </button>
        </div>
        {data.display !== undefined && data.display !== 'normal' && (
          <p class="field-hint">
            The picture is drawn as on screen ({data.display}), so its grey levels are not
            proportional to the intensity.
          </p>
        )}
      </section>

      <section class="material-section" aria-labelledby="saed-methods">
        <h3 id="saed-methods" class="export-title">
          Methods text
        </h3>
        {methods ? (
          <>
            <textarea class="methods-text" readOnly rows={8} value={methods} />
            <div class="radiation-fields">
              <button type="button" class="btn" onClick={() => void copy()}>
                Copy the methods text
              </button>
              <span role="status" class="field-hint">
                {copied}
              </span>
            </div>
          </>
        ) : (
          <p class="field-hint">Calibrate the pattern (step 4) to get a methods text.</p>
        )}
      </section>

      <SessionSection
        codec={saedSession}
        data={data}
        update={update}
        step={5}
        stem={name}
        hint={SAED_SESSION_HINT}
      />
    </>
  );
}
