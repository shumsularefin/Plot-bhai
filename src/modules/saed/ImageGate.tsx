import type { ComponentChildren } from 'preact';
import type { DecodedImage } from '../particles/decode';
import { useImage } from '../particles/useImage';
import type { SaedData } from './data';
import { saedImages } from './store';
import { GoTo } from './GoTo';

/** The pattern image once it is decoded, or what stands in the way. */
export function useSaedImage(data: SaedData) {
  return useImage(data.image, saedImages.load);
}

/** Shows what is needed before a step can use the image: a loading note, a problem, or the step. */
export function ImageGate({
  data,
  children,
}: {
  data: SaedData;
  children: (image: DecodedImage) => ComponentChildren;
}) {
  const state = useSaedImage(data);
  if (state.status === 'none')
    return (
      <div class="message">
        <p>No pattern is loaded.</p>
        <GoTo to="upload" />
      </div>
    );
  if (state.status === 'loading') return <p class="loading">Opening the image…</p>;
  if (state.status === 'error') {
    return (
      <p class="message is-error" role="alert">
        <strong>Problem:</strong> {state.error}
      </p>
    );
  }
  return <>{children(state.image)}</>;
}
