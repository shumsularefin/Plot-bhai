/** What a calculation worker posts back: progress from 0 to 1, then its result. */
export type JobMessage<R> = { kind: 'progress'; fraction: number } | { kind: 'done'; result: R };

export interface Job<R> {
  /** The result, or null when stopped or when the worker failed. */
  result: Promise<R | null>;
  stop: () => void;
}

/** Runs one calculation in its own web worker, which ends with the calculation. */
export function runJob<Q, R>(
  create: () => Worker,
  request: Q,
  onProgress: (fraction: number) => void,
): Job<R> {
  const worker = create();
  let finish: (value: R | null) => void = () => {};
  const result = new Promise<R | null>((resolve) => {
    finish = (value) => {
      worker.terminate();
      resolve(value);
    };
  });
  worker.onmessage = ({ data }: MessageEvent<JobMessage<R>>) => {
    if (data.kind === 'progress') onProgress(data.fraction);
    else finish(data.result);
  };
  worker.onerror = () => finish(null);
  worker.postMessage(request);
  return { result, stop: () => finish(null) };
}
