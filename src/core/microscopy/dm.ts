/*
 * Reader for Gatan DigitalMicrograph images (.dm3 and .dm4), the native files of most TEM cameras.
 *
 * The format is not published by Gatan. The layout used here is the one described by C. Boothroyd
 * and by G. Jefferis (https://imagej.net/ij/plugins/DM3Format.gj.html), extended to version 4,
 * where counts and sizes are 64-bit:
 *   header      version (3 or 4), size of the tag tree, byte order of the values (1 = little)
 *   tag group   sorted flag, open flag, number of entries, then the entries
 *   entry       kind (20 = group, 21 = value), name length and name; version 4 adds the size of
 *               the entry; then a group, or '%%%%', the length of a type description, the type
 *               description and the value
 * Everything in the file but the values themselves is big-endian. The image is in
 * ImageList[n].ImageData: Data, DataType, Dimensions and Calibrations (Dimension[i]: Origin, Scale,
 * Units). ImageList also holds a thumbnail, which is passed over. A calibrated position is
 * (pixel − Origin) × Scale.
 *
 * Grey levels are kept as they were recorded (counts), not reduced to 8 bits, so faint rings next
 * to a strong direct beam are not lost.
 */

export interface PixelSize {
  /** Size of a pixel along x and along y, in `unit`. */
  x: number;
  y: number;
  /** Unit as written in the file, for example "nm", "µm" or "1/nm". */
  unit: string;
}

export interface Micrograph {
  width: number;
  height: number;
  /** Grey levels as recorded, row by row; for a colour image their mean of red, green and blue. */
  data: Float32Array;
  pixelSize: PixelSize | null;
  /** Accelerating voltage (kV) and camera length (mm), when the microscope reported them. */
  kV: number | null;
  cameraLengthMm: number | null;
  notes: string[];
}

export type MicrographResult = { ok: true; image: Micrograph } | { ok: false; error: string };

/** Version of a DigitalMicrograph file from its first bytes, or null for any other file. */
export function dmVersion(bytes: Uint8Array): 3 | 4 | null {
  if (bytes.length < 16 || bytes[0] || bytes[1] || bytes[2]) return null;
  const version = bytes[3];
  if (version !== 3 && version !== 4) return null;
  // The byte-order flag follows the size of the tag tree, which is 4 bytes in version 3, 8 in 4.
  const at = version === 3 ? 8 : 12;
  const flag = bytes[at + 3] as number;
  return !bytes[at] && !bytes[at + 1] && !bytes[at + 2] && flag <= 1 ? version : null;
}

type NumberReader = (view: DataView, at: number, little: boolean) => number;

/** Value types of the type description: size in bytes and how to read one. */
const TYPES: Record<number, { size: number; read: NumberReader }> = {
  2: { size: 2, read: (v, i, le) => v.getInt16(i, le) },
  3: { size: 4, read: (v, i, le) => v.getInt32(i, le) },
  4: { size: 2, read: (v, i, le) => v.getUint16(i, le) },
  5: { size: 4, read: (v, i, le) => v.getUint32(i, le) },
  6: { size: 4, read: (v, i, le) => v.getFloat32(i, le) },
  7: { size: 8, read: (v, i, le) => v.getFloat64(i, le) },
  8: { size: 1, read: (v, i) => v.getUint8(i) },
  9: { size: 1, read: (v, i) => v.getInt8(i) },
  10: { size: 1, read: (v, i) => v.getUint8(i) },
  11: { size: 8, read: (v, i, le) => Number(v.getBigInt64(i, le)) },
  12: { size: 8, read: (v, i, le) => Number(v.getBigUint64(i, le)) },
};

const STRUCT = 15;
const STRING = 18;
const ARRAY = 20;

/** Pixel layouts (DataType) of real-valued images: size in bytes and how to read one. */
const PIXELS: Record<number, { size: number; read: NumberReader }> = {
  1: { size: 2, read: (v, i, le) => v.getInt16(i, le) },
  2: { size: 4, read: (v, i, le) => v.getFloat32(i, le) },
  6: { size: 1, read: (v, i) => v.getUint8(i) },
  7: { size: 4, read: (v, i, le) => v.getInt32(i, le) },
  9: { size: 1, read: (v, i) => v.getInt8(i) },
  10: { size: 2, read: (v, i, le) => v.getUint16(i, le) },
  11: { size: 4, read: (v, i, le) => v.getUint32(i, le) },
  12: { size: 8, read: (v, i, le) => v.getFloat64(i, le) },
  14: { size: 1, read: (v, i) => v.getUint8(i) },
};
/** Colour images: blue, green, red and one unused byte per pixel. */
const COLOUR = new Set([8, 23]);
const COMPLEX = new Set([3, 5, 13, 27, 28]);

