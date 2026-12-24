/** The UV-Vis tool shows one of three wizards; the choice is remembered in this browser. */
export type UvvisMode = 'spectra' | 'concentration' | 'film';

const KEY = 'uvvis-mode';

export function savedMode(): UvvisMode {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'concentration' || saved === 'film' ? saved : 'spectra';
  } catch {
    return 'spectra';
  }
}

export function saveMode(mode: UvvisMode): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // The choice just is not remembered.
  }
}
