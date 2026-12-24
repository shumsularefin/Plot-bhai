import { useMemo } from 'preact/hooks';
import { PlotPanel } from '../../../ui/plot/PlotPanel';
import type { SeriesSource } from '../../../ui/plot/series';
import type { StepContext } from '../../../ui/wizard/types';
import { curveFor, currentFit, filmModel, xrrCurve } from './analysis';
import type { FilmData } from './data';

const log = (v: Float64Array) => v.map((x) => Math.log10(x));

/** The curve and the model on a logarithmic scale, with the difference below when it was fitted. */
export function XrrPlot({ data, update }: StepContext<FilmData>) {
  const view = useMemo(() => {
    const curve = xrrCurve(data);
    if (!curve) return null;
    const keep = [...curve.theta.keys()].filter((i) => (curve.intensity[i] as number) > 0);
    const x = Float64Array.from(keep, (i) => 2 * (curve.theta[i] as number));
    const y = log(Float64Array.from(keep, (i) => curve.intensity[i] as number));
    const model = filmModel(data);
    const fit = currentFit(data);
    const calc = model.ok ? curveFor(data, model.model, fit?.parameters) : null;
    const sources: SeriesSource[] = [
      { id: 'data', name: data.xrr.scan?.name ?? 'Data', x, y, unit: '', colorIndex: 0 },
    ];
    let residual: SeriesSource | undefined;
    if (calc) {
      const cx = calc.theta.map((t) => 2 * t);
      const cy = log(calc.intensity);
      sources.push({
        id: 'model',
        name: fit ? 'Fitted model' : 'Starting model',
        x: cx,
        y: cy,
        unit: '',
        colorIndex: 1,
        dashed: !fit,
      });
      if (fit) {
        const measured = curve.intensity.subarray(curve.fromIndex, curve.toIndex);
        const used = [...cx.keys()].filter((i) => (measured[i] as number) > 0);
        residual = {
          id: 'difference',
          name: 'Difference',
          x: Float64Array.from(used, (i) => cx[i] as number),
          y: Float64Array.from(used, (i) => Math.log10(measured[i] as number) - (cy[i] as number)),
          unit: '',
        };
      }
    }
    return { sources, residual };
  }, [data]);
  if (!view) return null;
  return (
    <PlotPanel
      sources={view.sources}
      settings={data.plot}
      onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
      labels={() => ({
        x: (
          <>
            2<tspan font-style="italic">θ</tspan> (°)
          </>
        ),
        y: 'log₁₀ (intensity)',
        yValues: true,
      })}
      xName="2θ"
      xUnit="°"
      exportName={`${data.xrr.scan?.name ?? 'film'}-xrr`}
      showOverlayOptions={false}
      {...(view.residual && { residual: view.residual })}
    />
  );
}
