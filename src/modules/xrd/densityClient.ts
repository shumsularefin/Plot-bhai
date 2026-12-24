import type {
  CifSettings,
  DensityRequest,
  DensityResponse,
  PhaseDensity,
  PhaseRequest,
} from '../../workers/density.worker';

type Answer = DensityResponse | { kind: 'error'; error: string };
type Job = DensityRequest extends infer R
  ? R extends { id: number }
    ? Omit<R, 'id'>
    : never
  : never;

let worker: Worker | undefined;
let nextId = 1;
const waiting = new Map<number, (answer: Answer) => void>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../../workers/density.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = ({ data }: MessageEvent<DensityResponse>) => {
      waiting.get(data.id)?.(data);
      waiting.delete(data.id);
    };
    worker.onerror = () => {
      for (const resolve of waiting.values())
        resolve({ kind: 'error', error: 'the calculation stopped unexpectedly' });
      waiting.clear();
      worker?.terminate();
      worker = undefined;
    };
  }
  return worker;
}

const ask = (job: Job) =>
  new Promise<Answer>((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    getWorker().postMessage({ id, ...job } satisfies DensityRequest);
  });

/** Structure factors and density maps of a refined phase, or a plain reason there are none. */
export async function densityOf(request: PhaseRequest): Promise<PhaseDensity | { error: string }> {
  const answer = await ask({ kind: 'maps', request });
  return answer.kind === 'maps'
    ? answer.result
    : { error: answer.kind === 'error' ? answer.error : 'no maps came back' };
}

/** The refinement as CIF text, or a plain reason it could not be written. */
export async function cifOf(cif: CifSettings): Promise<string | { error: string }> {
  const answer = await ask({ kind: 'cif', cif });
  return answer.kind === 'cif'
    ? answer.text
    : { error: answer.kind === 'error' ? answer.error : 'no file came back' };
}