/** An array left in the file: only its place is noted, so pixels are read once, straight from it. */
class ArrayRef {
  readonly at: number;
  readonly bytes: number;
  readonly type: number;
  readonly count: number;
  constructor(at: number, bytes: number, type: number, count: number) {
    this.at = at;
    this.bytes = bytes;
    this.type = type;
    this.count = count;
  }
}

type Tag = number | string | number[] | ArrayRef | TagGroup;
/** A group of tags; entries without a name are numbered in order. */
type TagGroup = Map<string, Tag>;

/** Groups nested deeper than this do not occur in real files; a damaged one could. */
const MAX_DEPTH = 64;

class TagReader {
  private at: number;
  private readonly view: DataView;
  private readonly wide: boolean;
  private readonly little: boolean;
  constructor(view: DataView, wide: boolean, little: boolean, start: number) {
    this.view = view;
    this.wide = wide;
    this.little = little;
    this.at = start;
  }

  private byte(): number {
    return this.view.getUint8(this.at++);
  }

  /** A count or size: 4 bytes in version 3, 8 in version 4. */
  private count(): number {
    const n = this.wide ? Number(this.view.getBigUint64(this.at)) : this.view.getUint32(this.at);
    this.at += this.wide ? 8 : 4;
    return n;
  }

  private text(length: number): string {
    if (this.at + length > this.view.byteLength) throw new RangeError('text past the end');
    let out = '';
    for (let i = 0; i < length; i++) out += String.fromCharCode(this.byte());
    return out;
  }

  group(depth = 0): TagGroup {
    if (depth > MAX_DEPTH) throw new RangeError('groups nested too deep');
    this.at += 2; // sorted and open flags
    const entries = this.count();
    const out: TagGroup = new Map();
    for (let i = 0; i < entries; i++) {
      const kind = this.byte();
      if (kind === 0) break;
      const length = this.view.getUint16(this.at);
      this.at += 2;
      const name = this.text(length) || String(i);
      if (this.wide) this.at += 8;
      if (kind === 20) out.set(name, this.group(depth + 1));
      else if (kind === 21) out.set(name, this.value());
      else throw new RangeError(`unknown entry kind ${kind}`);
    }
    return out;
  }

  private value(): Tag {
    if (this.text(4) !== '%%%%') throw new RangeError('value marker missing');
    const length = this.count();
    if (length > 1000) throw new RangeError('type description too long');
    const info = Array.from({ length }, () => this.count());
    const [type] = info;
    if (type === STRUCT) return this.fields(info.slice(1));
    if (type === STRING) return this.utf16(info[1] as number);
    if (type === ARRAY) {
      const count = info[info.length - 1] as number;
      const of = info[1] as number;
      const size =
        of === STRUCT ? this.structSize(info.slice(2, -1)) : (TYPES[of]?.size ?? Number.NaN);
      const bytes = size * count;
      if (!(bytes >= 0) || this.at + bytes > this.view.byteLength)
        throw new RangeError('array past the end');
      const ref = new ArrayRef(this.at, bytes, of, count);
      this.at += bytes;
      return ref;
    }
    return this.number(type as number);
  }

  private number(type: number): number {
    const t = TYPES[type];
    if (!t) throw new RangeError(`unknown value type ${type}`);
    const v = t.read(this.view, this.at, this.little);
    this.at += t.size;
    return v;
  }

  /** A struct description is [name length, fields, then (name length, type) for each field]. */
  private structSize(info: readonly number[]): number {
    let size = 0;
    for (let i = 0; i < (info[1] as number); i++)
      size += TYPES[info[3 + 2 * i] as number]?.size ?? Number.NaN;
    return size;
  }

  private fields(info: readonly number[]): number[] {
    const values: number[] = [];
    for (let i = 0; i < (info[1] as number); i++)
      values.push(this.number(info[3 + 2 * i] as number));
    return values;
  }

  private utf16(length: number): string {
    let out = '';
    for (let i = 0; i < length; i++, this.at += 2)
      out += String.fromCharCode(this.view.getUint16(this.at, this.little));
    return out;
  }
}

/** The tag at a path of names, or undefined. */
function find(tag: Tag | undefined, ...path: string[]): Tag | undefined {
  let here = tag;
  for (const name of path) {
    if (!(here instanceof Map)) return undefined;
    here = here.get(name);
  }
  return here;
}

