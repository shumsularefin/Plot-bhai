import { useEffect, useRef, useState } from 'preact/hooks';
import type { Job } from './runWorker';

/** Runs one calculation at a time from a component, with its progress, a stop and a failure text. */
export function useJob() {
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const job = useRef<Job<unknown> | null>(null);
  useEffect(() => () => job.current?.stop(), []);
  const stop = () => job.current?.stop();
  const run = <R>(
    start: (onProgress: (f: number) => void) => Job<R>,
    done: (result: R) => void,
  ) => {
    stop();
    setFailed(false);
    setProgress(0);
    let stopped = false;
    const next = start(setProgress);
    const current: Job<unknown> = {
      result: next.result,
      stop: () => {
        stopped = true;
        next.stop();
      },
    };
    job.current = current;
    void next.result.then((result) => {
      if (job.current !== current) return;
      job.current = null;
      setProgress(null);
      if (result !== null) done(result);
      else setFailed(!stopped);
    });
  };
  return { progress, failed, run, stop };
}
