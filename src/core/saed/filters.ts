/*
 * Preparing a real pattern for the radial profile.
 *
 * Diffuse background (white top-hat). Patterns of nanoparticles are often spotty: each ring is a
 * scatter of small bright spots over a broad halo from the direct beam and inelastic scattering.
 * Averaged around a circle, the halo dominates and the rings are faint bumps on its slope. The
 * white top-hat, I − (I ∘ B), removes everything wider than the structuring element B (a square of
 * side s) and keeps what is narrower: the spots, and rings narrower than s across
 * (P. Soille, Morphological Image Analysis, 2nd ed., Springer 2003, section 4.4). The opening
 * I ∘ B is an erosion (minimum over B) followed by a dilation (maximum over B), each computed as
 * two one-dimensional passes with the algorithm of M. van Herk, Pattern Recognit. Lett. 13
 * (1992) 517–521, in three comparisons per pixel whatever the window. Pixels that are left out of
 * the analysis (a beam stop, a label) are filled in first, so that their edges do not show in the
 * pixels next to them. A pattern looks the same half a turn away (Friedel's law), so each takes the
 * grey level of the pixel opposite the centre, or a quarter turn away when that is left out too,
 * or of the nearest usable pixel further out when the whole circle is hidden.
 *
 * Annotations. Scale bars and their labels are burned into exported images in pure white. A
 * connected group of near-white pixels (grey level ≥ 250) larger than a diffraction spot, away
 * from the centre, is taken as an annotation, with any smaller group within that size of it (the
 * dots and superscripts of a label), and their bounding boxes (plus a margin) are left out of
 * the profile. In an image deeper than 8 bits only pixels at its highest value count as white.
 * The saturated direct beam is also such a group, but it lies inside the inner radius
 * and is left alone.
 */

import { connectedComponents } from '../particles/detect/label';

/** Running minimum (or maximum) over windows of `size` along a line of n values, centred. */
function runningExtreme(
  src: Float32Array,
  dst: Float32Array,
  n: number,
  start: number,
  stride: number,
  size: number,
  max: boolean,
  g: Float32Array,
  h: Float32Array,
): void {
  const pick = max ? Math.max : Math.min;
  const half = size >> 1;
  // Padded so every window is full: the edge value repeats beyond the ends.
  const m = n + size - 1;
  const at = (i: number) => src[start + Math.min(n - 1, Math.max(0, i - half)) * stride] as number;
  for (let i = 0; i < m; i++) g[i] = i % size === 0 ? at(i) : pick(g[i - 1] as number, at(i));
  for (let i = m - 1; i >= 0; i--)
    h[i] = i === m - 1 || (i + 1) % size === 0 ? at(i) : pick(h[i + 1] as number, at(i));
  for (let i = 0; i < n; i++)
    dst[start + i * stride] = pick(h[i] as number, g[i + size - 1] as number);
}

/** Minimum or maximum over a size × size square centred on each pixel. */
function squareFilter(
  data: Float32Array,
  width: number,
  height: number,
  size: number,
  max: boolean,
): Float32Array {
  const tmp = new Float32Array(data.length);
  const out = new Float32Array(data.length);
  const buf = Math.max(width, height) + size;
  const g = new Float32Array(buf);
  const h = new Float32Array(buf);
  for (let y = 0; y < height; y++) runningExtreme(data, tmp, width, y * width, 1, size, max, g, h);
  for (let x = 0; x < width; x++) runningExtreme(tmp, out, height, x, width, size, max, g, h);
  return out;
}

/** White top-hat I − opening(I) with a square of side `size` (odd, pixels); never negative. */
export function whiteTopHat(
  data: ArrayLike<number>,
  width: number,
  height: number,
  size: number,
): Float32Array {
  const s = Math.max(3, Math.round(size) | 1);
  const src = Float32Array.from(data);
  const opened = squareFilter(squareFilter(src, width, height, s, false), width, height, s, true);
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++)
    out[i] = Math.max(0, (src[i] as number) - (opened[i] as number));
  return out;
}

/**
 * A copy with the pixels that are 0 in `mask` filled from the same circle about the centre: half a
 * turn away, else a quarter turn either way, else from the nearest usable pixel further out in the
 * same direction.
 */
