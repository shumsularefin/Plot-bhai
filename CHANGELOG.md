# Changelog

Versions follow [semantic versioning](https://semver.org): a new minor number (1.1.0) adds features
and keeps every saved session readable; a new major number (2.0.0) would break something users
depend on. Each version is archived on Zenodo; the concept DOI
[10.5281/zenodo.24222105](https://doi.org/10.5281/zenodo.24222105) always points to the latest.
Details of every check are in [docs/validation.md](docs/validation.md).

## Unreleased

### New features

- **XRD, phase identification**: finds the phases of a pattern in a library of about 3,300 common
  phases calculated from the Crystallography Open Database, with or without the elements, in the
  browser. Accept a phase and it searches again for what is left, then estimates the amounts by the
  reference intensity ratio method.
- **XRD, residual stress**: sin²ψ analysis with shear stress and calculated or typed elastic constants.
- **XRD, thin films**: X-ray reflectivity with a layer model (thickness, density, roughness), rocking
  curves, epitaxial strain and superlattice periods.
- **XRD, pair distribution function**: G(r) from a total scattering pattern, and a fit of a structure
  to it.
- **XRD, electron density**: structure factors and Fourier maps after a refinement, with a list of
  peaks that points out possible missing atoms, and the refinement as a CIF.
- **XRD, more results**: precise lattice parameters by extrapolation, composition from the cell,
  Warren-Averbach size and strain, stacking and twin faults, retained austenite, thermal expansion,
  and a comparison of several patterns as curves, heat map or difference.
- **UV-Vis**: band gap methods side by side with a recommended value, band gap and Urbach energy
  against dopant, time or temperature, rough band edge positions, colour of the sample, and
  isosbestic points in the kinetics tool.
- **FTIR**: areas and ratios with uncertainties, band indices against time or composition, comparison
  with your own reference spectra, protein amide I shares, and the Kramers-Kronig transform.
- **SAED ring patterns**: a new tool for selected area electron diffraction patterns of
  polycrystalline and nanocrystalline samples. It finds the pattern centre automatically (from the
  centrosymmetry of the pattern, robust to a beam stop) or from points clicked on a ring, averages
  the pattern into a radial profile (mean or median), finds the rings, and converts their radii to
  d-spacings with the reciprocal pixel size, a scale bar, the camera length and voltage
  (relativistic wavelength, exact geometry) or a ring of a known standard. The d-spacings are
  compared with crystal structures from the COD search or CIF files, using kinematic ring
  intensities with Mott–Bethe electron scattering factors, and the cell is refined from the matched
  rings. Exports the ring table, the radial profile, a labelled pattern, the figure and a methods
  text.
- **SAED spot patterns of single crystals**: the spots are found and fitted with a lattice, which
  refines the centre, and the zone axis and the hkl of every spot are worked out for the phases you
  choose, with or without a calibration. Solutions that fit equally well are listed instead of hidden,
  as are spots that only double diffraction can explain and the 180° ambiguity.
- **SAED, spotty nanoparticle patterns**: a halo filter (white top-hat) brings out spotty rings
  over the glow of the direct beam, burned-in scale bars and labels are left out of the profile,
  the automatic centre ignores the beam stop, and the phase step checks the calibration: when a
  phase fits much better with every d scaled by the same factor (scale bars are often a few
  percent off), it says so and can apply the correction. Lines are calculated down to the finest
  ring measured (to 0.4 Å).
- **SAED, easier to use**: rings can be selected, added or removed by clicking them on the image
  or the plot, and a selected ring can be moved in or out in small steps; the centre has arrow
  buttons for fine adjustment; ring detection is a simple Fewer / Normal / More choice with the
  detailed settings under More settings; a scale bar burned into the image is found and measured
  automatically; and every step's tips say what to click.
- **SAED, elliptical distortion**: the axis ratio and direction of the rings are measured with their
  uncertainties, and the distortion can be corrected before the d-spacings are read. The pattern can
  be shown brighter or on a logarithmic scale without changing the analysis.
- **SAED in the sample report**: phases, ring table, calibration, figure and methods text, and a
  comparison with XRD when both found the same phase.
- **Microscope files**: SAED and Particle size read Gatan DM3 and DM4 files and the calibration in
  TIFF files from Zeiss, Thermo Fisher (FEI), JEOL, ImageJ and DigitalMicrograph. SAED uses the full
  depth of the camera instead of 256 grey levels.
- **Drop any file on the start page**: the site recognises XRD, FTIR, UV-Vis, TGA, DSC, CIF,
  microscope images and saved sessions from their content and opens the right tool, or asks when it
  cannot be sure. The start page lists the analyses you can continue. UV-Vis reads JCAMP-DX.
- **Particle size, data bar**: the strip with the scale bar and settings under an SEM image is
  recognised and left out of the analysis area. With it left in, its text was counted as particles.
- **Workbench**: tools have one slim header, images stay in view beside their controls, and the two
  panes can be resized. Tips are one line that opens, and wide tables show that they scroll.

### Fixes

- **Crystallite sizes with the "Approximate Voigt" instrument correction were a few percent too
  small.** The correction used the height share of the Lorentzian where the area share is needed. If
  you published sizes made with this option, work them out again. The other corrections are not
  affected.
- FTIR and UV-Vis no longer offer a shoulder that the noise alone can make.
- A clicked choice no longer keeps a frame around its group; the frame shows for the keyboard only.
- **UV-Vis gives no band gap without an absorption edge.** A solvent blank, a substrate, pure
  scattering or a dye band used to get one (1.735 ± 0.003 eV for the example blank), because a
  straight stretch can be found in any curve. A region set by hand is still used, with a warning.
  λmax at the end of the scan is labelled as such.
- SAED: a beam stop no longer gives a false ring near the centre. It is left out of the profile.
- TGA and DSC ask before a new file replaces a run.
- Steps without results offer the action that fills them instead of an empty page, and texts name a
  step instead of giving its number, which was wrong in several places.
- The particle size histogram shows again on wide screens, and pooled images keep their mark for
  synthetic data.
- The number of validation checks is counted from the validation record; the earlier 465 was typed by
  hand and too high.
- Copies of the site on a local computer and the browser tests no longer add to the public counters.

## 1.2.0 (2026-11-25)

Full technical and scientific audit release (Stages 1–10): zero-dependency Excel `.xlsx` import,
Vyazovkin (ICTAC 2011) kinetics, log-x plot digitization, BibTeX & printable HTML report export,
independent SciPy/analytical validation for Thermal, XRD size–strain, UV-Vis optics/Swanepoel,
FTIR ATR/JCAMP-DX and Digitize, plus numerical, parser, PWA, Worker and accessibility hardening.

### New features

- **Zero-dependency Excel `.xlsx` import & Excel-CSV fixes**: Drop `.xlsx` workbooks directly into
  FTIR, UV-Vis, XRD and Thermal (built on the in-browser ZIP reader, no external libraries); handles
  Excel-exported `.csv` files with multiple trailing empty commas, quoted commas and UTF-8 BOM, plus
  a clear message for legacy `.xls` files.
- **Vyazovkin (ICTAC 2011) nonlinear integral kinetics**: Added to the Thermal Kinetics wizard with
  Senum–Yang 4th-order temperature integrals, `Ea(α)` plotting, CSV export and cited methods text.
- **Digitize log-x axis**: Added Linear / Logarithmic toggle for the X-axis alongside the Y-axis.
- **One-click BibTeX & printable HTML Sample Report**: Added **Copy BibTeX** / **Download .bib** on
  the About page and **Download printable HTML** on Sample Report.
- **Synchrotron XRD foundation**: Added backwards-compatible `customWavelengthA` support and
  high-angle `dMin` computation for shorter wavelengths (`Mo`, `Ag`) in `phaseFromCif`.

### Fixes & hardening

- **Numerical & parser fixes**: Prevented collinear `overallB + aniso` in Rietveld, scaled `linear.ts`
  small-norm pivot threshold (`<= 1e-14`), guarded Whittaker Cholesky against `NaN`, stabilized
  UV-Vis sigmoid Jacobian, clamped noisy `R >= 1` (Kubelka–Munk) and `T + R > 1` (Zanatta `α`),
  matched typed-`c` film optical paths in UV-Vis component subtraction, detected symmetric two-sided
  FTIR peak overlap, fixed ATR zero-reference/angle guards and JCAMP `XYPOINTS` splitting, fixed
  Galactic `.spc` & Bruker OPUS/RAW bounds, extracted Rigaku `.ras` wavelength, preserved Rietveld
  `.xye`/pdCIF `sigma` when no cleaning steps are enabled, fixed TGA `%` blank drift and DSC `Tg`
  divide-by-zero, fixed Digitize reversed-axis tilt modulo, and synced XRD reference lane margins
  when Y-axis numbers are shown.
- **Performance, PWA, Workers & accessibility**: Replaced 2,000-step Simpson normal-tail loop with
  Cody's `erfc` (~1000× faster), used Transferables in Particle Worker, closed leaked `ImageBitmap`s,
  versioned `public/sw.js` (`plot-bhai-v2`) with precache and offline fallback, added CSP-clean
  `public/404.html`, added IndexedDB reset button in `ErrorBoundary`, hardened COD and Feedback
  Workers, added CI test gating before Firebase deploy, added Skip-to-content link, dynamic page
  titles, `aria-current`, light-mode `@media print` CSS, and aligned all documentation and privacy
  disclosures.

### Validation

- Added independent SciPy/NumPy and analytical validation suites for Thermal (TGA CaC₂O₄·H₂O, DSC
  melt/Tg, ODE-integrated ICTAC kinetics including Vyazovkin), XRD size–strain (Scherrer, Monshi,
  W–H UDM, SSP, Halder–Wagner, dislocation density), UV-Vis Swanepoel & Zanatta optics, FTIR
  Harrick ATR & JCAMP-DX, and Digitize calibration (Section 23 in `docs/validation.md`).

## 1.1.0 (2026-11-15)

The UV-Vis, FTIR and Particles tools, audited, validated three ways and extended (stages 19a to
19g and 22). XRD, Rietveld and thermal analysis are unchanged from 1.0.0. Sessions saved with
1.0.0 open in 1.1.0; where a default changed, the saved setting is kept (see "Changed values").

### New features

**UV-Vis**

- Four ways to read Eg under "How Eg is read": axis intercept, sub-gap baseline subtracted first
  (the default when it moves Eg by more than 0.01 eV), crossing with a baseline line (Makuła,
  Pacia and Macyk 2018), and the spectrum of a second component subtracted first (their eq. 4).
- Power-law background a + c·Eᵐ for scattering films (Kubetschek et al. 2024), m fitted in [0, 4]
  or typed, with its uncertainty carried into σ(Eg).
- New "Absorption bands" step: band table in nm and eV, bands added and removed by hand,
  second-derivative shoulders, and band fitting (Gaussian, Lorentzian, pseudo-Voigt).
- Path length for films (nm) and solutions (cm), α in cm⁻¹, and α corrected with a measured
  reflectance spectrum (Zanatta, eq. 6).
- Several transitions per sample reported in Results; Cody plot and sigmoid fit as cross-checks.
- Optical constants: extinction coefficient k, refractive index estimates from Eg (Moss, Ravindra,
  Hervé–Vandamme) and optical conductivity σ = ε₀cnα from a typed refractive index.
- Combined figures of all spectra and of all Tauc plots, ready to export.

**FTIR**

- Peaks added and removed by hand, shoulders, and new table columns: height, FWHM, area,
  intensity class and an overlap flag.
- Comparison of bands across samples with shifts from a reference sample, and a wide CSV with one
  column per sample.
- Diffuse reflectance (DRIFTS) as a data type, converted to Kubelka–Munk F(R) or log₁₀(1/R).
- Optional straight line over the CO₂ band, and normalisation to a chosen band.
- A larger reference table of functional groups: 53 rows from three CC BY papers, then 17 group
  ranges from Socrates' book, borovanadate glass bands, carbonate and nitrate minerals, and
  calculated CeO₂ and LaAlO₃ modes. Every suggestion names its source.
- Spectral regions and assignment labels on the combined figure.

**Instrument files (FTIR and UV-Vis)**

- Read in the browser: Thermo OMNIC .spa, Bruker OPUS (.0, .1, …), PerkinElmer .sp and
  Galactic .spc. Each file goes to the right tool, with a plain message otherwise.

**Particle size**

- Session file that saves the whole analysis and re-attaches it to the same image (matched by
  SHA-256 in the browser).
- Further statistics: SEM, 95 % confidence interval, CV, D[1,0], D[3,2], D[4,3], Dv10, Dv50, Dv90,
  span, and the Anderson–Darling test of the normal and lognormal fits.
- Shape distributions: aspect ratio, circularity and solidity.
- Particle size and DSC results in the sample report; free height for histogram figures.

**Site**

- The About page lists what each tool does and the new UV-Vis equations.

### Changed values

Results that change when the same data are analysed again. Saved sessions keep their earlier
settings unless the user changes them.

| Where                                  | Before                                      | Now                                                             | Why                                                                                                    |
| -------------------------------------- | ------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| UV-Vis, Hervé–Vandamme n               | B = 3.47 eV                                 | B = 3.4 eV; n rises 0.5–1.3 % (2.2179 → 2.2361 at 3.4 eV)       | The original paper (eq. 10) prints 3.4 eV                                                              |
| UV-Vis, suggested Tauc region          | Best straight window anywhere on the edge   | Window through the steepest part of the edge                    | The old rule picked the saturated rise of the 300 °C TiO₂ file: 2.691 → 2.901 eV (hand region 2.87 eV) |
| UV-Vis, Tauc region on saturating F(R) | Could pick 4.6–5.4 eV (3.72 eV direct)      | Lines meeting y = 0 above the edge are rejected                 | Found with the real TiO₂ reflectance files                                                             |
| UV-Vis, Eg with background absorption  | Axis intercept only                         | Baseline subtracted first when it moves Eg by more than 0.01 eV | A sub-gap level biased Eg; zero-level spectra are unchanged                                            |
| UV-Vis, c·E⁴ scattering background     | 3.265 eV                                    | 3.200 eV (the synthetic gap)                                    | Power-law background                                                                                   |
| UV-Vis, percent or fraction            | A fraction could be read as percent         | Percent only from a % sign                                      | Bug fix                                                                                                |
| FTIR and XRD, arPLS baseline           | Standard deviation with divisor n           | Divisor n − 1, as pybaselines                                   | Baselines move by up to 0.015 %                                                                        |
| FTIR, assignments after reprocessing   | Lost                                        | Re-attached to the nearest peak within 20 cm⁻¹                  | Bug fix                                                                                                |
| FTIR, reflectance files                | Read as transmittance                       | Recognised as reflectance                                       | Bug fix                                                                                                |
| Particles, perimeter and circularity   | Up to 2.9 % long perimeter, circularity low | ImageJ's traced perimeter                                       | Checked against ImageJ 1.54f                                                                           |
| Particles, Triangle threshold          | 82 on the test image                        | 83, as ImageJ                                                   | Checked against ImageJ 1.54f                                                                           |

### Validation

- New independent checks in CI: SciPy, lmfit, pybaselines, scikit-image, ImageJ 1.54f,
  SpectroChemPy, brukeropusreader, spc-io and specio.
- docs/validation.md grew from 20 to 30 sections and from 229 to 453 recorded check rows.

## 1.0.0 (2026-11-14)

First archived release (version DOI
[10.5281/zenodo.24222106](https://doi.org/10.5281/zenodo.24222106)): the five tools (XRD, UV-Vis,
FTIR, particle size, thermal analysis), the XRD full package and the Rietveld refinement checked
against GSAS-II (stages 0 to 21).
