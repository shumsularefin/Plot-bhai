import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { takeOver, type DropTarget } from './handoff';

interface FileDropProps {
  /** Accepted formats and the privacy note, under the title. */
  formats: ComponentChildren;
  onFiles: (files: FileList | File[] | null) => void;
  disabled?: boolean;
  /**
   * Once files are loaded: a one-line "Add more files" bar below them instead of the large
   * drop zone, so the loaded data come first.
   */
  compact?: boolean;
  /** One file at a time. */
  single?: boolean;
  /** Null for no title, where a heading above the zone already says it. */
  title?: string | null;
  /** The bold words of the one-line bar, which continues "by dropping it here, or". */
  compactTitle?: string;
  button?: string;
  /** File types offered by the picker; left out where instruments use any extension. */
  accept?: string;
  /** Takes files dropped on the start page for this tool. */
  target?: DropTarget;
}

/** The drop zone with a file picker used by every tool. */
export function FileDrop({
  formats,
  onFiles,
  disabled = false,
  compact = false,
  single = false,
  title = single ? 'Drag and drop a file here' : 'Drag and drop files here',
  compactTitle = single ? 'Use another file' : 'Add more files',
  button = single ? 'Choose a file' : 'Choose files',
  accept,
  target,
}: FileDropProps) {
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const files = target && !disabled ? takeOver(target) : null;
    if (files) onFiles(files);
    // Only when the zone appears.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      class={`drop-zone${compact ? ' is-compact' : ''}${dragging ? ' is-dragging' : ''}`}
      onDragEnter={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!disabled) onFiles(e.dataTransfer?.files ?? null);
      }}
    >
      {compact ? (
        <p class="drop-zone-line">
          <strong>{compactTitle}</strong> by dropping {single ? 'it' : 'them'} here, or
        </p>
      ) : (
        <>
          {title !== null && <p class="drop-zone-title">{title}</p>}
          <p class="field-hint">{formats}</p>
        </>
      )}
      <button
        type="button"
        class={compact || title === null ? 'btn' : 'btn btn-primary'}
        onClick={() => input.current?.click()}
        disabled={disabled}
      >
        {button}
      </button>
      <input
        ref={input}
        type="file"
        multiple={!single}
        accept={accept}
        class="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          onFiles(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />
    </div>
  );
}
