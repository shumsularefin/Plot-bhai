import { useEffect, useRef, useState } from 'preact/hooks';
import { FileDrop } from '../FileDrop';
import type { Destination, Detected } from './detected';
import { hasFiles } from './dropGuard';
import { groupFiles, isSettled, optionsOf, type Dropped, type FileGroup } from './groups';
import { openFiles, OPENINGS, openSession } from './openIn';
import './start.css';

/**
 * Files that could not be opened at once. They are kept while the page is open, so those of
 * another kind are still here after the first ones have been analysed.
 */
let waiting: Dropped[] = [];
let nextId = 1;

/** Forgets the files that wait for a choice. */
export function clearWaitingFiles(): void {
  waiting = [];
}

/** The start page's drop area: reads what each file is and opens the tool for it, or asks. */
export function StartDrop() {
  const [files, setFiles] = useState<Dropped[]>(waiting);
  const [busy, setBusy] = useState<string | null>(null);
  const [unread, setUnread] = useState<File[] | null>(null);
  const [over, setOver] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const asked = useRef(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  // Keyboard and screen reader users are taken to the choice when it appears.
  useEffect(() => {
    if (asked.current) heading.current?.focus();
    asked.current = false;
  }, [files]);

  const keep = (next: Dropped[]) => {
    waiting = next;
    setFiles(next);
  };

  const open = async (group: readonly Dropped[], to: Destination | null) => {
    const session = group[0]?.found.session;
    setBusy(`Opening ${group.length === 1 ? group[0]?.file.name : `${group.length} files`}…`);
    let problem: string | null = null;
    try {
      if (to)
        await openFiles(
          to,
          group.map((d) => d.file),
        );
      else if (session && group[0]) problem = await openSession(session, group[0].file);
    } catch {
      problem = 'The tool could not be loaded. Check your connection, then try again.';
    }
    setBusy(null);
    keep(
      problem === null
        ? waiting.filter((d) => !group.includes(d))
        : waiting.map((d) => (group.includes(d) ? { ...d, problem } : d)),
    );
  };

  const take = async (list: FileList | File[] | null) => {
    const dropped = list ? [...list] : [];
    if (dropped.length === 0) return;
    setUnread(null);
    setBusy(dropped.length === 1 ? 'Looking at the file…' : `Looking at ${dropped.length} files…`);
    let found: Detected[];
    try {
      const { detectFile } = await import('./detectFile');
      found = await Promise.all(dropped.map(detectFile));
    } catch {
      setBusy(null);
      setUnread(dropped);
      return;
    }
    const added = dropped.map((file, i) => ({ id: nextId++, file, found: found[i] as Detected }));
    const first = waiting.length === 0;
    asked.current = true;
    setBusy(null);
    keep([...waiting, ...added]);
    const groups = groupFiles(added);
    const only = groups[0];
    // Not when the user has gone to another page meanwhile: the files wait here then.
    if (shown.current && first && only && groups.length === 1 && isSettled(only))
      await open(only.files, only.found.matches[0]?.to ?? null);
  };

  // The whole page takes files, not only the marked area.
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setOver(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setOver(false);
    };
    const onDrop = (event: DragEvent) => {
      setOver(false);
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      void latest.current(event.dataTransfer?.files ?? null);
    };
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('dragleave', onDragLeave);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('dragleave', onDragLeave);
      document.removeEventListener('drop', onDrop);
    };
  }, []);

  const groups = groupFiles(files);
  return (
    <section class={`start-drop${over ? ' is-over' : ''}`} aria-label="Open your files">
      <FileDrop
        title="Drop your files here to start"
        formats="XRD, FTIR, UV-Vis, TGA and DSC data, CIF structures, SEM and TEM images, pictures of graphs, and saved sessions. The right tool opens for each file, or you are asked. Files stay on your device."
        onFiles={(list) => void take(list)}
      />
      <p class="start-status" role="status">
        {busy}
      </p>
      {unread && (
        <div class="start-problem" role="alert">
          <p>The file reader could not be loaded. Check your connection, then try again.</p>
          <button type="button" class="btn" onClick={() => void take(unread)}>
            Try again
          </button>
        </div>
      )}
      {groups.length > 0 && busy === null && (
        <div class="start-choice">
          <h2 class="start-choice-title" tabIndex={-1} ref={heading}>
            {titleOf(groups)}
          </h2>
          {groups.length > 1 && (
            <p class="field-hint">
              These files are not all of one kind, so open them one group at a time. The others wait
              on this page until you come back or close it.
            </p>
          )}
          <ul class="start-groups">
            {groups.map((group) => (
              <GroupChoice
                key={group.key}
                group={group}
                onOpen={(chosen, to) => void open(chosen, to)}
                onRemove={() => keep(waiting.filter((d) => !group.files.includes(d)))}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function titleOf(groups: readonly FileGroup[]): string {
  if (groups.length > 1) return 'Where should each file go?';
  const [only] = groups;
  const many = (only?.files.length ?? 1) > 1;
  if (only && optionsOf(only).length === 0 && !only.found.others && !only.found.session)
    return 'This file cannot be opened here';
  return many ? 'Where should these files go?' : 'Where should this file go?';
}

function GroupChoice({
  group,
  onOpen,
  onRemove,
}: {
  group: FileGroup;
  onOpen: (files: readonly Dropped[], to: Destination | null) => void;
  onRemove: () => void;
}) {
  const { files, found } = group;
  const names = files.map((d) => d.file.name);
  const problem = files.find((d) => d.problem)?.problem;
  // A likeliest tool exists for a certain file and for a table of numbers, not for a bare picture.
  const ranked = found.sure || found.others !== undefined;

  const buttons = (to: Destination, primary: boolean) => {
    const cls = primary ? 'btn btn-primary' : 'btn';
    const { label, several } = OPENINGS[to];
    if (several || files.length === 1)
      return (
        <button key={to} type="button" class={cls} onClick={() => onOpen(files, to)}>
          {label}
        </button>
      );
    return files.map((d) => (
      <button key={`${to} ${d.id}`} type="button" class="btn" onClick={() => onOpen([d], to)}>
        {label}: {d.file.name}
      </button>
    ));
  };

  return (
    <li class="start-group">
      <div class="start-group-head">
        <p class="start-files">
          <strong>{names.join(', ')}</strong>
        </p>
        <button type="button" class="btn btn-quiet" onClick={onRemove}>
          Remove<span class="visually-hidden"> {names.join(', ')}</span>
        </button>
      </div>
      {found.what && <p class="field-hint">{found.what}</p>}
      {problem && (
        <p class="start-error" role="alert">
          <strong>Problem:</strong> {problem}
        </p>
      )}
      {found.session && (
        <div class="start-option">
          <div class="start-buttons">
            <button type="button" class="btn btn-primary" onClick={() => onOpen(files, null)}>
              Open the session
            </button>
          </div>
          <p>A session saved by this site: it opens where you stopped.</p>
        </div>
      )}
      {optionsOf(group).map((option, i) => (
        <div key={option.reason} class="start-option">
          <div class="start-buttons">{option.to.map((to) => buttons(to, ranked && i === 0))}</div>
          <p>{option.reason}</p>
        </div>
      ))}
      {found.others && found.others.length > 0 && (
        <details class="start-others">
          <summary>Another tool</summary>
          <div class="start-buttons">{found.others.map((to) => buttons(to, false))}</div>
        </details>
      )}
    </li>
  );
}
