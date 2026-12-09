import type { Ring } from './analysis';
import type { SaedData } from './data';

/** The changes to the state that edit the ring list by hand. */
export type RingPatch = Pick<SaedData, 'addedRings' | 'removedRings'> & {
  exactRings: number[];
};

const near = (a: number, b: number) => Math.abs(a - b) < 0.75;

/** The state without the hand-made entry for a ring (added or exact), if it has one. */
function withoutHandEntry(data: SaedData, ring: Ring): RingPatch {
  return {
    addedRings:
      ring.source === 'added'
        ? data.addedRings.filter((r) => Math.abs(r - ring.radius) > 3)
        : data.addedRings,
    removedRings: data.removedRings,
    exactRings: (data.exactRings ?? []).filter(
      (r) => !(ring.source === 'exact' && near(r, ring.radius)),
    ),
  };
}

/** Removes a ring: hand-made rings are deleted, found ones are remembered as removed. */
export function removeRingPatch(data: SaedData, ring: Ring): RingPatch {
  const patch = withoutHandEntry(data, ring);
  if (ring.source === 'auto') patch.removedRings = [...data.removedRings, ring.radius];
  return patch;
}

/** Moves a ring to an exact radius (original pixels). */
export function moveRingPatch(data: SaedData, ring: Ring, radius: number): RingPatch {
  const patch = removeRingPatch(data, ring);
  patch.exactRings = [...patch.exactRings, radius];
  return patch;
}

/** Adds a ring where the user clicked; it snaps to the peak of the profile there. */
export function addRingPatch(data: SaedData, radius: number): Partial<SaedData> {
  return { addedRings: [...data.addedRings, radius] };
}

/** Undoes every edit by hand. */
export const resetRingsPatch: RingPatch = { addedRings: [], removedRings: [], exactRings: [] };

/** The ring nearest to a radius, if one lies within `tolerance` pixels. */
export function nearestRing(
  rings: readonly Ring[],
  radius: number,
  tolerance: number,
): Ring | null {
  let best: Ring | null = null;
  for (const ring of rings)
    if (
      Math.abs(ring.radius - radius) <= tolerance &&
      (!best || Math.abs(ring.radius - radius) < Math.abs(best.radius - radius))
    )
      best = ring;
  return best;
}
