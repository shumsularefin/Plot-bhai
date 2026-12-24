import { invert } from './linear';

/** Result of a weighted linear least-squares fit y = Σ p_j · x_j. */
export interface LinearModelFit {
  parameters: number[];
  /** Covariance from the σ of the points alone, (XᵀWX)⁻¹. */
  covariance: number[][];
  /** Reduced χ² = Σ w (y − fit)² / (n − m); NaN without degrees of freedom. */
  reducedChi2: number;
  residuals: number[];
}

/**
 * Weighted linear least squares with any number of columns, by the normal equations
 * p = (XᵀWX)⁻¹ XᵀWy, w = 1/σ². `rows[i]` holds the column values of point i. Null when the
 * columns are not independent or there are fewer points than columns. Meant for a few columns of
 * comparable size.
 */
export function linearModelFit(
  rows: readonly (readonly number[])[],
  y: readonly number[],
  sigma: readonly number[],
): LinearModelFit | null {
  const n = rows.length;
  const m = rows[0]?.length ?? 0;
  if (m === 0 || n < m || sigma.some((s) => !(s > 0) || !Number.isFinite(s))) return null;
  const normal = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  const right = new Array<number>(m).fill(0);
  rows.forEach((row, i) => {
    const w = 1 / (sigma[i] as number) ** 2;
    for (let j = 0; j < m; j++) {
      right[j] = (right[j] as number) + w * (row[j] as number) * (y[i] as number);
      const line = normal[j] as number[];
      for (let k = 0; k < m; k++)
        line[k] = (line[k] as number) + w * (row[j] as number) * (row[k] as number);
    }
  });
  const covariance = invert(normal);
  if (!covariance || covariance.some((row, j) => !((row[j] as number) > 0))) return null;
  const parameters = covariance.map((row) =>
    row.reduce((s, v, k) => s + v * (right[k] as number), 0),
  );
  const residuals = rows.map(
    (row, i) => (y[i] as number) - row.reduce((s, v, j) => s + v * (parameters[j] as number), 0),
  );
  const chi2 = residuals.reduce((s, r, i) => s + (r / (sigma[i] as number)) ** 2, 0);
  return { parameters, covariance, reducedChi2: n > m ? chi2 / (n - m) : NaN, residuals };
}
