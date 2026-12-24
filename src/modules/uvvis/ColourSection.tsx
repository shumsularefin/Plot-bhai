import { HelpTip } from '../../ui/HelpTip';
import { downloadCsv } from '../xrd/csv';
import { COLOUR_SOURCE, type ColourRow } from './extras';

/** Results: the colour of each sample from its transmittance or diffuse reflectance. */
export function ColourSection({ rows }: { rows: ColourRow[] }) {
  const done = rows.flatMap((r) => (r.colour ? [{ ...r, colour: r.colour }] : []));
  const missing = rows.filter((r) => !r.colour);
  return (
    <details class="advanced">
      <summary>Colour of the samples (CIE)</summary>
      <div class="advanced-body">
        <p>
          The colour a normal eye would see in daylight, from the spectrum itself.{' '}
          <HelpTip term="CIE colour">
            <p>
              Calculated for the CIE 1931 2° observer and illuminant D65, from 380 to 780 nm in 5 nm
              steps. Reflectance gives the colour of the powder; absorbance and transmittance give
              that of the film or solution seen against white light, for the thickness measured.
            </p>
            <p>
              x and y are the chromaticity coordinates. L* is the lightness (0 black, 100 white), a*
              runs from green to red and b* from blue to yellow. The reflectance must be measured
              against a white standard, and a blank or baseline subtraction changes the colour.
            </p>
          </HelpTip>
        </p>
        {done.length > 0 && (
          <div
            class="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Colours, scrolls sideways"
          >
            <table class="peak-table">
              <thead>
                <tr>
                  <th scope="col">Sample</th>
                  <th scope="col">Colour</th>
                  <th scope="col">x</th>
                  <th scope="col">y</th>
                  <th scope="col">Y (%)</th>
                  <th scope="col">L*</th>
                  <th scope="col">a*</th>
                  <th scope="col">b*</th>
                  <th scope="col">From</th>
                </tr>
              </thead>
              <tbody>
                {done.map(({ spectrum, colour, from }) => (
                  <tr key={spectrum.id}>
                    <th scope="row">{spectrum.name}</th>
                    <td>
                      <svg width="44" height="20" role="img" aria-label={hex(colour.rgb)}>
                        <rect
                          width="44"
                          height="20"
                          rx="3"
                          fill={hex(colour.rgb)}
                          stroke="currentColor"
                          stroke-opacity="0.35"
                        />
                      </svg>{' '}
                      {colour.inGamut ? '' : '(nearest a screen can show)'}
                    </td>
                    <td>{colour.x.toFixed(3)}</td>
                    <td>{colour.y.toFixed(3)}</td>
                    <td>{colour.XYZ[1].toFixed(1)}</td>
                    {colour.Lab.map((v, i) => (
                      <td key={i}>{v.toFixed(1).replace('-', '−')}</td>
                    ))}
                    <td>{from}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {done.some((r) => r.colour.extended) && (
          <p class="message is-info">
            <strong>Note:</strong> a spectrum does not cover 380 to 780 nm, so its last value was
            used up to the ends. The eye sees very little there.
          </p>
        )}
        {missing.length > 0 && (
          <p class="message is-warning">
            <strong>No colour</strong> for {missing.map((r) => r.spectrum.name).join(', ')}: the
            spectrum must cover at least 400 to 700 nm with valid values.
          </p>
        )}
        <div class="export-actions">
          <button
            type="button"
            class="btn"
            disabled={done.length === 0}
            onClick={() =>
              downloadCsv('uvvis-colour', `Colour of the samples. ${COLOUR_SOURCE}`, done, [
                { header: 'Sample', value: (r) => r.spectrum.name },
                { header: 'From', value: (r) => r.from },
                { header: 'X', value: (r) => r.colour.XYZ[0] },
                { header: 'Y', value: (r) => r.colour.XYZ[1] },
                { header: 'Z', value: (r) => r.colour.XYZ[2] },
                { header: 'x', value: (r) => r.colour.x },
                { header: 'y', value: (r) => r.colour.y },
                { header: 'L*', value: (r) => r.colour.Lab[0] },
                { header: 'a*', value: (r) => r.colour.Lab[1] },
                { header: 'b*', value: (r) => r.colour.Lab[2] },
                { header: 'sRGB', value: (r) => hex(r.colour.rgb) },
              ])
            }
          >
            Download colours (CSV)
          </button>
        </div>
      </div>
    </details>
  );
}

const hex = (rgb: readonly number[]) =>
  `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
