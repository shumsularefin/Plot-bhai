import { dmVersion, readDm, type PixelSize } from '../../core/microscopy/dm';
import { levelsToRgba, reduceImage, toLevels, type LevelImage } from '../../core/microscopy/levels';
import { tiffSettings } from '../../core/microscopy/pixelSize';
import { workingScale } from '../../core/particles/geometry';
import { ifdToLevels, ifdToRgba, readLong32, type TiffPage } from '../../core/particles/tiff';
import type { ImageInfo } from './data';

/** Images with more pixels than this are refused: decoding them would exhaust a phone's memory. */
export const MAX_PIXELS = 150_000_000;

export interface DecodedImage {
  /** What is drawn on screen: the whole image, or a smaller working copy of it. */
  source: CanvasImageSource;
  /** Size of the original image in pixels. */
  width: number;
  height: number;
  /** Working copy size divided by original size (1 when the image is shown as it is). */
  workScale: number;
  format: ImageInfo['format'];
  notes: string[];
  /**
   * Grey levels of the working copy at the full depth of the camera, when the file has more than
   * 8 bits per pixel: 0 to 255 is what the screen shows, brighter pixels are above 255.
   */
  levels: LevelImage | null;
  /** What the microscope software stored about the image. */
  settings: MicroscopeSettings;
}

export interface MicroscopeSettings {
  pixelSize: PixelSize | null;
  kV: number | null;
  cameraLengthMm: number | null;
}

const NO_SETTINGS: MicroscopeSettings = { pixelSize: null, kV: null, cameraLengthMm: null };

export type DecodeResult = { ok: true; image: DecodedImage } | { ok: false; error: string };

const EXPORT_HINT =
  'Save or export the image as PNG, JPEG or TIFF (in the microscope software or in a program such as ImageJ), then load that file.';

/** The file type from the first bytes. */
export function sniffFormat(
  bytes: Uint8Array,
): { format: ImageInfo['format'] } | { error: string } {
  const startsWith = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (startsWith(0x89, 0x50, 0x4e, 0x47)) return { format: 'png' };
  if (startsWith(0xff, 0xd8, 0xff)) return { format: 'jpeg' };
  if (startsWith(0x49, 0x49, 0x2a, 0x00) || startsWith(0x4d, 0x4d, 0x00, 0x2a)) {
    return { format: 'tiff' };
  }
  const dm = dmVersion(bytes);
  if (dm) return { format: dm === 3 ? 'dm3' : 'dm4' };
  return {
    error: `This does not look like a Gatan (.dm3, .dm4), TIFF, PNG or JPEG image. ${EXPORT_HINT}`,
  };
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** A canvas with the given pixels, no larger than the working limit. */
function workingCanvas(
  width: number,
  height: number,
  rgba: Uint8ClampedArray<ArrayBuffer>,
): HTMLCanvasElement {
  const full = makeCanvas(width, height);
  full.getContext('2d')?.putImageData(new ImageData(rgba, width, height), 0, 0);
  const scale = workingScale(width, height);
  if (scale >= 1) return full;
  const small = makeCanvas(Math.round(width * scale), Math.round(height * scale));
  const ctx = small.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(full, 0, 0, small.width, small.height);
  }
  return small;
}

/** A decoded image from grey levels deeper than 8 bits. */
function fromLevels(
  full: LevelImage,
  rest: Pick<DecodedImage, 'format' | 'notes' | 'settings'>,
): DecodeResult {
  const scale = workingScale(full.width, full.height);
  const levels = reduceImage(full, Math.round(full.width * scale), Math.round(full.height * scale));
  return {
    ok: true,
    image: {
      ...rest,
      source: workingCanvas(levels.width, levels.height, levelsToRgba(levels)),
      width: full.width,
      height: full.height,
      workScale: scale,
      levels,
    },
  };
}

function decodeDm(bytes: Uint8Array, format: ImageInfo['format']): DecodeResult {
  const read = readDm(bytes);
  if (!read.ok) return read;
  const { width, height, data, pixelSize, kV, cameraLengthMm, notes } = read.image;
  if (width * height > MAX_PIXELS) return { ok: false, error: tooBig(width, height) };
  return fromLevels(toLevels(data, width, height), {
    format,
    notes,
    settings: { pixelSize, kV, cameraLengthMm },
  });
}

