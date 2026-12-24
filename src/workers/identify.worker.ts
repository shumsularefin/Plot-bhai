import {
  runIdentification,
  type IdentificationInput,
  type IdentificationResult,
} from '../core/xrd/reference/identification';
import {
  decodeLibrary,
  type IdentificationFile,
  type LibraryPhase,
} from '../core/xrd/reference/library';
import libraryUrl from '../../data/reference/identification.json?url';

export interface IdentifyRequest {
  id: number;
  input: IdentificationInput;
}

export type IdentifyResponse =
  | { id: number; kind: 'progress'; fraction: number }
  | { id: number; kind: 'done'; result: IdentificationResult };

/** The library (a few hundred kB) is downloaded by the first search and kept for the next. */
let library: Promise<LibraryPhase[]> | undefined;
const loadLibrary = () =>
  (library ??= fetch(libraryUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`answered ${response.status}`);
      return response.json() as Promise<IdentificationFile>;
    })
    .then(decodeLibrary));

self.onmessage = async ({ data }: MessageEvent<IdentifyRequest>) => {
  const post = (message: IdentifyResponse) => (self as unknown as Worker).postMessage(message);
  let phases: LibraryPhase[];
  try {
    phases = await loadLibrary();
  } catch {
    library = undefined;
    const reason =
      'The phase library could not be loaded. Check your connection and try again; once loaded, it also works offline.';
    post({ id: data.id, kind: 'done', result: { ok: false, reason } });
    return;
  }
  let last = 0;
  try {
    const result = runIdentification(data.input, phases, (fraction) => {
      if (fraction - last < 0.03) return;
      last = fraction;
      post({ id: data.id, kind: 'progress', fraction });
    });
    post({ id: data.id, kind: 'done', result });
  } catch {
    const reason = 'Something went wrong while searching. Check the pattern in the Clean step.';
    post({ id: data.id, kind: 'done', result: { ok: false, reason } });
  }
};
