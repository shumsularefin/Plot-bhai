/** A G(r) file made elsewhere (PDFgetX3, PDFgetX2, GudrunX and others). */
export interface GrFile {
  r: Float64Array;
  g: Float64Array;
  /** Qmax of the transform, when the file names it; else null. */
  qmax: number | null;
}

/** Reads the last block of number columns: r in Å, then G in Å⁻². */
export function readGr(text: string): { ok: true; data: GrFile } | { ok: false; error: string } {
  let rows: [number, number][] = [];
  let qmax: number | null = null;
  let inBlock = false;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const parts = line.trim().split(/[\s,;]+/);
    const [r, g] = [Number(parts[0]), Number(parts[1])];
    if (parts.length >= 2 && parts[0] !== '' && Number.isFinite(r) && Number.isFinite(g)) {
      if (!inBlock) rows = [];
      inBlock = true;
      rows.push([r, g]);
    } else if (line.trim() !== '') {
      inBlock = false;
      const found = /(?<![a-z])qmax\s*[=:]\s*([\d.]+)/i.exec(line);
      if (found) qmax = Number(found[1]);
    }
  }
  if (rows.length < 100)
    return { ok: false, error: 'No table of r and G(r) with at least 100 rows was found.' };
  if (rows.some(([r], i) => i > 0 && !(r > (rows[i - 1] as [number, number])[0])))
    return { ok: false, error: 'The distances r in the first column do not rise steadily.' };
  const last = (rows[rows.length - 1] as [number, number])[0];
  if (last > 500 || last < 3)
    return { ok: false, error: 'The first column should hold r in Å, up to at least 3 Å.' };
  if (!rows.some(([, g]) => g < 0))
    return {
      ok: false,
      error: 'All values are positive, so this is not G(r), which swings around zero.',
    };
  return {
    ok: true,
    data: {
      r: Float64Array.from(rows, ([r]) => r),
      g: Float64Array.from(rows, ([, g]) => g),
      qmax: qmax !== null && qmax > 0 && qmax < 100 ? qmax : null,
    },
  };
}
