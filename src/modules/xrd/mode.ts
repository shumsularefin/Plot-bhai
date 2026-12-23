/** The XRD tool shows one of four wizards; the choice is remembered in this browser. */
export type XrdMode = 'powder' | 'stress' | 'film' | 'pdf';

const KEY = 'xrd-mode';

export function savedMode(): XrdMode {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'stress' || saved === 'film' || saved === 'pdf' ? saved : 'powder';
  } catch {
    return 'powder';
  }
}

export function saveMode(mode: XrdMode): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // The choice just is not remembered.
  }
}
