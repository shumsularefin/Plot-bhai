import { ISOSBESTIC_TOLERANCE_NM, type IsosbesticResult } from '../../../core/uvvis/isosbestic';
import { HelpTip } from '../../../ui/HelpTip';
import { downloadCsv } from '../../xrd/csv';

const REFUSED = {
  'few-spectra': 'At least three spectra are needed.',
  'no-overlap': 'The spectra do not share enough wavelengths to be compared.',
  'no-change':
    'Fewer than two spectra differ clearly from the first one, so there is nothing to compare.',
} as const;

/** Isosbestic points of the spectra recorded over time. */
export function IsosbesticSection({ result }: { result: IsosbesticResult }) {
  return (
    <section aria-labelledby="isosbestic-title">
      <h3 id="isosbestic-title" class="export-title">
        Isosbestic points{' '}
        <HelpTip term="isosbestic point">
          <p>
            A wavelength where the absorbance stays the same while the spectra change. A sharp one
            shared by every spectrum fits one absorbing species turning into one other, with nothing
            lost. It does not prove it.
          </p>
          <p>
            Crossings that move from spectrum to spectrum point to a third absorbing species, a
            drifting baseline, or dilution. When a dye simply disappears there is no crossing at
            all.
          </p>
        </HelpTip>
      </h3>
      {!result.ok ? (
        <p class="message is-info">{REFUSED[result.reason]}</p>
      ) : result.points.length === 0 ? (
        <p class="message is-info">
          None found: the spectra do not cross where they absorb. That is normal when the products
          absorb little in this range.
        </p>
      ) : (
        <>
          <div
            class="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Isosbestic points, scrolls sideways"
          >
            <table class="peak-table">
              <thead>
                <tr>
                  <th scope="col">Wavelength (nm)</th>
                  <th scope="col">Absorbance there</th>
                  <th scope="col">Spectra crossing</th>
                  <th scope="col">Verdict</th>
                </tr>
              </thead>
              <tbody>
                {result.points.map((p) => (
                  <tr key={p.wavelengthNm}>
                    <th scope="row">
                      {p.wavelengthNm.toFixed(1)} ± {Math.max(p.halfRangeNm, 0.1).toFixed(1)}
                    </th>
                    <td>
                      {p.absorbance.toFixed(3)} (varies by {p.absorbanceSd.toFixed(3)})
                    </td>
                    <td>
                      {p.crossing} of {p.compared}
                    </td>
                    <td>
                      {p.shared
                        ? 'Isosbestic point'
                        : p.crossing < p.compared
                          ? 'Not isosbestic: not every spectrum crosses here'
                          : 'Not isosbestic: the crossing moves'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p class="field-hint">
            ± is half the distance between the lowest and the highest crossing with the first
            spectrum. A point counts as isosbestic when every spectrum crosses within ±{' '}
            {ISOSBESTIC_TOLERANCE_NM} nm.
          </p>
          <div class="export-actions">
            <button
              type="button"
              class="btn"
              onClick={() =>
                downloadCsv(
                  'isosbestic-points',
                  `Crossings of the spectra over time with the first one; isosbestic when every compared spectrum crosses within +/- ${ISOSBESTIC_TOLERANCE_NM} nm.`,
                  result.points,
                  [
                    { header: 'Wavelength (nm)', value: (p) => p.wavelengthNm },
                    { header: 'Half range (nm)', value: (p) => p.halfRangeNm },
                    { header: 'Absorbance', value: (p) => p.absorbance },
                    { header: 'Absorbance SD', value: (p) => p.absorbanceSd },
                    { header: 'Spectra crossing', value: (p) => p.crossing },
                    { header: 'Spectra compared', value: (p) => p.compared },
                    { header: 'Isosbestic', value: (p) => (p.shared ? 'yes' : 'no') },
                  ],
                )
              }
            >
              Download isosbestic points (CSV)
            </button>
          </div>
        </>
      )}
    </section>
  );
}
