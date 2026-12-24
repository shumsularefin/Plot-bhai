import { useMemo, useState } from 'preact/hooks';
import { formatAxis, type ZoneSolution } from '../../core/saed/zoneAxis';
import { downloadBlob, fileStem } from '../../ui/plot/export';
import { SessionSection } from '../../ui/SessionSection';
import { stepIndex } from '../../ui/wizard/StepButton';
import type { StepContext } from '../../ui/wizard/types';
import type { DecodedImage } from '../particles/decode';
import { downloadCsv } from '../xrd/csv';
import type { SaedData } from './data';
import { ImageGate } from './ImageGate';
import { MethodsSection } from './MethodsSection';
import { canvasPng, drawCentre, drawLabel, patternCanvas } from './patternImage';
import { SAED_SESSION_HINT, saedSession } from './session';
import {
  solutionName,
  spotDistance,
  spotLabel,
  useSolutions,
  useSpots,
  type PatternSpot,
} from './spotAnalysis';
import { SpotGoTo } from './SpotGoTo';
import { spotSteps } from './spotSteps';
import { spotMethods, useSaveSpots } from './spotSummary';

/** Wizard step 6 of the spot analysis: table, labelled image and methods text. */
export function SpotExportStep(context: StepContext<SaedData>) {
  return (
    <div class="particle-step saed-step">
      <ImageGate data={context.data}>
        {(image) => <ExportView {...context} image={image} />}
      </ImageGate>
    </div>
  );
}

/** The pattern with every spot circled and labelled with its indices, or its number. */
async function labelledImage(
  image: DecodedImage,
  display: SaedData['display'],
  centre: { x: number; y: number },
  spots: readonly PatternSpot[],
  solution: ZoneSolution | null,
): Promise<Blob> {
  const { canvas, ctx, k, unit } = patternCanvas(image, display);
  ctx.textAlign = 'center';
  spots.forEach((spot, i) => {
    const match = solution?.spots.find((m) => m.spot === i);
    const r = Math.max(6 * unit, spot.fwhm * k);
    ctx.beginPath();
    ctx.arc(spot.x * k, spot.y * k, r, 0, 2 * Math.PI);
    ctx.lineWidth = 3 * unit;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.stroke();
    ctx.lineWidth = 1.4 * unit;
    ctx.strokeStyle = match || !solution ? '#3d8bfd' : '#ff9f1a';
    ctx.stroke();
    const text = match ? spotLabel(match.hkl) : solution ? '' : String(spot.n);
    drawLabel(ctx, text, spot.x * k, spot.y * k - r - unit, unit);
  });
  drawCentre(ctx, centre, k, unit);
  if (solution) {
    ctx.textAlign = 'left';
    const title = `${solution.phase.formula} ${formatAxis(solution.axis)}`;
    drawLabel(ctx, title, 12 * unit, 28 * unit, unit);
  }
  return canvasPng(canvas);
}

function ExportView({ data, update, image }: StepContext<SaedData> & { image: DecodedImage }) {
  const [problem, setProblem] = useState<string | null>(null);
  const analysis = useSpots(image, data);
  const { spots, lattice, scale } = analysis;
  const solutions = useSolutions(image, data, analysis);
  const { chosen, equals } = solutions;
  const name = data.image?.name.replace(/\.[^.]+$/, '') ?? 'saed';

  const methods = useMemo(
    () => spotMethods(image, data, analysis, solutions),
    [image, data, analysis, solutions],
  );
  useSaveSpots(image, data, analysis, solutions);

  if (!data.centre)
    return (
      <div class="message">
        <p>The centre is not set yet.</p>
        <SpotGoTo to="centre" />
      </div>
    );
  const centre = lattice?.centre ?? data.centre;

  const downloadSpots = () =>
    downloadCsv(
      `${name}-spots`,
      `SAED spots of ${data.image?.name ?? 'the pattern'}${data.image?.synthetic ? ' (synthetic; not a measurement)' : ''}; ${chosen ? `indexed as ${solutionName(chosen)}` : 'not indexed'}; direct beam at (${centre.x.toFixed(2)}, ${centre.y.toFixed(2)}) px of the original image${scale ? '' : '; not calibrated'}`,
      spots.map((spot, i) => ({
        spot,
        r: spotDistance(analysis, data, spot),
        direction: (Math.atan2(centre.y - spot.y, spot.x - centre.x) * 180) / Math.PI,
        match: chosen?.spots.find((m) => m.spot === i),
      })),
      [
        { header: 'spot', value: (s) => s.spot.n },
        { header: 'x_px', value: (s) => s.spot.x.toFixed(3) },
        { header: 'y_px', value: (s) => s.spot.y.toFixed(3) },
        { header: 'distance_px', value: (s) => s.r.toFixed(3) },
        { header: 'direction_deg', value: (s) => s.direction.toFixed(3) },
        { header: 'intensity', value: (s) => s.spot.intensity.toFixed(0) },
        { header: 'source', value: (s) => s.spot.source },
        { header: 'g_inv_nm', value: (s) => (scale ? (scale.toG(s.r) * 10).toFixed(5) : '') },
        { header: 'h', value: (s) => s.match?.hkl[0] ?? '' },
        { header: 'k', value: (s) => s.match?.hkl[1] ?? '' },
        { header: 'l', value: (s) => s.match?.hkl[2] ?? '' },
        { header: 'd_measured_A', value: (s) => s.match?.dObs.toFixed(5) ?? '' },
        { header: 'd_calculated_A', value: (s) => s.match?.dCalc.toFixed(5) ?? '' },
        { header: 'delta_d_percent', value: (s) => s.match?.dDeviation.toFixed(3) ?? '' },
        { header: 'delta_angle_deg', value: (s) => s.match?.angleDeviation.toFixed(3) ?? '' },
        { header: 'reflection', value: (s) => s.match?.status ?? '' },
      ],
    );

  const downloadImage = async () => {
    try {
      const png = await labelledImage(image, data.display, centre, spots, chosen);
      downloadBlob(png, `${fileStem(name)}-spots.png`);
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The image could not be drawn.');
    }
  };

  return (
    <>
      <p>
        {chosen
          ? `Indexed as ${solutionName(chosen)}: ${chosen.matched} of ${chosen.total} spots match.${equals.length > 1 ? ' Other solutions fit equally well; the methods text names them.' : ''}`
          : 'The pattern is not indexed yet. You can still download the spots.'}
      </p>
      <section class="material-section" aria-labelledby="saed-downloads">
        <h3 id="saed-downloads" class="export-title">
          Table and image
        </h3>
        <div class="radiation-fields">
          <button type="button" class="btn" onClick={downloadSpots} disabled={spots.length === 0}>
            Spots (CSV)
          </button>
          <button type="button" class="btn" onClick={() => void downloadImage()}>
            {chosen ? 'Indexed pattern (PNG)' : 'Pattern with the spots (PNG)'}
          </button>
          <span role="status" class="field-hint">
            {problem}
          </span>
        </div>
      </section>
      <MethodsSection
        text={methods}
        missing={
          <div class="message">
            <p>The methods text needs spots that form a lattice.</p>
            <SpotGoTo to="spots" />
          </div>
        }
      />
      <SessionSection
        codec={saedSession}
        data={data}
        update={update}
        step={stepIndex(spotSteps, 'export')}
        stem={name}
        hint={SAED_SESSION_HINT}
      />
    </>
  );
}
