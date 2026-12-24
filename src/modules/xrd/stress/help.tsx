/** Longer explanations of the peak step. */
export const PEAK_HELP = {
  mode: (
    <p>
      Sideways: the sample leans out of the plane of the two beams (χ or Ψ axis of a cradle). ω
      offset: the sample turns about the same axis as θ, so ψ = ω − θ. Here ψ is positive when the
      incident beam strikes the surface at more than θ. The choice matters only for the LPA
      correction.
    </p>
  ),
  lpa: (
    <p>
      The Lorentz, polarisation and absorption factors change across a wide peak and move its top a
      little, by a different amount at each tilt in the ω method. The intensities are divided by
      these factors before the fit. Untick it when your instrument software already did this.
    </p>
  ),
};
