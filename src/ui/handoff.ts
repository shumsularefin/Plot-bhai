/*
 * Files dropped somewhere other than on the tool that reads them (the start page, or the wrong
 * tool) wait here until that tool's drop zone appears and takes them.
 */

/** Names the drop zone that takes the files. */
export type DropTarget =
  'xrd' | 'uvvis' | 'ftir' | 'tga' | 'dsc' | 'particles' | 'saed' | 'digitize';

let waiting: { target: DropTarget; files: File[] } | null = null;

export function handOver(target: DropTarget, files: readonly File[]): void {
  waiting = { target, files: [...files] };
}

/** The files waiting for a drop zone, once. */
export function takeOver(target: DropTarget): File[] | null {
  if (waiting?.target !== target) return null;
  const { files } = waiting;
  waiting = null;
  return files;
}
