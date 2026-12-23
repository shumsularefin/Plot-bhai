/*
 * Files dropped somewhere other than on the tool that reads them (the start page, or the wrong
 * tool) wait here until that tool's drop zone appears and takes them.
 */

/** Names the drop zone that takes the files. */
export type DropTarget =
  'xrd' | 'cif' | 'uvvis' | 'ftir' | 'tga' | 'dsc' | 'kinetics' | 'particles' | 'saed' | 'digitize';

const waiting = new Map<DropTarget, File[]>();

export function handOver(target: DropTarget, files: readonly File[]): void {
  waiting.set(target, [...(waiting.get(target) ?? []), ...files]);
}

/** Names of the files waiting for a drop zone that cannot take them yet. */
export function waitingFor(target: DropTarget): string[] {
  return (waiting.get(target) ?? []).map((f) => f.name);
}

/** The files waiting for a drop zone, once. */
export function takeOver(target: DropTarget): File[] | null {
  const files = waiting.get(target) ?? null;
  waiting.delete(target);
  return files;
}
