/** One peak of G(r). */
export interface DistancePeak {
  /** Å and Å⁻². */
  r: number;
  height: number;
  /** Small and close to a stronger peak: may be a ripple from the end of the data. */
  ripple: boolean;
}

/**
 * Local maxima of G(r) above `from`, placed by a parabola through three points. The cut at Qmax
 * puts side lobes of up to 22 % of a peak (the first of sin x/x) beside it, 2.5π/Qmax and further
 * away. Small maxima that close to a stronger peak are marked, not removed.
 */
export function distancePeaks(
  r: Float64Array,
  g: Float64Array,
  from: number,
  qmax: number,
  lorch: boolean,
): DistancePeak[] {
  const found: DistancePeak[] = [];
  let top = 0;
  for (let i = 0; i < r.length; i++)
    if ((r[i] as number) >= from) top = Math.max(top, g[i] as number);
  for (let i = 1; i < r.length - 1; i++) {
    const [a, b, c] = [g[i - 1], g[i], g[i + 1]] as [number, number, number];
    if ((r[i] as number) < from || !(b > a && b >= c) || b < 0.05 * top) continue;
    const shift = (a - c) / (2 * (a - 2 * b + c));
    const step = (r[i + 1] as number) - (r[i] as number);
    found.push({
      r: (r[i] as number) + shift * step,
      height: b - ((a - c) * shift) / 4,
      ripple: false,
    });
  }
  const reach = (5 * Math.PI) / qmax;
  const share = lorch ? 0.03 : 0.25;
  for (const p of found)
    p.ripple = found.some(
      (o) => o !== p && Math.abs(o.r - p.r) < reach && p.height < share * o.height,
    );
  return found;
}
