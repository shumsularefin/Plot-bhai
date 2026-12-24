import type { FilmModel } from '../../../core/xrd/film/fit';
import type { FilmRequest, FilmResponse } from '../../../workers/film.worker';
import { runJob, type Job } from '../shared/runWorker';

/** Fits a layer model in a web worker. */
export function fitInWorker(
  theta: Float64Array,
  intensity: Float64Array,
  model: FilmModel,
  onProgress: (fraction: number) => void,
): Job<FilmResponse> {
  return runJob<FilmRequest, FilmResponse>(
    () =>
      new Worker(new URL('../../../workers/film.worker.ts', import.meta.url), { type: 'module' }),
    { theta, intensity, model },
    onProgress,
  );
}
