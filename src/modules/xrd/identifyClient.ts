import type {
  IdentificationInput,
  IdentificationResult,
} from '../../core/xrd/reference/identification';
import type { IdentifyRequest, IdentifyResponse } from '../../workers/identify.worker';

let worker: Worker | undefined;
let nextId = 1;
let settle: ((result: IdentificationResult | null) => void) | undefined;

/** Stops a running search; the library is read again from the browser's cache next time. */
export function stopIdentification(): void {
  worker?.terminate();
  worker = undefined;
  settle?.(null);
  settle = undefined;
}

/**
 * Searches the phase library in a web worker, which is kept between searches so that the library
 * is read once. A new request replaces the one running; resolves with null when stopped or when the
 * worker fails.
 */
export function identifyInWorker(
  input: IdentificationInput,
  onProgress: (fraction: number) => void,
): Promise<IdentificationResult | null> {
  if (settle) stopIdentification();
  const current = (worker ??= new Worker(
    new URL('../../workers/identify.worker.ts', import.meta.url),
    { type: 'module' },
  ));
  const id = nextId++;
  return new Promise((resolve) => {
    settle = resolve;
    current.onmessage = ({ data }: MessageEvent<IdentifyResponse>) => {
      if (data.id !== id) return;
      if (data.kind === 'progress') onProgress(data.fraction);
      else {
        settle = undefined;
        resolve(data.result);
      }
    };
    current.onerror = () => stopIdentification();
    current.postMessage({ id, input } satisfies IdentifyRequest);
  });
}
