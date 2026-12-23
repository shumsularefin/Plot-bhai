import { useEffect, useState } from 'preact/hooks';
import { readWork, recordWork, type WorkSummary } from '../workInProgress';
import { idbDelete, idbGet, idbSet } from './idb';

/** Shape written to IndexedDB. The version lets a later stage discard incompatible data. */
interface Envelope<T> {
  version: number;
  value: T;
}

export type StoreStatus = 'loading' | 'ready' | 'unavailable';

export interface PersistedStore<T> {
  get(): T;
  set(next: T | ((previous: T) => T)): void;
  /** Replaces the state with the initial value and removes the saved copy. */
  reset(): void;
  subscribe(listener: () => void): () => void;
  status(): StoreStatus;
  /** What the state holds, or null when nothing is loaded (or the store was not told how to say). */
  describe(): WorkSummary | null;
  /** Resolves once the saved state (if any) has been read. */
  ready: Promise<void>;
  /** Writes any pending change immediately. */
  flush(): Promise<void>;
}

export interface PersistedStoreOptions<T> {
  key: string;
  version: number;
  initial: T;
  /** Delay before writing after a change, so fast typing causes one write. */
  debounceMs?: number;
  /**
   * Upgrades data saved with an older version. Return undefined to discard it. Without this,
   * data from any other version is discarded.
   */
  migrate?: (saved: unknown, savedVersion: number) => T | undefined;
  /** Says what a state holds, for the list of work in progress on the start page. */
  describe?: (state: T) => WorkSummary | null;
}

/**
 * In-memory state that is mirrored to IndexedDB, so a page refresh does not lose work.
 * If IndexedDB is unavailable the store keeps working in memory and reports "unavailable".
 */
export function createPersistedStore<T>(options: PersistedStoreOptions<T>): PersistedStore<T> {
  const { key, version, initial, debounceMs = 250, migrate, describe } = options;
  let state = initial;
  let status: StoreStatus = 'loading';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pendingWrite = false;
  const listeners = new Set<() => void>();

  const notify = () => listeners.forEach((listener) => listener());

  const write = async () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (!pendingWrite || status === 'unavailable') return;
    pendingWrite = false;
    try {
      await idbSet(key, { version, value: state } satisfies Envelope<T>);
      if (describe) recordWork(key, describe(state));
    } catch {
      status = 'unavailable';
      notify();
    }
  };

  const ready = idbGet<Envelope<T>>(key)
    .then((saved) => {
      // A change made while loading wins over the saved copy.
      if (saved && !pendingWrite) {
        const value =
          saved.version === version ? saved.value : migrate?.(saved.value, saved.version);
        if (value !== undefined) {
          state = value;
          // Work saved before the start page listed it.
          if (describe && !readWork().some((w) => w.key === key)) recordWork(key, describe(state));
        }
      }
      status = 'ready';
    })
    .catch(() => {
      status = 'unavailable';
    })
    .then(() => {
      notify();
      if (pendingWrite) void write();
    });

  return {
    get: () => state,
    set(next) {
      state = typeof next === 'function' ? (next as (previous: T) => T)(state) : next;
      pendingWrite = true;
      notify();
      if (status === 'loading') return;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => void write(), debounceMs);
    },
    reset() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      pendingWrite = false;
      state = initial;
      notify();
      if (describe) recordWork(key, null);
      if (status !== 'unavailable') idbDelete(key).catch(() => undefined);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    status: () => status,
    describe: () => describe?.(state) ?? null,
    ready,
    flush: write,
  };
}

/** Subscribes a component to a store. Also flushes pending writes when the page is hidden. */
export function useStore<T>(store: PersistedStore<T>): { state: T; status: StoreStatus } {
  const [, rerender] = useState(0);
  useEffect(() => {
    const unsubscribe = store.subscribe(() => rerender((n) => n + 1));
    const onHide = () => {
      if (document.visibilityState === 'hidden') void store.flush();
    };
    const onPageHide = () => void store.flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    // The store may have changed between first render and subscribing.
    rerender((n) => n + 1);
    return () => {
      unsubscribe();
      // A cleanup that Preact runs late (after a test environment is torn down) finds no document.
      globalThis.document?.removeEventListener('visibilitychange', onHide);
      globalThis.window?.removeEventListener('pagehide', onPageHide);
    };
  }, [store]);
  return { state: store.get(), status: store.status() };
}
