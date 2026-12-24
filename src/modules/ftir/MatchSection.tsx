import { useMemo, useState } from 'preact/hooks';
import { FileDrop } from '../../ui/FileDrop';
import { HelpTip } from '../../ui/HelpTip';
import { downloadCsv } from '../xrd/csv';
import { NumberInput } from '../xrd/NumberInput';
import type { BandContext } from './BandsStep';
import { newId, type FtirData } from './data';
import { FtirPlot } from './FtirPlot';
import { matchRows } from './references';
import { read } from './UploadStep';

/** Most reference spectra kept, so a saved analysis stays small. */
const MOST = 30;

type MatchContext = Pick<BandContext, 'spectrum' | 'processed' | 'update'> & { data: FtirData };

/** Assign step: compares the spectrum with reference spectra the user loads. */
export function MatchSection({ data, update, spectrum, processed }: MatchContext) {
  const references = useMemo(() => data.references ?? [], [data.references]);
  const [problems, setProblems] = useState<string[]>([]);
  const [range, setRange] = useState<{ from: number | null; to: number | null }>({
    from: null,
    to: null,
  });
  const [chosen, setChosen] = useState<string | null>(null);
  const rows = useMemo(
    () => matchRows(processed, references, range.from, range.to),
    [processed, references, range],
  );
  const best = rows.find((r) => r.reference.id === chosen) ?? rows.find((r) => r.score);

  const add = async (files: FileList | File[] | null) => {
    const list = [...(files ?? [])];
    const results = await Promise.all(list.map((file) => read({ kind: 'file', file })));
    const found: string[] = [];
    const added = results.flatMap((r, i) => {
      if (r.ok) return r.spectra.map((s) => ({ ...s, id: newId() }));
      found.push(`${list[i]?.name ?? 'File'}: ${r.error}`);
      return [];
    });
    const next = [...references, ...added];
    if (next.length > MOST)
      found.push(`Up to ${MOST} references are kept; the last ones were left out.`);
    setProblems(found);
    update({ references: next.slice(0, MOST) });
  };

  return (
    <details class="advanced">
      <summary>Compare with your own reference spectra</summary>
      <div class="advanced-body">
        <p>
          Load spectra of known substances to see which one looks most like {spectrum.name}. This
          site has no spectral library of its own.{' '}
          <HelpTip term="spectrum match">
            <p>
              The score is the correlation coefficient r: 1 means the same shape, 0 no likeness. It
              does not depend on the height of the spectrum. The second score compares the slopes of
              the curves, so a sloping background matters less there.
            </p>
            <p>
              The spectra are compared on a shared grid of 4 cm⁻¹, without the CO₂ region near 2350
              cm⁻¹. A high score means a similar spectrum, not a proof of identity: related
              compounds score high too, and a mixture scores low for each of its parts.
            </p>
          </HelpTip>
        </p>
        <FileDrop
          formats="any file type that the Upload step reads. Files stay on your device."
          onFiles={(files) => void add(files)}
          compact
        />
        {problems.map((p) => (
          <p key={p} class="message is-warning" role="alert">
            <strong>Problem:</strong> {p}
          </p>
        ))}
        {references.length > 0 && (
          <>
            <div class="radiation-fields">
              <NumberInput
                label="Compare from (cm⁻¹)"
                value={range.from}
                min={0}
                onChange={(from) => setRange({ ...range, from })}
              />
              <NumberInput
                label="to (cm⁻¹)"
                value={range.to}
                min={0}
                onChange={(to) => setRange({ ...range, to })}
              />
            </div>
            <div
              class="table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Reference matches, scrolls sideways"
            >
              <table class="peak-table">
                <thead>
                  <tr>
                    <th scope="col">Reference</th>
                    <th scope="col">r of the spectra</th>
                    <th scope="col">r of the slopes</th>
                    <th scope="col">Range (cm⁻¹)</th>
                    <th scope="col">Show</th>
                    <th scope="col">
                      <span class="visually-hidden">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ reference, score }) => (
                    <tr key={reference.id}>
                      <th scope="row">{reference.name}</th>
                      <td>{score ? score.spectrum.toFixed(3) : '–'}</td>
                      <td>{score ? score.derivative.toFixed(3) : '–'}</td>
                      <td>
                        {score
                          ? `${Math.round(score.toCm)}–${Math.round(score.fromCm)}`
                          : 'less than 400 cm⁻¹ shared'}
                      </td>
                      <td>
                        <input
                          type="radio"
                          name="ftir-reference-shown"
                          aria-label={`Show ${reference.name} in the plot`}
                          checked={best?.reference.id === reference.id}
                          onChange={() => setChosen(reference.id)}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          class="btn btn-quiet"
                          onClick={() =>
                            update({
                              references: references.filter((r) => r.id !== reference.id),
                            })
                          }
                        >
                          Remove<span class="visually-hidden"> {reference.name}</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows[0]?.score && rows[0].score.spectrum < 0.9 && (
              <p class="message is-info">
                <strong>Note:</strong> none of your references is a close match (best r ={' '}
                {rows[0].score.spectrum.toFixed(2)}).
              </p>
            )}
            {best && (
              <FtirPlot
                curves={[
                  {
                    id: 'sample',
                    name: spectrum.name,
                    wavenumber: processed.wavenumber,
                    absorbance: processed.absorbance,
                    colorIndex: 0,
                  },
                  {
                    id: 'reference',
                    name: best.reference.name,
                    wavenumber: best.curve.wavenumber,
                    absorbance: best.curve.absorbance,
                    colorIndex: 1,
                  },
                ]}
                quantity="absorbance"
                settings={{ ...data.plot, normalise: true }}
                onSettingsChange={(plot) => update({ plot: { ...data.plot, ...plot } })}
                exportName={`${spectrum.name}-reference`}
                showOverlayOptions={false}
              />
            )}
            <div class="export-actions">
              <button
                type="button"
                class="btn"
                onClick={() =>
                  downloadCsv(
                    `${spectrum.name}-reference-match`,
                    `Pearson correlation of ${spectrum.name} (processed) with reference spectra loaded by the user, on a 4 cm-1 grid without the CO2 region. A likeness, not an identification.`,
                    rows,
                    [
                      { header: 'Reference', value: (r) => r.reference.name },
                      { header: 'r of spectra', value: (r) => r.score?.spectrum ?? '' },
                      {
                        header: 'r of first derivatives',
                        value: (r) => r.score?.derivative ?? '',
                      },
                      { header: 'From (cm-1)', value: (r) => r.score?.fromCm ?? '' },
                      { header: 'To (cm-1)', value: (r) => r.score?.toCm ?? '' },
                    ],
                  )
                }
              >
                Download matches (CSV)
              </button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}
