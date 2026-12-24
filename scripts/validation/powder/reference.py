"""Independent NumPy/SciPy/pymatgen reference values for the extra powder results.

Run with any Python that has numpy, scipy and pymatgen; writes
tests/fixtures/validation/powder-extras-reference.json. Nothing here uses the code or the equations
of the app: d-spacings come from pymatgen, the geometry of the displaced sample is applied to the
exact angles, and the fits are SciPy's general ones.
"""

import json
from pathlib import Path

import numpy as np
from pymatgen.core import Lattice
from scipy.optimize import curve_fit, least_squares
from scipy.special import voigt_profile

LAMBDA = 1.5405929
rng = np.random.default_rng(7)
out = {"wavelength": LAMBDA}


def two_theta(lattice, hkl):
    return 2 * np.degrees(np.arcsin(LAMBDA / 2 / lattice.d_hkl(hkl)))


# 1. Peaks of a specimen 0.1 mm too low in a 200 mm goniometer, 0.005 degree noise.
cells = {
    "cubic": (
        Lattice.cubic(3.6149),
        [
            (1, 1, 1),
            (2, 0, 0),
            (2, 2, 0),
            (3, 1, 1),
            (2, 2, 2),
            (4, 0, 0),
            (3, 3, 1),
            (4, 2, 0),
        ],
    ),
    "hexagonal": (
        Lattice.hexagonal(3.2498, 5.2066),
        [
            (1, 0, 0),
            (0, 0, 2),
            (1, 0, 1),
            (1, 0, 2),
            (1, 1, 0),
            (1, 0, 3),
            (1, 1, 2),
            (2, 0, 1),
            (2, 0, 3),
            (2, 1, 1),
            (1, 1, 4),
            (2, 1, 3),
        ],
    ),
    "monoclinic": (
        Lattice.monoclinic(5.195, 11.701, 5.092, 90.38),
        [
            (1, 1, 0),
            (0, 1, 1),
            (1, 2, 1),
            (-1, 2, 1),
            (0, 4, 0),
            (2, 0, 0),
            (0, 0, 2),
            (2, 1, 1),
            (-2, 1, 1),
            (1, 5, 0),
            (2, 4, 0),
            (0, 4, 2),
            (1, 6, 1),
            (-1, 6, 1),
            (3, 2, 1),
            (1, 2, 3),
        ],
    ),
}
SR = 0.1 / 200
out["extrapolation"] = []
for system, (lattice, hkls) in cells.items():
    true = np.array([two_theta(lattice, h) for h in hkls])
    seen = (
        true
        - 2 * SR * np.cos(np.radians(true / 2)) * 180 / np.pi
        + rng.normal(0, 0.005, len(true))
    )

    def build(p):
        if system == "cubic":
            return Lattice.cubic(p[0])
        if system == "hexagonal":
            return Lattice.hexagonal(p[0], p[1])
        return Lattice.monoclinic(*p[:4])

    def misfit(p):
        t = np.array([two_theta(build(p), h) for h in hkls])
        return (
            seen - (t - 2 * p[-1] * 1e-3 * np.cos(np.radians(t / 2)) * 180 / np.pi)
        ) / 0.005

    start = {
        "cubic": [3.6, 0],
        "hexagonal": [3.25, 5.2, 0],
        "monoclinic": [5.2, 11.7, 5.1, 90.4, 0],
    }[system]
    fit = least_squares(
        misfit, start, x_scale=np.maximum(np.abs(start), 0.1), xtol=1e-14, ftol=1e-14
    )
    chi2 = (fit.fun**2).sum() / (len(seen) - len(start))
    cov = np.linalg.inv(fit.jac.T @ fit.jac) * max(1, chi2)
    out["extrapolation"].append(
        dict(
            system=system,
            sigma=0.005,
            peaks=[dict(hkl=h, twoTheta=t) for h, t in zip(hkls, seen)],
            parameters=[*fit.x[:-1], fit.x[-1] * 1e-3],
            sigmas=[*np.sqrt(np.diag(cov))[:-1], np.sqrt(cov[-1, -1]) * 1e-3],
            volume=build(fit.x).volume,
            truth=[lattice.a, lattice.b, lattice.c, lattice.beta],
        )
    )

