import type { ComponentChildren } from 'preact';
import { useMemo } from 'preact/hooks';
import { PlotPanel } from '../../../ui/plot/PlotPanel';
import type { SeriesSource } from '../../../ui/plot/series';
import type { StepContext } from '../../../ui/wizard/types';
import { currentFit, type GofR } from './analysis';
import type { PdfData } from './data';
import type { Reduced } from '../../../core/xrd/pdf/reduce';

interface PlotProps extends StepContext<PdfData> {
  sources: SeriesSource[];
  residual?: SeriesSource | undefined;
  x: { name: string; unit: string };
  y: ComponentChildren;
  exportName: string;
}

const Plot = ({ data, update, sources, residual, x, y, exportName }: PlotProps) => (
  <PlotPanel
    sources={sources}
    settings={data.plot}
    onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
    labels={() => ({
      x: (
        <>
          <tspan font-style="italic">{x.name}</tspan> ({x.unit})
        </>
      ),
      y,
      yValues: true,
    })}
    xName={x.name}
    xUnit={x.unit}
    exportName={exportName}
    showOverlayOptions={false}
    {...(residual && { residual })}
  />
);

/** F(Q) before and after the polynomial correction. */
export function FqPlot({ reduced, ...context }: StepContext<PdfData> & { reduced: Reduced }) {
  const sources = useMemo<SeriesSource[]>(
    () => [
      { id: 'f', name: 'F(Q)', x: reduced.q, y: reduced.f, unit: '', colorIndex: 0 },
      {
        id: 'raw',
        name: 'Before the smooth correction',
        x: reduced.q,
        y: reduced.fRaw,
        unit: '',
        colorIndex: 1,
        dashed: true,
      },
    ],
    [reduced],
  );
  return (
    <Plot
      {...context}
      sources={sources}
      x={{ name: 'Q', unit: 'Å⁻¹' }}
      y="F(Q) (Å⁻¹)"
      exportName={`${context.data.scan?.name ?? 'pdf'}-fq`}
    />
  );
}

/** G(r), with the fitted structure and the difference when there is a fit. */
export function GrPlot({ gr, ...context }: StepContext<PdfData> & { gr: GofR }) {
  const fit = currentFit(context.data);
  const sources: SeriesSource[] = [
    { id: 'g', name: 'G(r)', x: gr.r, y: gr.g, unit: '', colorIndex: 0 },
  ];
  if (fit)
    sources.push({
      id: 'calc',
      name: 'Fitted structure',
      x: fit.r,
      y: fit.calculated,
      unit: '',
      colorIndex: 1,
    });
  return (
    <Plot
      {...context}
      sources={sources}
      residual={
        fit
          ? {
              id: 'difference',
              name: 'Difference',
              x: fit.r,
              y: fit.observed.map((v, i) => v - (fit.calculated[i] as number)),
              unit: '',
            }
          : undefined
      }
      x={{ name: 'r', unit: 'Å' }}
      y="G(r) (Å⁻²)"
      exportName={`${gr.name}-gr`}
    />
  );
}
