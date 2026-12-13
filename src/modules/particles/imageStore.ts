import { idbDelete, idbGet, idbSet } from '../../ui/persist/idb';

interface Stored {
  id: string;
  blob: Blob;
}

/** One stored image file per tool, kept in IndexedDB beside its saved state. */
export interface ImageStore {
  save: (id: string, blob: Blob) => Promise<void>;
  /** The stored file for this image id, or undefined when none is stored (or another image is). */
  load: (id: string) => Promise<Blob | undefined>;
  remove: () => Promise<void>;
}

/** The image file is kept in IndexedDB beside the saved state, once, so state writes stay small. */
export function imageStore(key: string): ImageStore {
  return {
    save: async (id, blob) => {
      await idbSet(key, { id, blob } satisfies Stored);
    },
    load: async (id) => {
      const stored = await idbGet<Stored>(key);
      return stored?.id === id ? stored.blob : undefined;
    },
    remove: async () => {
      await idbDelete(key);
    },
  };
}

const particles = imageStore('particles-image');

export const saveImage = particles.save;
export const loadStoredImage = particles.load;
export const removeImage = particles.remove;
