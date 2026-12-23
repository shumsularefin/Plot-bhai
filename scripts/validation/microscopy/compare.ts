/*
 * Compares the site's reading of real microscope files (pixels and pixel size) with
 * RosettaSciIO's. See reference.py for how to get the files and the reference.
 *
 *   node scripts/validation/microscopy/compare.ts FOLDER reference.json
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decode } from 'tiff';
import { dmVersion, readDm, type PixelSize } from '../../../src/core/microscopy/dm.ts';
import { pixelNm, pixelPerNm, tiffSettings } from '../../../src/core/microscopy/pixelSize.ts';
import { readLong32 } from '../../../src/core/particles/tiff.ts';

interface Signal {
  shape: number[];
  plain: boolean;
  sum: number;
  first: number[];
  scale: number;
  units: string;
}
type Reference = Record<string, { error?: string; signals?: Signal[] }>;

interface Reading {
  width: number;
  height: number;
  data: ArrayLike<number>;
  pixelSize: PixelSize | null;
}

const [folder, referencePath] = process.argv.slice(2);
if (!folder || !referencePath) throw new Error('Usage: compare.ts FOLDER reference.json');
const reference = JSON.parse(readFileSync(referencePath, 'utf8')) as Reference;

function read(bytes: Uint8Array): Reading | string {
  if (dmVersion(bytes)) {
    const r = readDm(bytes);
    return r.ok ? r.image : r.error;
  }
  try {
    const header = decode(bytes, { ignoreImageData: true, pages: [0] })[0];
    if (!header) return 'no image';
    const page = readLong32(bytes, header.fields) ?? decode(bytes, { pages: [0] })[0];
    if (!page) return 'no image';
    const { pixelSize } = tiffSettings(header.fields, page.width);
    return { width: page.width, height: page.height, data: page.data, pixelSize };
  } catch (error) {
    return error instanceof Error ? error.message : 'not read';
  }
}

/** A pixel size on a common scale: nm for images, 1/nm for patterns; null for anything else. */
const common = (size: PixelSize) => pixelNm(size) ?? pixelPerNm(size);
const near = (a: number, b: number, relative: number) => Math.abs(a - b) <= relative * Math.abs(b);

let failed = 0;
const tally = { same: 0, refused: 0, different: 0 };
for (const [name, ref] of Object.entries(reference)) {
  const ours = read(readFileSync(join(folder, name)));
  if (typeof ours === 'string') {
    tally.refused++;
    console.log(`refused    ${name}: ${ours}`);
    continue;
  }
  const { width, height, data, pixelSize } = ours;
  const samples = data.length / (width * height);
  const match = ref.signals?.find(
    (s) => s.plain && s.shape[0] === height && s.shape[1] === width && samples === 1,
  );
  if (!match) {
    console.log(`no match   ${name}: ${width} × ${height}, not a plain image in the reference`);
    continue;
  }
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] as number;
  const problems: string[] = [];
  if (!near(sum, match.sum, 1e-9)) problems.push(`sum ${sum}, reference ${match.sum}`);
  if (match.first.some((v, i) => Math.fround(v) !== Math.fround(data[i] as number)))
    problems.push('first pixels differ');
  const theirs = common({ x: match.scale, y: match.scale, unit: match.units });
  const size = pixelSize && common(pixelSize);
  // Zeiss files give the size with 7 digits, the wavelength constants differ in the 7th.
  if (size !== null && theirs !== null && !near(size, theirs, 1e-6))
    problems.push(`pixel size ${size}, reference ${theirs}`);
  const calibration =
    size === null
      ? theirs === null
        ? 'not calibrated in either'
        : `no pixel size here; reference ${match.scale} ${match.units}`
      : `${size} ${pixelSize?.unit.includes('1/') ? '1/nm' : 'nm'}`;
  if (problems.length > 0) {
    failed++;
    tally.different++;
  } else tally.same++;
  console.log(
    `${problems.length ? 'DIFFERENT ' : 'same      '} ${name}: ${[calibration, ...problems].join('; ')}`,
  );
}
console.log(tally);
process.exitCode = failed > 0 ? 1 : 0;