export function fillFromCircle(
  data: ArrayLike<number>,
  width: number,
  height: number,
  centre: { x: number; y: number },
  mask: Uint8Array,
): Float32Array {
  const out = Float32Array.from(data);
  /** The usable pixel at an offset from the centre, or −1. */
  const at = (dx: number, dy: number): number => {
    const x = Math.floor(centre.x + dx);
    const y = Math.floor(centre.y + dy);
    const i = y * width + x;
    return x >= 0 && y >= 0 && x < width && y < height && mask[i] ? i : -1;
  };
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      if (mask[i]) continue;
      const dx = x + 0.5 - centre.x;
      const dy = y + 0.5 - centre.y;
      let from = at(-dx, -dy);
      if (from < 0) from = at(-dy, dx);
      if (from < 0) from = at(dy, -dx);
      const r = Math.sqrt(dx * dx + dy * dy);
      for (let s = r + 1; from < 0 && s < width + height; s++) {
        const k = r > 0 ? s / r : 0;
        from = r > 0 ? at(k * dx, k * dy) : at(s, 0);
      }
      if (from >= 0) out[i] = data[from] as number;
    }
  return out;
}

export interface AnnotationBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Boxes around burned-in annotations: groups of pixels at grey level ≥ 250 whose bounding box is
 * at least `minSize` pixels across, outside `keepRadius` of the centre. Returned in pixels of the
 * image, margin included.
 */
export function findAnnotations(
  data: ArrayLike<number>,
  width: number,
  height: number,
  centre: { x: number; y: number },
  options: {
    minSize: number;
    keepRadius: number;
    margin?: number;
    white?: number;
    /** Do not start an annotation from a solid round group: in a spot pattern, a saturated spot. */
    keepDiscs?: boolean;
  },
): AnnotationBox[] {
  const white = options.white ?? 250;
  const bright = new Uint8Array(width * height);
  for (let i = 0; i < bright.length; i++) bright[i] = (data[i] as number) >= white ? 1 : 0;
  const { labels, count } = connectedComponents(bright, width, height);
  const area = new Int32Array(count + 1);
  const box = Array.from({ length: count + 1 }, () => ({
    x0: Infinity,
    y0: Infinity,
    x1: -Infinity,
    y1: -Infinity,
  }));
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i] as number;
    if (!l) continue;
    area[l] = (area[l] as number) + 1;
    const x = i % width;
    const y = (i - x) / width;
    const b = box[l] as AnnotationBox;
    if (x < b.x0) b.x0 = x;
    if (x > b.x1) b.x1 = x;
    if (y < b.y0) b.y0 = y;
    if (y > b.y1) b.y1 = y;
  }
  const margin = options.margin ?? 4;
  const valid = (b: AnnotationBox) => {
    // Nearest point of the box to the centre.
    const nx = Math.max(b.x0, Math.min(centre.x, b.x1 + 1));
    const ny = Math.max(b.y0, Math.min(centre.y, b.y1 + 1));
    return Math.hypot(nx - centre.x, ny - centre.y) >= options.keepRadius;
  };
  const size = (b: AnnotationBox) => Math.max(b.x1 - b.x0, b.y1 - b.y0) + 1;
  // A disc fills π/4 of its box; letters and bars are open or long.
  const isDisc = (b: AnnotationBox, pixels: number) => {
    const w = b.x1 - b.x0 + 1;
    const h = b.y1 - b.y0 + 1;
    return Math.max(w, h) < 1.5 * Math.min(w, h) && pixels > 0.65 * w * h;
  };
  const discs = new Set(
    options.keepDiscs ? box.filter((b, l) => b.x1 >= b.x0 && isDisc(b, area[l] as number)) : [],
  );
  const all = box.slice(1).filter((b) => b.x1 >= b.x0 && valid(b));
  const taken = all.map((b) => size(b) >= options.minSize && !discs.has(b));
  // Small pieces of the same label (dots, superscripts, the gap in a letter) lie within one
  // annotation size of a large piece: they are taken too, until no more join.
  const gap = options.minSize;
  const near = (a: AnnotationBox, b: AnnotationBox) =>
    a.x0 - gap <= b.x1 && b.x0 - gap <= a.x1 && a.y0 - gap <= b.y1 && b.y0 - gap <= a.y1;
  for (let grew = true; grew;) {
    grew = false;
    all.forEach((b, i) => {
      if (taken[i]) return;
      if (all.some((a, j) => taken[j] && near(a, b))) {
        taken[i] = true;
        grew = true;
      }
    });
  }
  return all
    .filter((_, i) => taken[i])
    .map((b) => ({
      x0: Math.max(0, b.x0 - margin),
      y0: Math.max(0, b.y0 - margin),
      x1: Math.min(width - 1, b.x1 + margin),
      y1: Math.min(height - 1, b.y1 + margin),
    }));
}