const numberAt = (tag: Tag | undefined, ...path: string[]): number | null => {
  const v = find(tag, ...path);
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

const isPositive = (v: number | null): v is number => v !== null && v > 0;

/** Text values are stored as arrays of 16-bit characters. */
function textAt(view: DataView, little: boolean, tag: Tag | undefined): string {
  if (typeof tag === 'string') return tag;
  if (!(tag instanceof ArrayRef) || tag.type !== 4) return '';
  let out = '';
  for (let i = 0; i < tag.count; i++)
    out += String.fromCharCode(view.getUint16(tag.at + 2 * i, little));
  return out.replaceAll('\0', '').trim();
}

interface Entry {
  entry: TagGroup;
  data: ArrayRef;
  type: number;
  size: number[];
}

/** The images of the file with at least two dimensions; the thumbnail is known by its place. */
function imagesOf(root: TagGroup): Entry[] {
  const list = find(root, 'ImageList');
  if (!(list instanceof Map)) return [];
  const thumbnail = numberAt(find(root, 'Thumbnails'), '0', 'ImageIndex');
  const out: Entry[] = [];
  for (const [name, entry] of list) {
    if (!(entry instanceof Map)) continue;
    const data = find(entry, 'ImageData', 'Data');
    const type = numberAt(entry, 'ImageData', 'DataType');
    const dims = find(entry, 'ImageData', 'Dimensions');
    if (!(data instanceof ArrayRef) || type === null || !(dims instanceof Map)) continue;
    const size = [...dims.values()].filter((v): v is number => typeof v === 'number');
    if (size.length < 2 || (thumbnail !== null && name === String(thumbnail) && list.size > 1))
      continue;
    out.push({ entry, data, type, size });
  }
  return out;
}

const DAMAGED = 'This DigitalMicrograph file could not be read. It may be damaged or incomplete.';

/** Reads the image of a .dm3 or .dm4 file with its pixel size and microscope settings. */
export function readDm(bytes: Uint8Array): MicrographResult {
  const version = dmVersion(bytes);
  if (version === null) return { ok: false, error: 'This is not a DigitalMicrograph file.' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wide = version === 4;
  const little = view.getUint32(wide ? 12 : 8) === 1;
  let root: TagGroup;
  try {
    root = new TagReader(view, wide, little, wide ? 16 : 12).group();
  } catch {
    return { ok: false, error: DAMAGED };
  }

  const images = imagesOf(root);
  const usable = images.filter((e) => PIXELS[e.type] || COLOUR.has(e.type));
  const pixels = (e: Entry) => (e.size[0] as number) * (e.size[1] as number);
  const best = usable.sort((p, q) => pixels(q) - pixels(p))[0];
  if (!best)
    return {
      ok: false,
      error: images.some((e) => COMPLEX.has(e.type))
        ? 'This file holds a complex-valued image, such as an FFT made in DigitalMicrograph, not a recorded one. Load the recorded pattern, or save the FFT as a TIFF of its modulus.'
        : 'This DigitalMicrograph file holds no two-dimensional image (it may be a spectrum).',
    };

  const [width, height] = best.size as [number, number];
  const n = width * height;
  const colour = COLOUR.has(best.type);
  const pixel = PIXELS[best.type];
  const size = colour ? 4 : (pixel?.size ?? 0);
  if (!(n > 0) || best.data.bytes < n * size) return { ok: false, error: DAMAGED };
  const data = new Float32Array(n);
  const { at } = best.data;
  if (colour)
    for (let i = 0; i < n; i++)
      data[i] =
        ((bytes[at + 4 * i] as number) +
          (bytes[at + 4 * i + 1] as number) +
          (bytes[at + 4 * i + 2] as number)) /
        3;
  else if (pixel) for (let i = 0; i < n; i++) data[i] = pixel.read(view, at + i * size, little);

  const notes: string[] = [];
  const frames = best.size.slice(2).reduce((p, v) => p * v, 1);
  if (frames > 1) notes.push(`This file is a stack of ${frames} frames. Only the first is used.`);
  if (images.length > 1)
    notes.push(`This file holds ${images.length} images. The largest one is used.`);

  const calibration = (axis: string) =>
    find(best.entry, 'ImageData', 'Calibrations', 'Dimension', axis);
  const x = numberAt(calibration('0'), 'Scale');
  const y = numberAt(calibration('1'), 'Scale');
  const unit = textAt(view, little, find(calibration('0'), 'Units'));
  const microscope = find(best.entry, 'ImageTags', 'Microscope Info');
  const volts = numberAt(microscope, 'Voltage');
  const camera =
    numberAt(microscope, 'STEM Camera Length') ?? numberAt(microscope, 'Camera Length');
  return {
    ok: true,
    image: {
      width,
      height,
      data,
      pixelSize: unit !== '' && isPositive(x) && isPositive(y) ? { x, y, unit } : null,
      kV: isPositive(volts) ? volts / 1000 : null,
      cameraLengthMm: isPositive(camera) ? camera : null,
      notes,
    },
  };
}
