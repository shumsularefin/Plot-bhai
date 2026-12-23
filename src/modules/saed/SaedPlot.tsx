import { useMemo } from 'preact/hooks';
import type { RadiusScale } from '../../core/saed/calibration';
import { formatHkl } from '../../core/xrd/reference/hkl';
import { PlotPanel } from '../../ui/plot/PlotPanel';
import type { PeakLabelSet } from '../../ui/plot/peakLabels';
import type { ReferenceLane } from '../../ui/plot/ReferenceLanes';
import type { SeriesSource } from '../../ui/plot/series';
import type { Candidate, Profile, Ring } from './analysis';
import type { SaedData } from './data';

/** Plotted x of a radius: g in 1/nm with a calibration, otherwise the radius in pixels. */
export function plotX(radius: number, scale: RadiusScale | null): number {
  return scale ? scale.toG(radius) * 10 : radius;
}

export function radiusOfX(x: number, scale: RadiusScale | null): number {
  return scale ? scale.toRadius(x / 10) : x;
}

export const axisLabels = (scale: RadiusScale | null) => ({
  x: scale ? 'g = 1/d (1/nm)' : 'Radius (pixels)',
  y: 'Intensity (grey level)',
});

/** A label above each ring's peak in the profile: its number, or its d-spacing. */
export function ringLabels(
  profile: Profile,
  rings: readonly Ring[],
  scale: RadiusScale | null,
  labelBy: 'number' | 'd' = 'number',
  withBackground = false,
): PeakLabelSet {
  const at = withBackground ? profile.value : profile.net;
  const step =
    profile.r.length > 1
      ? ((profile.r[profile.r.length - 1] as number) - (profile.r[0] as number)) /
        (profile.r.length - 1)
      : 1;
  const byD = labelBy === 'd' && scale !== null;
  return {
    labels: rings.map((ring) => {
      const i = Math.max(
        0,
        Math.min(at.length - 1, Math.round((ring.radius - (profile.r[0] as number)) / step)),
      );
      return {
        x: plotX(ring.radius, scale),
        y: at[i] as number,
        text: byD ? `${(1 / scale.toG(ring.radius)).toFixed(3)}` : String(ring.n),
      };
    }),
    key: [byD ? 'Rings labelled with d (Å)' : 'Rings numbered from the centre'],
  };
}

/** The lines of each candidate inside the measured range, as a stick lane (needs a calibration). */
export function phaseLanes(
  profile: Profile,
  scale: RadiusScale | null,
  candidates: readonly Candidate[],
): ReferenceLane[] {
  if (!scale) return [];
  const [x0, x1] = [
    plotX(profile.r[0] as number, scale),
    plotX(profile.r[profile.r.length - 1] as number, scale),
  ];
  return candidates.map((c, i) => {
    const found = new Set(c.match.rings.flatMap((r) => r.lines.map((l) => l.line)));
    return {
      id: c.phase.id,
      name: `${c.phase.name} (${c.phase.formula})`,
      note: `explains ${Math.round(c.match.explained * 100)} % of rings`,
      colorIndex: i + 1,
      lines: c.lines
        .filter((l) => {
          const x = 10 / l.d;
          return x >= x0 && x <= x1;
        })
        .map((l) => ({
          x: 10 / l.d,
          height: l.intensity === null ? 0.5 : Math.sqrt(l.intensity / 100),
          tag: formatHkl(l.hkl.slice(0, 1)),
          label: `${c.phase.name} ${formatHkl(l.hkl)}, d ${l.d.toFixed(3)} Å${l.intensity === null ? '' : `, I ${l.intensity.toFixed(0)} %`}`,
          found: found.has(l),
        })),
    };
  });
}

interface SaedPlotProps {
  data: SaedData;
  update: (patch: Partial<SaedData>) => void;
  profile: Profile;
  rings: readonly Ring[];
  scale: RadiusScale | null;
  /** Show the measured profile with its background instead of the background-subtracted one. */
  withBackground?: boolean;
  /** Candidates drawn as stick lanes under the plot (needs a calibration). */
  candidates?: readonly Candidate[];
  /** Ring labels: their number, or their d-spacing. */
  labelBy?: 'number' | 'd';
  onPlotClick?: (radius: number) => void;
  hint?: string;
  /** 'auto' where the plot is the step's only figure; the pattern comes first elsewhere. */
  dock?: 'auto' | 'manual';
  exportName: string;
}

/** The radial profile with the rings marked, and optionally the candidates' lines. */
export function SaedPlot(props: SaedPlotProps) {
  const { data, update, profile, rings, scale, candidates = [] } = props;
  const calibrated = scale !== null;
  const sources = useMemo<SeriesSource[]>(() => {
    const x = profile.r.map((r) => plotX(r, scale));
    if (props.withBackground)
      return [
        { id: 'profile', name: 'Radial profile', x, y: profile.value, unit: 'grey level' },
        {
          id: 'background',
          name: 'Background',
          x,
          y: profile.background,
          unit: 'grey level',
          dashed: true,
          colorIndex: 3,
        },
      ];
    return [
      { id: 'net', name: 'Radial profile − background', x, y: profile.net, unit: 'grey level' },
    ];
  }, [profile, scale, props.withBackground]);

  const labels = useMemo(
    () => ringLabels(profile, rings, scale, props.labelBy, props.withBackground),
    [rings, profile, scale, props.labelBy, props.withBackground],
  );

  const lanes = useMemo(() => phaseLanes(profile, scale, candidates), [candidates, scale, profile]);

  return (
    <PlotPanel
      sources={sources}
      settings={data.plot}
      onSettingsChange={(patch) => update({ plot: { ...data.plot, ...patch } })}
      labels={() => axisLabels(scale)}
      xName={calibrated ? 'g' : 'Radius'}
      xUnit={calibrated ? '1/nm' : 'px'}
      exportName={props.exportName}
      showOverlayOptions={false}
      peakLabels={labels}
      {...(lanes.length > 0 && {
        lanes,
        lanesKey:
          'Line height is the square root of the kinematic ring intensity for electrons (half height when the structure is unknown). Solid lines have a measured ring within the tolerance. Point at a line to see its (hkl) and d.',
      })}
      {...(props.onPlotClick && {
        interaction: {
          onPlotClick: (x: number) => props.onPlotClick?.(radiusOfX(x, scale)),
          ...(props.hint !== undefined && { hint: props.hint }),
        },
      })}
      dock={props.dock ?? 'manual'}
      dockTab="Radial profile"
    />
  );
}
