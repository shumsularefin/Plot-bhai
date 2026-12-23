import type { Point } from '../../core/particles/geometry';
import type { DecodedImage } from '../particles/decode';
import { displaySource, type ImageDisplay } from '../particles/display';

/**
 * A canvas holding the pattern (working copy size), in the brightness chosen for the screen, to draw
 * marks on for a PNG.
 */
export function patternCanvas(image: DecodedImage, display: ImageDisplay = 'normal') {
  const { width, height } = image.source as { width: number; height: number };
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A canvas is not available in this browser.');
  ctx.drawImage(displaySource(image, display), 0, 0, width, height);
  // Line widths and text keep their look on large images.
  const unit = Math.max(1, Math.max(width, height) / 1000);
  ctx.font = `${Math.round(13 * unit)}px sans-serif`;
  ctx.textBaseline = 'bottom';
  return { canvas, ctx, unit, /** Canvas pixels per original pixel. */ k: width / image.width };
}

/** A red cross on the direct beam. */
export function drawCentre(ctx: CanvasRenderingContext2D, centre: Point, k: number, unit: number) {
  ctx.strokeStyle = '#ff3b3b';
  ctx.lineWidth = 2 * unit;
  ctx.beginPath();
  ctx.moveTo(centre.x * k - 10 * unit, centre.y * k);
  ctx.lineTo(centre.x * k + 10 * unit, centre.y * k);
  ctx.moveTo(centre.x * k, centre.y * k - 10 * unit);
  ctx.lineTo(centre.x * k, centre.y * k + 10 * unit);
  ctx.stroke();
}

/** Text with a black edge, readable on any pattern. */
export function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  unit: number,
) {
  ctx.lineWidth = 3 * unit;
  ctx.strokeStyle = '#000000';
  ctx.fillStyle = '#ffff00';
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

export async function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The image is too large for this browser.');
  return blob;
}
