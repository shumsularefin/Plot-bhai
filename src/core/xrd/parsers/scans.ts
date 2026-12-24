import { decodeText } from '../../text/bytes';
import { baseName, importText } from '../import';
import type { Pattern } from '../types';
import { parseNumber } from './numbers';
import { looksLikeRas } from './ras';
import { attribute, elements, firstText } from './xml';
import { looksLikeXrdml } from './xrdml';

/*
 * Every scan of a text instrument file with the position of the other axes, for measurements that
 * put several scans in one file (stress tilts) or scan ω with 2θ held (rocking curves). The powder
 * readers take only the first 2θ scan; here the file is cut into one-scan files that they read.
 * - PANalytical XRDML: <positions axis="Psi"> (or Chi, Omega, Phi) holds a <commonPosition>, or a
 *   <startPosition> and <endPosition> when the axis moves.
 * - Rigaku RAS: *MEAS_COND_AXIS_NAME_INTERNAL-n and *MEAS_COND_AXIS_POSITION-n in each header.
 */

export interface FileScan {
  pattern: Omit<Pattern, 'id'>;
  /** Axis scanned: '2theta' (also θ–2θ) or 'omega' with 2θ held. */
  axis: '2theta' | 'omega';
  /** Positions of the axes that stood still, degrees, by lower-case name (psi, chi, omega, phi). */
  positions: Record<string, number>;
  /** ω − θ at the middle of a 2θ scan, degrees, when the file gives ω. */
  omegaOffsetDeg: number | null;
}

export type ScansResult = { ok: true; scans: FileScan[] } | { ok: false; error: string };

const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** Reads every scan, or null when the format is not one this reader knows (use the usual reader). */
export function readScans(name: string, bytes: Uint8Array): ScansResult | null {
  const text = decodeText(bytes, /\.ras$/i.test(name) ? 'latin1' : 'utf-8');
  if (looksLikeXrdml(text)) return xrdmlScans(name, text);
  if (looksLikeRas(text)) return rasScans(name, text);
  return null;
}

function xrdmlScans(name: string, text: string): ScansResult {
  const wavelength = elements(text, 'kAlpha1')[0];
  const head = wavelength ? `<kAlpha1 ${wavelength.attrs}>${wavelength.body}</kAlpha1>` : '';
  const found = elements(text, 'scan');
  const scans: FileScan[] = [];
  let error = 'This XRDML file contains no scan data.';
  found.forEach((scan, i) => {
    const positions: Record<string, number> = {};
    const moving: Record<string, [number, number]> = {};
    for (const p of elements(scan.body, 'positions')) {
      const axis = (attribute(p.attrs, 'axis') ?? '').toLowerCase();
      const common = parseNumber(firstText(p.body, 'commonPosition') ?? '');
      const start = parseNumber(firstText(p.body, 'startPosition') ?? '');
      const end = parseNumber(firstText(p.body, 'endPosition') ?? '');
      if (Number.isFinite(common)) positions[axis] = common;
      else if (Number.isFinite(start) && Number.isFinite(end)) {
        if (start === end) positions[axis] = start;
        else moving[axis] = [start, end];
      }
    }
    const omegaScan = moving.omega !== undefined && moving['2theta'] === undefined;
    let body = scan.body;
    // The powder reader takes the axis called 2Theta as x; for a rocking curve that is ω.
    if (omegaScan)
      body = body
        .replace(/axis\s*=\s*"2Theta"/g, 'axis="Held2Theta"')
        .replace(/axis\s*=\s*"Omega"/g, 'axis="2Theta"');
    const label = found.length > 1 ? `${baseName(name)} scan ${i + 1}` : baseName(name);
    const result = importText(
      label,
      `<xrdMeasurement>${head}<scan ${scan.attrs}>${body}</scan></xrdMeasurement>`,
      'xrdml',
    );
    if (!result.ok) {
      error = result.error;
      return;
    }
    const tt = moving['2theta'];
    const om = moving.omega;
    const offset =
      tt && om
        ? (om[0] + om[1]) / 2 - (tt[0] + tt[1]) / 4
        : tt && positions.omega !== undefined
          ? positions.omega - (tt[0] + tt[1]) / 4
          : null;
    scans.push({
      pattern: { ...result.pattern, name: label },
      axis: omegaScan ? 'omega' : '2theta',
      positions,
      omegaOffsetDeg: offset === null ? null : round(offset),
    });
  });
  return scans.length > 0 ? { ok: true, scans } : { ok: false, error };
}

function rasScans(name: string, text: string): ScansResult {
  const blocks = text.split(/^\s*\*RAS_HEADER_START/m).slice(1);
  const scans: FileScan[] = [];
  let error = 'This .ras file contains no data block.';
  blocks.forEach((block, i) => {
    const header = new Map<string, string>();
    for (const m of block.matchAll(/^\s*\*(\S+)[ \t]+"?(.*?)"?[ \t]*\r?$/gm))
      header.set(m[1] as string, m[2] as string);
    const positions: Record<string, number> = {};
    for (const [key, value] of header) {
      const n = /^MEAS_COND_AXIS_NAME_INTERNAL-(\d+)$/.exec(key)?.[1];
      const at = n === undefined ? NaN : Number(header.get(`MEAS_COND_AXIS_POSITION-${n}`) || NaN);
      if (Number.isFinite(at)) positions[value.toLowerCase()] = at;
    }
    const label = blocks.length > 1 ? `${baseName(name)} scan ${i + 1}` : baseName(name);
    const result = importText(label, `*RAS_DATA_START\n*RAS_HEADER_START${block}`, 'ras');
    if (!result.ok) {
      error = result.error;
      return;
    }
    const scanned = header.get('MEAS_SCAN_AXIS_X_INTERNAL') ?? header.get('MEAS_SCAN_AXIS_X') ?? '';
    const omega = /^omega$/i.test(scanned);
    scans.push({
      pattern: {
        ...result.pattern,
        name: label,
        notes: omega
          ? result.pattern.notes.filter((m) => !m.text.startsWith('The scan axis'))
          : result.pattern.notes,
      },
      axis: omega ? 'omega' : '2theta',
      positions,
      omegaOffsetDeg: null,
    });
  });
  return scans.length > 0 ? { ok: true, scans } : { ok: false, error };
}

/** Tilt ψ of a stress scan: the ψ (or χ) axis when it is set, otherwise ω − θ; null when unknown. */
export function tiltOf(scan: FileScan): { psiDeg: number; mode: 'chi' | 'omega' } | null {
  const tilt = scan.positions.psi ?? scan.positions.chi;
  if (tilt !== undefined && Math.abs(tilt) > 0.05) return { psiDeg: tilt, mode: 'chi' };
  const offset = scan.omegaOffsetDeg;
  if (offset !== null && Math.abs(offset) > 0.05) return { psiDeg: offset, mode: 'omega' };
  return tilt !== undefined || offset !== null ? { psiDeg: 0, mode: 'chi' } : null;
}