/** 1 where a pixel is used, 0 inside any of the boxes. */
export function maskOutside(
  boxes: readonly AnnotationBox[],
  width: number,
  height: number,
): Uint8Array {
  const mask = new Uint8Array(width * height).fill(1);
  for (const b of boxes)
    for (let y = b.y0; y <= b.y1; y++) mask.fill(0, y * width + b.x0, y * width + b.x1 + 1);
  return mask;
}

export interface ScaleBarGuess {
  /** Ends of the bar, image pixels. */
  p1: { x: number; y: number };
  p2: { x: number; y: number };
}

/**
 * The scale bar burned into an exported pattern: the longest horizontal run of near-white pixels
 * (grey level ≥ 250), at least `minFraction` of the image width and at most `maxThickness` rows
 * thick, away from the centre. The bar is measured from end to end of the line, end ticks
 * included, as most microscope software draws a bar of the stated length; check it against your software. Returns null when
 * there is no such run.
 */
export function findScaleBar(
  data: ArrayLike<number>,
  width: number,
  height: number,
  centre: { x: number; y: number } | null,
  options: {
    minFraction?: number;
    maxThickness?: number;
    keepRadius?: number;
    white?: number;
  } = {},
): ScaleBarGuess | null {
  const minLength = Math.max(20, (options.minFraction ?? 0.08) * width);
  const maxThickness = options.maxThickness ?? Math.max(6, Math.round(0.012 * height));
  const keep = options.keepRadius ?? 0.1 * Math.min(width, height);
  const white = options.white ?? 250;
  const bright = (x: number, y: number) => (data[y * width + x] as number) >= white;
  // Longest run of each row.
  const runs: { x0: number; x1: number }[] = [];
  for (let y = 0; y < height; y++) {
    let best = { x0: 0, x1: -1 };
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const on = x < width && bright(x, y);
      if (on && start < 0) start = x;
      if (!on && start >= 0) {
        if (x - 1 - start > best.x1 - best.x0) best = { x0: start, x1: x - 1 };
        start = -1;
      }
    }
    runs.push(best);
  }
  let found: { y0: number; y1: number; x0: number; x1: number } | null = null;
  for (let y = 0; y < height;) {
    const r = runs[y] as { x0: number; x1: number };
    if (r.x1 - r.x0 + 1 < minLength) {
      y++;
      continue;
    }
    // Rows of the same bar: runs that overlap this one almost entirely.
    let y1 = y;
    while (y1 + 1 < height) {
      const n = runs[y1 + 1] as { x0: number; x1: number };
      if (Math.abs(n.x0 - r.x0) > 3 || Math.abs(n.x1 - r.x1) > 3) break;
      y1++;
    }
    const thick = y1 - y + 1;
    const mid = (y + y1) / 2;
    const nearCentre =
      centre !== null &&
      Math.abs(mid - centre.y) < keep &&
      r.x0 - keep < centre.x &&
      centre.x < r.x1 + keep;
    if (thick <= maxThickness && !nearCentre && (!found || r.x1 - r.x0 > found.x1 - found.x0))
      found = { y0: y, y1, x0: r.x0, x1: r.x1 };
    y = y1 + 1;
  }
  if (!found) return null;
  const y = (found.y0 + found.y1 + 1) / 2;
  return { p1: { x: found.x0, y }, p2: { x: found.x1 + 1, y } };
}
