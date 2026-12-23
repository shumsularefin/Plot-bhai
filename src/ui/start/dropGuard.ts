/** True when files are dragged, not text or a link from the page. */
export const hasFiles = (event: DragEvent): boolean =>
  event.dataTransfer?.types.includes('Files') ?? false;

/**
 * A file dropped beside a drop zone would make the browser open it in place of the page, and the
 * work on the page would be gone. Outside the zones a drag shows "not allowed" and a drop does
 * nothing. Drop zones handle the event before it gets here. Returns the clean-up.
 */
export function guardFileDrops(): () => void {
  const onDragOver = (event: DragEvent) => {
    if (event.defaultPrevented || !hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
  };
  const onDrop = (event: DragEvent) => {
    if (hasFiles(event)) event.preventDefault();
  };
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('drop', onDrop);
  return () => {
    window.removeEventListener('dragover', onDragOver);
    window.removeEventListener('drop', onDrop);
  };
}