async function decodeTiff(bytes: Uint8Array): Promise<DecodeResult> {
  const { decode, pageCount } = await import('tiff');
  const notes: string[] = [];
  let page: TiffPage;
  let fields: ReadonlyMap<number, unknown>;
  try {
    const [header] = decode(bytes, { ignoreImageData: true, pages: [0] });
    if (!header) return { ok: false, error: 'This TIFF contains no image.' };
    if (header.width * header.height > MAX_PIXELS)
      return { ok: false, error: tooBig(header.width, header.height) };
    fields = header.fields;
    const long = readLong32(bytes, fields);
    page = long ?? (decode(bytes, { pages: [0] })[0] as TiffPage);
    const pages = pageCount(bytes);
    if (pages > 1) notes.push(`This TIFF has ${pages} pages. Only the first page is used.`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    return {
      ok: false,
      error: `This TIFF could not be read${reason ? ` (${reason})` : ''}. ${EXPORT_HINT}`,
    };
  }
  const { width, height } = page;
  const stored = tiffSettings(fields, width);
  const rest = {
    format: 'tiff' as const,
    notes: [...notes, ...stored.notes],
    settings: { pixelSize: stored.pixelSize, kV: stored.kV, cameraLengthMm: null },
  };
  const levels = ifdToLevels(page);
  if (levels) return fromLevels(levels, rest);
  const rgba = ifdToRgba(page);
  if ('error' in rgba) return { ok: false, error: rgba.error };
  return {
    ok: true,
    image: {
      ...rest,
      source: workingCanvas(width, height, rgba.data),
      width,
      height,
      workScale: workingScale(width, height),
      levels: null,
    },
  };
}

/**
 * Decodes an image file. PNG and JPEG use the browser's decoder; Gatan files are read here, and
 * TIFF uses a decoder that is loaded only when a TIFF is opened. Images whose long side is over
 * the working limit also get a smaller working copy for the screen; measurements always stay in
 * original pixels.
 */
export async function decodeImage(bytes: Uint8Array, blob: Blob): Promise<DecodeResult> {
  const sniffed = sniffFormat(bytes);
  if ('error' in sniffed) return { ok: false, error: sniffed.error };
  const { format } = sniffed;
  try {
    if (format === 'dm3' || format === 'dm4') return decodeDm(bytes, format);
    if (format === 'tiff') return await decodeTiff(bytes);

    const whole = await createImageBitmap(blob);
    const { width, height } = whole;
    if (width * height > MAX_PIXELS) {
      whole.close();
      return { ok: false, error: tooBig(width, height) };
    }
    const scale = workingScale(width, height);
    const rest = { width, height, format, notes: [], levels: null, settings: NO_SETTINGS };
    if (scale >= 1) return { ok: true, image: { ...rest, source: whole, workScale: 1 } };
    const small = await createImageBitmap(blob, {
      resizeWidth: Math.round(width * scale),
      resizeHeight: Math.round(height * scale),
      resizeQuality: 'high',
    });
    whole.close();
    return { ok: true, image: { ...rest, source: small, workScale: scale } };
  } catch {
    return {
      ok: false,
      error: `This image could not be decoded. The file may be damaged. ${EXPORT_HINT}`,
    };
  }
}

/**
 * The pixel size stored in a Gatan or TIFF file, or why the file cannot be read; null when it
 * gives none, and for PNG and JPEG, which cannot.
 */
export async function storedPixelSize(
  bytes: Uint8Array,
): Promise<{ ok: true; pixelSize: PixelSize | null } | { ok: false; error: string }> {
  const sniffed = sniffFormat(bytes);
  if ('error' in sniffed) return { ok: false, error: sniffed.error };
  if (sniffed.format === 'dm3' || sniffed.format === 'dm4') {
    const read = readDm(bytes);
    return read.ok ? { ok: true, pixelSize: read.image.pixelSize } : read;
  }
  if (sniffed.format !== 'tiff') return { ok: true, pixelSize: null };
  try {
    const { decode } = await import('tiff');
    const [header] = decode(bytes, { ignoreImageData: true, pages: [0] });
    return {
      ok: true,
      pixelSize: header ? tiffSettings(header.fields, header.width).pixelSize : null,
    };
  } catch {
    return { ok: false, error: `This TIFF could not be read. ${EXPORT_HINT}` };
  }
}

const tooBig = (width: number, height: number) =>
  `This image is ${width} × ${height} pixels (${Math.round((width * height) / 1e6)} megapixels), which is too large to open in a browser tab. Reduce its size first (for example in ImageJ) and load that file.`;
