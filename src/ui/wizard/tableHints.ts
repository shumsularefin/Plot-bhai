import { useEffect } from 'preact/hooks';

/** Which way a table box still scrolls sideways, for its `data-scrolls` mark; '' when it is whole. */
function scrolls(box: HTMLElement): '' | 'end' | 'both' | 'start' {
  const hidden = box.scrollWidth - box.clientWidth;
  if (hidden <= 1) return '';
  if (box.scrollLeft <= 1) return 'end';
  return box.scrollLeft >= hidden - 1 ? 'start' : 'both';
}

function mark(box: HTMLElement) {
  const state = scrolls(box);
  if (state === '') delete box.dataset.scrolls;
  else if (box.dataset.scrolls !== state) box.dataset.scrolls = state;
}

/**
 * Marks every table box (`.table-scroll`) under `root` that is wider than its place, so the
 * shared style can say so and fade the cut edge (wizard.css). Watching from the workbench means
 * the tools' tables need nothing of their own.
 */
export function useTableHints(root: { current: HTMLElement | null }, ready: boolean) {
  useEffect(() => {
    const element = root.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const box = (target as HTMLElement).closest<HTMLElement>('.table-scroll');
        if (box) mark(box);
      }
    });
    const watched = new Set<Element>();
    let frame = 0;
    const collect = () => {
      frame = 0;
      const now = new Set<Element>(
        element.querySelectorAll('.table-scroll, .table-scroll > table'),
      );
      for (const old of watched)
        if (!now.has(old)) {
          sizes.unobserve(old);
          watched.delete(old);
        }
      for (const found of now)
        if (!watched.has(found)) {
          watched.add(found);
          sizes.observe(found);
        }
    };
    collect();
    // One look per frame, however many changes a step makes at once.
    const changes = new MutationObserver(() => {
      if (frame === 0) frame = requestAnimationFrame(collect);
    });
    changes.observe(element, { childList: true, subtree: true });
    const onScroll = (event: Event) => {
      const box = event.target as HTMLElement;
      if (box.classList?.contains('table-scroll')) mark(box);
    };
    // Scroll events do not bubble; the capture phase sees them.
    element.addEventListener('scroll', onScroll, true);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      changes.disconnect();
      sizes.disconnect();
      element.removeEventListener('scroll', onScroll, true);
    };
  }, [root, ready]);
}
