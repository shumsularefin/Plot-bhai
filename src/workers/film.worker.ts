import { fitFilm, type FilmFit, type FilmModel } from '../core/xrd/film/fit';
import type { JobMessage } from '../modules/xrd/shared/runWorker';

export interface FilmRequest {
  theta: Float64Array;
  intensity: Float64Array;
  model: FilmModel;
}

export type FilmResponse = { fit: FilmFit | null };

/** The search tries tens of thousands of layer models, so it runs off the main thread. */
self.onmessage = ({ data }: MessageEvent<FilmRequest>) => {
  const post = (message: JobMessage<FilmResponse>) =>
    (self as unknown as Worker).postMessage(message);
  let last = 0;
  const fit = fitFilm(data.theta, data.intensity, data.model, {
    onProgress: (fraction) => {
      if (fraction - last < 0.02) return;
      last = fraction;
      post({ kind: 'progress', fraction });
    },
  });
  post({ kind: 'done', result: { fit } });
};
