import type { Destination, Detected } from './detected';
import { OPENINGS } from './openIn';

/** A file from the start page with what it was found to be. */
export interface Dropped {
  id: number;
  file: File;
  found: Detected;
  /** Why opening it did not work. */
  problem?: string;
}

/** Files of one kind, which go to the same place. `found` is that of the first. */
export interface FileGroup {
  key: string;
  files: Dropped[];
  found: Detected;
}

/** Puts files of one kind together. Pictures, sessions and unreadable files stay on their own. */
export function groupFiles(files: readonly Dropped[]): FileGroup[] {
  const groups = new Map<string, FileGroup>();
  for (const dropped of files) {
    const { found } = dropped;
    const together =
      !found.session &&
      found.matches.some((m) => OPENINGS[m.to].several || m.to === 'tga' || m.to === 'dsc');
    const key = together
      ? `${found.sure ? 'sure' : 'ask'} ${found.matches.map((m) => m.to).join(' ')}`
      : `file ${dropped.id}`;
    const group = groups.get(key);
    if (group) group.files.push(dropped);
    else groups.set(key, { key, files: [dropped], found });
  }
  return [...groups.values()];
}

/** True when nothing has to be asked: one place, and it takes all the files. */
export function isSettled({ files, found }: FileGroup): boolean {
  if (!found.sure) return false;
  const to = found.matches[0]?.to;
  return files.length === 1 || (to !== undefined && OPENINGS[to].several === true);
}

export interface Option {
  to: Destination[];
  reason: string;
}

/** Each file with its own reason; the first three when there are many. */
const reasonsFor = (files: readonly Dropped[], to: Destination) =>
  files
    .slice(0, 3)
    .map((d) => `${d.file.name}: ${d.found.matches.find((m) => m.to === to)?.reason ?? ''}`)
    .join(' ');

/** The places offered for a group, the likeliest first; places with one reason are one option. */
export function optionsOf({ files, found }: FileGroup): Option[] {
  const only = found.matches[0]?.to;
  if (found.sure && files.length > 1 && (only === 'tga' || only === 'dsc'))
    return [
      {
        to: ['kinetics'],
        reason: 'If they are runs of the same sample at different heating rates.',
      },
      { to: [only], reason: 'One run at a time: the others wait here.' },
    ];
  const options: Option[] = [];
  for (const { to, reason } of found.matches) {
    const same = files.every((d) =>
      d.found.matches.some((m) => m.to === to && m.reason === reason),
    );
    const text = same ? reason : reasonsFor(files, to);
    const shared = options.find((o) => o.reason === text);
    if (shared) shared.to.push(to);
    else options.push({ to: [to], reason: text });
  }
  return options;
}