# 2. Nelson-Riley as in the textbooks: a straight line through a(hkl), numpy.polyfit.
p = out["extrapolation"][0]["peaks"]
th = np.radians([q["twoTheta"] / 2 for q in p])
a = LAMBDA / 2 / np.sin(th) * np.sqrt([sum(h * h for h in q["hkl"]) for q in p])
f = (np.cos(th) ** 2 / np.sin(th) + np.cos(th) ** 2 / th) / 2
slope, intercept = np.polyfit(f, a, 1, w=np.tan(th))
out["nelsonRiley"] = dict(intercept=intercept, slope=slope)


# 3. Two orders with known sample breadths, convolved with a Voigt instrument (scipy voigt_profile)
#    and fitted with a pseudo-Voigt by scipy: widths in, sizes out.
def pseudo(x, h, c, w, e):
    u = 4 * (x - c) ** 2 / w**2
    return h * (e / (1 + u) + (1 - e) * np.exp(-np.log(2) * u))


size_l, size_g, strain_g = (
    0.004,
    0.002,
    2 * np.pi * 0.002**2,
)  # 1/A, 1/A, rms strain 0.2 %
orders = []
for hkl in ((1, 1, 1), (2, 2, 2)):
    d = 3.6149 / np.sqrt(sum(h * h for h in hkl))
    t = np.arcsin(LAMBDA / 2 / d)
    to_deg = LAMBDA / np.cos(t) * 180 / np.pi
    bl = size_l * to_deg
    bg = np.sqrt(size_g**2 + strain_g / d**2) * to_deg
    inst_l, inst_g = 0.02, 0.05  # integral breadths, degrees
    gamma = (bl + inst_l) / np.pi
    sigma = np.hypot(bg, inst_g) / np.sqrt(2 * np.pi)
    x = np.linspace(-6, 6, 6001)
    y = voigt_profile(x, sigma, gamma)
    q, _ = curve_fit(pseudo, x, y, [y.max(), 0, 2 * sigma + gamma, 0.5])
    yi = voigt_profile(x, inst_g / np.sqrt(2 * np.pi), inst_l / np.pi)
    qi, _ = curve_fit(pseudo, x, yi, [yi.max(), 0, 0.06, 0.3])
    orders.append(
        dict(
            hkl=hkl,
            twoTheta=2 * np.degrees(t),
            fwhm=q[2],
            eta=q[3],
            instrument=qi[2],
            instrumentEta=qi[3],
        )
    )
L = np.linspace(0, 6000, 600001)
AS = np.exp(-2 * L * size_l - np.pi * L**2 * size_g**2)
out["warrenAverbach"] = dict(
    orders=orders,
    areaSize=-1 / ((AS[1] - AS[0]) / (L[1] - L[0])) / 10,
    volumeSize=2 * np.sum((AS[1:] + AS[:-1]) / 2) * (L[1] - L[0]) / 10,
    strain=0.002,
)

# 4. Thermal expansion: numpy.polyfit with covariance, of made-up cell edges of a cubic oxide.
T = np.arange(25, 926, 100.0)
edge = 4.2117 * (1 + 1.05e-5 * (T - 25) + 3.0e-9 * (T - 25) ** 2) + rng.normal(
    0, 1.5e-4, len(T)
)
se = np.full(len(T), 2e-4)
out["expansion"] = dict(t=list(T), value=list(edge), sigma=2e-4, fits=[])
for order in (1, 2, 3):
    c, cov = np.polyfit(T - 25, edge, order, w=1 / se, cov=True)
    c, cov = c[::-1], cov[::-1, ::-1]
    alpha = c[1] / c[0]
    g = np.zeros(order + 1)
    g[0], g[1] = -alpha / c[0], 1 / c[0]
    out["expansion"]["fits"].append(
        dict(
            order=order,
            alpha=alpha,
            sigma=float(np.sqrt(g @ cov @ g)),
            mean=(np.polyval(c[::-1], 900) - c[0]) / c[0] / 900,
        )
    )

path = (
    Path(__file__).resolve().parents[3]
    / "tests/fixtures/validation/powder-extras-reference.json"
)
path.write_text(json.dumps(out, indent=1, default=float) + "\n")
print(
    json.dumps({k: out[k] for k in ("nelsonRiley",)}, default=float),
    out["extrapolation"][2]["parameters"],
    out["warrenAverbach"],
    out["expansion"]["fits"],
)
