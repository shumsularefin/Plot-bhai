import { saveTechnique } from '../../modules/thermal/technique';
import { saveMode } from '../../modules/uvvis/mode';
import { saveMode as saveXrdMode } from '../../modules/xrd/mode';
import { handOver, type DropTarget } from '../handoff';
import type { ParsedSession } from '../persist/sessionFile';
import type { PersistedStore } from '../persist/persistedStore';
import type { WizardState } from '../wizard/types';
import { listNames, WORK_PLACES } from '../workInProgress';
import type { Destination } from './detected';

/*
 * Opens files in a tool from the start page: the tool is set to the step whose drop zone takes
 * them, the files wait for that zone, and the tool's own loading (with its own questions about
 * replacing work) does the rest. Tools are loaded only when they are needed.
 */

interface Opening {
  /** The button's words. */
  label: string;
  path: string;
  target: DropTarget;
  /** True when it takes several files at once. */
  several?: boolean;
  /** Shows the wizard and the step whose drop zone takes the files. */
  prepare: () => Promise<void>;
}

async function showStep<D>(store: PersistedStore<WizardState<D>>, step = 0): Promise<void> {
  // The saved work must be there first, or it would replace the step when it arrives.
  await store.ready;
  if (store.get().step !== step)
    store.set((s) => ({ ...s, step, furthest: Math.max(s.furthest, step) }));
}

const showReader = async (tool: 'xrd' | 'ftir' | 'uvvis' | 'thermal') => {
  const { SHOT_KEYS, storeFor } = await import('../../modules/digitize/shotStore');
  await showStep(storeFor(SHOT_KEYS[tool]));
};

export const OPENINGS: Record<Destination, Opening> = {
  xrd: {
    label: 'Open in XRD Analysis',
    path: '/xrd',
    target: 'xrd',
    several: true,
    prepare: async () => {
      saveXrdMode('powder');
      await showStep((await import('../../modules/xrd/xrdStore')).xrdStore);
    },
  },
  cif: {
    label: 'Add to XRD Analysis as a phase',
    path: '/xrd',
    target: 'cif',
    several: true,
    prepare: async () => {
      saveXrdMode('powder');
      const [{ xrdStore }, { xrdSteps }] = await Promise.all([
        import('../../modules/xrd/xrdStore'),
        import('../../modules/xrd/steps'),
      ]);
      await showStep(
        xrdStore,
        xrdSteps.findIndex((s) => s.id === 'material'),
      );
    },
  },
  ftir: {
    label: 'Open in FTIR & ATR',
    path: '/ftir',
    target: 'ftir',
    several: true,
    prepare: async () => showStep((await import('../../modules/ftir/ftirStore')).ftirStore),
  },
  uvvis: {
    label: 'Open in UV-Vis & Tauc',
    path: '/uvvis',
    target: 'uvvis',
    several: true,
    prepare: async () => {
      saveMode('spectra');
      await showStep((await import('../../modules/uvvis/uvvisStore')).uvvisStore);
    },
  },
  tga: {
    label: 'Open in TGA',
    path: '/thermal',
    target: 'tga',
    prepare: async () => {
      saveTechnique('tga');
      await showStep((await import('../../modules/thermal/tgaStore')).tgaStore);
    },
  },
  dsc: {
    label: 'Open in DSC',
    path: '/thermal',
    target: 'dsc',
    prepare: async () => {
      saveTechnique('dsc');
      await showStep((await import('../../modules/thermal/dsc/dscStore')).dscStore);
    },
  },
  kinetics: {
    label: 'Open all in Kinetics',
    path: '/thermal',
    target: 'kinetics',
    several: true,
    prepare: async () => {
      saveTechnique('kinetics');
      await showStep((await import('../../modules/thermal/kinetics/kineticsStore')).kineticsStore);
    },
  },
  particles: {
    label: 'Open in Particle Size',
    path: '/particles',
    target: 'particles',
    prepare: async () =>
      showStep((await import('../../modules/particles/particleStore')).particleStore),
  },
  saed: {
    label: 'Open in SAED',
    path: '/saed',
    target: 'saed',
    prepare: async () => showStep((await import('../../modules/saed/store')).saedStore),
  },
  'image-xrd': {
    label: 'Digitize an XRD pattern',
    path: '/xrd/image',
    target: 'digitize',
    prepare: () => showReader('xrd'),
  },
  'image-ftir': {
    label: 'Digitize an FTIR spectrum',
    path: '/ftir/image',
    target: 'digitize',
    prepare: () => showReader('ftir'),
  },
  'image-uvvis': {
    label: 'Digitize a UV-Vis spectrum',
    path: '/uvvis/image',
    target: 'digitize',
    prepare: () => showReader('uvvis'),
  },
  'image-thermal': {
    label: 'Digitize a TGA or DSC curve',
    path: '/thermal/image',
    target: 'digitize',
    prepare: () => showReader('thermal'),
  },
};

/** Opens a tool with the files. The caller keeps the files until this has succeeded. */
export async function openFiles(to: Destination, files: readonly File[]): Promise<void> {
  const { path, target, prepare } = OPENINGS[to];
  await prepare();
  handOver(target, files);
  window.location.hash = path;
}

/** Puts a saved session in its store. Returns why it was not opened, or null when it was. */
type SessionOpener = (text: string) => Promise<string | null>;

const KEPT = 'Not opened. The analysis you have now is unchanged.';

