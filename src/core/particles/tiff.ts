import type { TiffIfd } from 'tiff';
import { levelsToRgba, toLevels, type LevelImage } from '../microscopy/levels.ts';

export interface Rgba {
  width: number;
  height: number;
  /** Interleaved red, green, blue, alpha; 8 bits each. */
  data: Uint8ClampedArray<ArrayBuffer>;
}

export type TiffPage = Pick<
  TiffIfd,
  'width' | 'height' | 'data' | 'type' | 'samplesPerPixel' | 'bitsPerSample'
> & { palette?: TiffIfd['palette'] };

const gray = (photometric: number) => photometric === 0 || photometric === 1;

/**
 * Grey levels of a greyscale page with more than 8 bits, not cut off (see core/microscopy/levels);
 * null for any other page, which is complete at 8 bits.
 */
export function ifdToLevels(ifd: TiffPage): LevelImage | null {
  const { width, height, data, samplesPerPixel: samples, bitsPerSample: bits } = ifd;
  if (!gray(ifd.type) || bits <= 8 || data.length < width * height * samples) return null;
  if (samples === 1) return toLevels(data, width, height);
  const first = new Float32Array(width * height);
  for (let i = 0; i < first.length; i++) first[i] = data[i * samples] as number;
  return toLevels(first, width, height);
}

/**
 * Turns a decoded TIFF page into 8-bit RGBA for display. Greyscale of more than 8 bits (SEM and
 * camera files often have 16) is mapped linearly so that a dim image is still visible, with the few
 * darkest and brightest pixels clipped (see core/microscopy/levels); for 8-bit data the values are
 * used as they are, and for fewer bits they are scaled up to 255. White-is-zero files are already
 * inverted by the decoder, so no inversion is done here. RGB pages are used as they are (16-bit
 * values are scaled down by 256), and palette pages, which Zeiss microscopes write, are looked up
 * in their palette. Other layouts are refused with a plain message.
 * The display mapping never changes the stored file, and the mapping is for viewing only.
 */
export function ifdToRgba(ifd: TiffPage): Rgba | { error: string } {
  const { width, height, data, samplesPerPixel: samples, bitsPerSample: bits, palette } = ifd;
  const photometric = ifd.type;
  if (!(width > 0 && height > 0)) return { error: 'This TIFF has no image size.' };
  if (data.length < width * height * samples) {
    return { error: 'This TIFF is incomplete or uses a layout this site cannot read.' };
  }
  const levels = ifdToLevels(ifd);
  if (levels) return { width, height, data: levelsToRgba(levels) };
  const out = new Uint8ClampedArray(width * height * 4);
  const n = width * height;
  out.fill(255);

  if (photometric === 2 && samples >= 3) {
    const shift = bits > 8 ? 8 : 0;
    for (let i = 0; i < n; i++)
      for (let c = 0; c < 3; c++) out[4 * i + c] = (data[i * samples + c] as number) >> shift;
    return { width, height, data: out };
  }
  if (photometric === 3 && samples === 1 && palette) {
    // Palette entries have 16 bits per colour.
    for (let i = 0; i < n; i++) {
      const colour = palette[data[i] as number];
      for (let c = 0; c < 3; c++) out[4 * i + c] = ((colour?.[c] as number | undefined) ?? 0) >> 8;
    }
    return { width, height, data: out };
  }
  if (gray(photometric) && samples >= 1) {
    const top = bits < 8 ? 2 ** bits - 1 : 255;
    for (let i = 0; i < n; i++) {
      const g = (255 * (data[i * samples] as number)) / top;
      out[4 * i] = g;
      out[4 * i + 1] = g;
      out[4 * i + 2] = g;
    }
    return { width, height, data: out };
  }
  return {
    error:
      'This TIFF uses a colour layout that this site cannot read. Save it as a grayscale or RGB TIFF, or as PNG.',
  };
}

/**
 * The pixels of an uncompressed page of 32-bit whole numbers, which DigitalMicrograph exports and
 * the decoder does not read; null for any other page. `fields` are the page's tags by number.
 */
export function readLong32(
  bytes: Uint8Array,
  fields: ReadonlyMap<number, unknown>,
): TiffPage | null {
  const number = (tag: number, fallback = 0) => {
    const v = fields.get(tag);
    return Number(
      typeof v === 'object' && v !== null ? (v as ArrayLike<number>)[0] : (v ?? fallback),
    );
  };
  const list = (tag: number): number[] => {
    const v = fields.get(tag);
    return typeof v === 'number' ? [v] : v ? Array.from(v as ArrayLike<number>) : [];
  };
  const [width, height] = [number(256), number(257)];
  const signed = number(339, 1) === 2;
  const readable =
    number(258) === 32 &&
    number(259, 1) === 1 &&
    number(277, 1) === 1 &&
    number(262) === 1 &&
    number(339, 1) <= 2;
  if (!readable || !(width * height > 0)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = bytes[0] === 0x49;
  const data = new Float32Array(width * height);
  const sizes = list(279);
  let i = 0;
  for (const [strip, offset] of list(273).entries()) {
    const end = Math.min(offset + (sizes[strip] ?? 0), bytes.length);
    for (let at = offset; at + 4 <= end && i < data.length; at += 4)
      data[i++] = signed ? view.getInt32(at, little) : view.getUint32(at, little);
  }
  if (i < data.length) return null;
  return { width, height, data, type: 1, samplesPerPixel: 1, bitsPerSample: 32 };
}
