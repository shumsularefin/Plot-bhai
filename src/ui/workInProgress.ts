import { saveTechnique } from '../modules/thermal/technique';
import { saveMode } from '../modules/uvvis/mode';
import { saveMode as saveXrdMode } from '../modules/xrd/mode';
import type { WizardState } from './wizard/types';

/*
 * What each analysis holds, in a few words, for the start page. The analyses themselves are in
 * IndexedDB and can be megabytes long; each one also notes here what is loaded, the step it is on
 * and when it last changed, so the start page does not have to read them.
 */

const KEY = 'plot-work';

/** What an analysis holds: the names of the loaded files, and the step on screen (from 0). */
export interface WorkSummary {
  names: string[];
  step: number;
}

export interface Work extends WorkSummary {
  /** Key of the saved analysis. */
  key: string;
  /** When it last changed, ms. */
  at: number;
}

interface Place {
  name: string;
  path: string;
  /** Selects this analysis in a tool that has several. */
  choose?: () => void;
}

/** Where each saved analysis is opened, by its key in IndexedDB. */
export const WORK_PLACES: Record<string, Place> = {
  'xrd-session': {
    name: 'XRD analysis',
    path: '/xrd',
    choose: () => saveXrdMode('powder'),
  },
  'xrd-stress-session': {
    name: 'XRD residual stress',
    path: '/xrd',
    choose: () => saveXrdMode('stress'),
  },
  'xrd-film-session': {
    name: 'XRD thin film',
    path: '/xrd',
    choose: () => saveXrdMode('film'),
  },
  'xrd-pdf-session': {
    name: 'XRD pair distribution',
    path: '/xrd',
    choose: () => saveXrdMode('pdf'),
  },
  'ftir-session': { name: 'FTIR analysis', path: '/ftir' },
  'uvvis-session': {
    name: 'UV-Vis band gap and spectra',
    path: '/uvvis',
    choose: () => saveMode('spectra'),
  },
  'uvvis-concentration-session': {
    name: 'UV-Vis concentration and kinetics',
    path: '/uvvis',
    choose: () => saveMode('concentration'),
  },
  'uvvis-film-session': {
    name: 'UV-Vis plasmon and thin film',
    path: '/uvvis',
    choose: () => saveMode('film'),
  },
  'thermal-session': {
    name: 'TGA (mass loss)',
    path: '/thermal',
    choose: () => saveTechnique('tga'),
  },
  'dsc-session': {
    name: 'DSC (heat flow)',
    path: '/thermal',
    choose: () => saveTechnique('dsc'),
  },
  'dsc-methods-session': {
    name: 'DSC: Cp, purity, OIT',
    path: '/thermal',
    choose: () => saveTechnique('dsc-methods'),
  },
  'kinetics-session': {
    name: 'Kinetics (several heating rates)',
    path: '/thermal',
    choose: () => saveTechnique('kinetics'),
  },
  'particles-session': { name: 'Particle size from images', path: '/particles' },
  'saed-session': { name: 'SAED patterns', path: '/saed' },
  'xrd-screenshot-session': { name: 'XRD pattern from a graph image', path: '/xrd/image' },
  'ftir-image-session': { name: 'FTIR spectrum from a graph image', path: '/ftir/image' },
  'uvvis-image-session': { name: 'UV-Vis spectrum from a graph image', path: '/uvvis/image' },
  'thermal-image-session': { name: 'Thermal curve from a graph image', path: '/thermal/image' },
};

/** Describes a wizard's state by the names of what is loaded; null when nothing is. */
export const workOf =
  <D>(names: (data: D) => readonly (string | undefined)[]) =>
  (state: WizardState<D>): WorkSummary | null => {
    const loaded = names(state.data).filter((n) => n !== undefined);
    return loaded.length > 0 ? { names: loaded, step: state.step } : null;
  };

/** "a.xy", "a.xy and b.xy", "a.xy, b.xy and 3 more". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

type Saved = Record<string, Omit<Work, 'key'>>;

function read(): Saved {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Saved) : {};
  } catch {
    return {};
  }
}

/** Notes what an analysis holds now; null forgets it. `at` defaults to now. */
export function recordWork(key: string, work: WorkSummary | null, at = Date.now()): void {
  if (!(key in WORK_PLACES)) return;
  const saved = new Map(Object.entries(read()));
  if (work) saved.set(key, { ...work, at });
  else saved.delete(key);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(saved)));
  } catch {
    // Storage can be full or blocked; the list on the start page is a convenience.
  }
}

/** The analyses that hold something, the last changed first. */
export function readWork(): Work[] {
  return Object.entries(read())
    .filter(
      ([key, w]) =>
        key in WORK_PLACES &&
        Array.isArray(w?.names) &&
        w.names.every((n) => typeof n === 'string') &&
        typeof w.step === 'number' &&
        typeof w.at === 'number',
    )
    .map(([key, w]) => ({ ...w, key }))
    .sort((a, b) => b.at - a.at);
}