function opener<D>(
  key: string,
  load: () => Promise<{
    store: PersistedStore<WizardState<D>>;
    parse: (text: string) => ParsedSession<D>;
  }>,
): SessionOpener {
  return async (text) => {
    const { store, parse } = await load();
    const parsed = parse(text);
    if (!parsed.ok) return parsed.reason;
    await store.ready;
    const now = store.describe();
    const name = WORK_PLACES[key]?.name ?? 'This tool';
    if (
      now &&
      !window.confirm(
        `Open the session? ${name} now holds ${listNames(now.names)}, which the session replaces. To keep that analysis, cancel, open the tool and save its own session file first.`,
      )
    )
      return KEPT;
    store.set(parsed.state);
    await store.flush();
    return null;
  };
}

/** The saved sessions this site writes, by the kind in the file, which is also the store's key. */
const SESSIONS: Record<string, SessionOpener> = {
  'xrd-session': opener('xrd-session', async () => {
    const [{ xrdStore }, { parseSession }] = await Promise.all([
      import('../../modules/xrd/xrdStore'),
      import('../../modules/xrd/session'),
    ]);
    return { store: xrdStore, parse: parseSession };
  }),
  'xrd-stress-session': opener('xrd-stress-session', async () => {
    const [{ stressStore }, { stressSession }] = await Promise.all([
      import('../../modules/xrd/stress/stressStore'),
      import('../../modules/xrd/stress/session'),
    ]);
    return { store: stressStore, parse: stressSession.parse };
  }),
  'xrd-film-session': opener('xrd-film-session', async () => {
    const [{ filmStore }, { filmSession }] = await Promise.all([
      import('../../modules/xrd/film/filmStore'),
      import('../../modules/xrd/film/session'),
    ]);
    return { store: filmStore, parse: filmSession.parse };
  }),
  'xrd-pdf-session': opener('xrd-pdf-session', async () => {
    const [{ pdfStore }, { pdfSession }] = await Promise.all([
      import('../../modules/xrd/pdf/pdfStore'),
      import('../../modules/xrd/pdf/session'),
    ]);
    return { store: pdfStore, parse: pdfSession.parse };
  }),
  'ftir-session': opener('ftir-session', async () => {
    const [{ ftirStore }, { ftirSession }] = await Promise.all([
      import('../../modules/ftir/ftirStore'),
      import('../../modules/ftir/session'),
    ]);
    return { store: ftirStore, parse: ftirSession.parse };
  }),
  'uvvis-session': opener('uvvis-session', async () => {
    const [{ uvvisStore }, { uvvisSession }] = await Promise.all([
      import('../../modules/uvvis/uvvisStore'),
      import('../../modules/uvvis/session'),
    ]);
    return { store: uvvisStore, parse: uvvisSession.parse };
  }),
  'uvvis-concentration-session': opener('uvvis-concentration-session', async () => {
    const [{ concentrationStore }, { concentrationSession }] = await Promise.all([
      import('../../modules/uvvis/concentration/concentrationStore'),
      import('../../modules/uvvis/concentration/session'),
    ]);
    return { store: concentrationStore, parse: concentrationSession.parse };
  }),
  'uvvis-film-session': opener('uvvis-film-session', async () => {
    const [{ filmStore }, { filmSession }] = await Promise.all([
      import('../../modules/uvvis/film/filmStore'),
      import('../../modules/uvvis/film/session'),
    ]);
    return { store: filmStore, parse: filmSession.parse };
  }),
  'thermal-session': opener('thermal-session', async () => {
    const [{ tgaStore }, { thermalSession }] = await Promise.all([
      import('../../modules/thermal/tgaStore'),
      import('../../modules/thermal/session'),
    ]);
    return { store: tgaStore, parse: thermalSession.parse };
  }),
  'dsc-session': opener('dsc-session', async () => {
    const [{ dscStore }, { dscSession }] = await Promise.all([
      import('../../modules/thermal/dsc/dscStore'),
      import('../../modules/thermal/dsc/session'),
    ]);
    return { store: dscStore, parse: dscSession.parse };
  }),
  'dsc-methods-session': opener('dsc-methods-session', async () => {
    const [{ dscMethodsStore }, { dscMethodsSession }] = await Promise.all([
      import('../../modules/thermal/dscMethods/dscMethodsStore'),
      import('../../modules/thermal/dscMethods/session'),
    ]);
    return { store: dscMethodsStore, parse: dscMethodsSession.parse };
  }),
  'kinetics-session': opener('kinetics-session', async () => {
    const [{ kineticsStore }, { kineticsSession }] = await Promise.all([
      import('../../modules/thermal/kinetics/kineticsStore'),
      import('../../modules/thermal/kinetics/session'),
    ]);
    return { store: kineticsStore, parse: kineticsSession.parse };
  }),
  'particles-session': opener('particles-session', async () => {
    const [{ particleStore }, { particleSession }] = await Promise.all([
      import('../../modules/particles/particleStore'),
      import('../../modules/particles/session'),
    ]);
    return { store: particleStore, parse: particleSession.parse };
  }),
  'saed-session': opener('saed-session', async () => {
    const [{ saedStore }, { saedSession }] = await Promise.all([
      import('../../modules/saed/store'),
      import('../../modules/saed/session'),
    ]);
    return { store: saedStore, parse: saedSession.parse };
  }),
};

/** Opens a session file in its tool. Returns why it was not opened, or null. */
export async function openSession(kind: string, file: File): Promise<string | null> {
  const open = SESSIONS[kind];
  const place = WORK_PLACES[kind];
  if (!open || !place) return `This site has no tool for a session of the kind "${kind}".`;
  const problem = await open(await file.text());
  if (problem !== null) return problem;
  place.choose?.();
  window.location.hash = place.path;
  return null;
}
