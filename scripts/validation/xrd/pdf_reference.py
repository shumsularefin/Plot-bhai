"""Reference values for the pair distribution wizard (tests/validation-xrd-pdf.test.ts).

Run:  python pdf_reference.py <Ni_2-8.chi.gr> <xrd-pdf.json>
Needs numpy, scipy, xraylib and diffpy.srreal (made with diffpy.srreal 1.5.1, xraylib 4.3.0).

1. G(r) of crystals and a spherical particle from diffpy.srreal's PDFCalculator.
2. A synthetic pattern of a small Ni cluster: exact Debye sum over all atom pairs, form factors
   and Compton scattering from xraylib, polarisation, absorption-free, plus a container; with the
   G(r) that follows from the exact S(Q) by direct integration. Shares no code with the site.
3. A measured G(r) of nickel (tests/testdata/Ni_2-8.chi.gr of diffpy.pdfgui 3.1.0, BSD licence)
   fitted with SciPy least squares and PDFCalculator.
"""

import json
import sys

import numpy as np
import xraylib
from diffpy.srreal.pdfcalculator import PDFCalculator
from diffpy.structure import Atom, Lattice, Structure
from scipy.optimize import least_squares

out = {}


def crystal(lattice, atoms):
    s = Structure(lattice=Lattice(*lattice))
    for element, xyz, u in atoms:
        s.append(Atom(element, xyz, Uisoequiv=u))
    return s


FCC = [(0, 0, 0), (0, 0.5, 0.5), (0.5, 0, 0.5), (0.5, 0.5, 0)]


def nickel(a, u):
    return crystal((a, a, a, 90, 90, 90), [("Ni", x, u) for x in FCC])


def rutile(a, c, x, u_ti, u_o):
    ti = [(0, 0, 0), (0.5, 0.5, 0.5)]
    o = [(x, x, 0), (1 - x, 1 - x, 0), (0.5 + x, 0.5 - x, 0.5), (0.5 - x, 0.5 + x, 0.5)]
    return crystal(
        (a, a, c, 90, 90, 90), [("Ti", p, u_ti) for p in ti] + [("O", p, u_o) for p in o]
    )


def calculate(structure, rmax=20.0, rstep=0.02, **settings):
    pc = PDFCalculator(rmin=0.0, rmax=rmax + 1e-6, rstep=rstep)
    diameter = settings.pop("diameter", None)
    delta2 = settings.pop("delta2", 0.0)
    for k, v in settings.items():
        setattr(pc, k, v)
    pc.delta2 = delta2
    if diameter:
        pc.addEnvelope("sphericalshape")
        pc.spdiameter = diameter
    return pc(structure)


out["calculated"] = []
for name, structure, settings in [
    ("Ni", nickel(3.524, 0.005), dict(qmin=1.0, qmax=25.0, qdamp=0.03)),
    ("TiO2 rutile", rutile(4.594, 2.959, 0.3053, 0.004, 0.006),
     dict(qmin=0.8, qmax=18.0, qdamp=0.04, delta2=2.0)),
    ("Ni sphere", nickel(3.524, 0.006), dict(qmin=0.0, qmax=22.0, qdamp=0.02, diameter=15.0)),
]:
    r, g = calculate(structure, **dict(settings))
    # qmax = 0 means no limit: diffpy.srreal cuts on the grid of its FFT, not exactly at qmax.
    whole = calculate(structure, **{**settings, "qmin": 0.0, "qmax": 0.0})[1]
    out["calculated"].append(
        dict(name=name, settings=settings, r=[round(v, 6) for v in r[1::5]],
             g=[round(v, 7) for v in g[1::5]], whole=[round(v, 7) for v in whole[1::5]])
    )

# 2. Debye sum over a sphere of nickel, 24 Å across.
a, u, diameter = 3.524, 0.006, 24.0
grid = np.arange(-5, 6)
points = np.array([(h + x, k + y, l + z) for h in grid for k in grid for l in grid
                   for x, y, z in FCC]) * a
points = points[np.linalg.norm(points, axis=1) <= diameter / 2 + 1e-9]
n = len(points)
d = np.linalg.norm(points[:, None] - points[None], axis=2)[np.triu_indices(n, 1)]
dist, count = np.unique(np.round(d, 6), return_counts=True)
wavelength = 0.5609  # near Ag Kα1, chosen for the simulation only
two_theta = np.arange(1.0, 140.0, 0.05)
q = 4 * np.pi * np.sin(np.radians(two_theta / 2)) / wavelength
qr = q[:, None] * dist[None]
s = 1 + (2 / n) * (count * np.sin(qr) / qr * np.exp(-u * q[:, None] ** 2)).sum(axis=1)
sx = np.sin(np.radians(two_theta / 2)) / wavelength
f = np.array([xraylib.FF_Rayl(28, v) for v in sx])
compton = np.array([xraylib.SF_Compt(28, v) for v in sx])
recoil = (1 + 2 * 0.024263102 * sx**2 * wavelength) ** -2
theta = np.radians(two_theta / 2)
polarisation = (1 + np.cos(2 * theta) ** 2) / 2
container = 900 * np.exp(-(((q - 1.6) / 0.9) ** 2)) + 250 * np.exp(-q / 6) + 40
sample = 6.0 * polarisation * (f**2 * s + compton * recoil)
rng = np.random.default_rng(5)
measured = rng.poisson(200 * (sample + container)) / 200
blank = rng.poisson(200 * container) / 200
qmin, qmax = 1.2, 20.0
fine = np.arange(qmin, qmax + 1e-9, 0.005)
fr = fine[:, None] * dist[None]
sf = (2 / n) * (count * np.sin(fr) / fr * np.exp(-u * fine[:, None] ** 2)).sum(axis=1)
rr = np.arange(1, 401) * 0.05
truth = (2 / np.pi) * np.trapezoid(fine[None] * sf[None] * np.sin(rr[:, None] * fine[None]),
                                   fine, axis=1)
out["cluster"] = dict(
    a=a, u=u, diameter=diameter, atoms=n, wavelength=wavelength, qmin=qmin, qmax=qmax,
    twoTheta=[round(v, 4) for v in two_theta], measured=[round(v, 3) for v in measured],
    container=[round(v, 3) for v in blank], r=[round(v, 4) for v in rr],
    g=[round(v, 6) for v in truth],
)
out["compton"] = [
    dict(element=e, z=z, q=[4 * np.pi * v for v in (0.2, 0.5, 1.0, 1.5)],
         xraylib=[xraylib.SF_Compt(z, v) for v in (0.2, 0.5, 1.0, 1.5)])
    for e, z in (("O", 8), ("Si", 14), ("Ni", 28), ("Ce", 58))
]

# 3. Measured nickel.
rows = []
with open(sys.argv[1]) as handle:
    started = False
    for line in handle:
        if started and not line.startswith("#"):
            rows.append([float(v) for v in line.split()[:2]])
        started = started or line.startswith("#L r ")
data = np.array(rows)
data = data[1::2]  # every 0.02 Å
keep = (data[:, 0] >= 1.7 - 1e-6) & (data[:, 0] <= 18.0 + 1e-6)


def model(p):
    r, g = calculate(nickel(p[1], p[2]), rmax=18.0, qmin=0.0, qmax=40.0, qdamp=p[3],
                     delta2=p[4])
    return p[0] * np.interp(data[keep, 0], r, g)


fit = least_squares(lambda p: model(p) - data[keep, 1], [0.7, 3.52, 0.005, 0.05, 1.0],
                    x_scale=[1, 0.01, 0.001, 0.01, 1])
rw = np.sqrt((fit.fun**2).sum() / (data[keep, 1] ** 2).sum())
print("Ni", fit.x, "Rw", rw)
out["nickel"] = dict(
    source="tests/testdata/Ni_2-8.chi.gr of diffpy.pdfgui 3.1.0 (every second point)",
    licence="BSD-3-Clause; copyright the PDFgui Development Team and the institutions named in "
    "the diffpy.pdfgui licence; see https://github.com/diffpy/diffpy.pdfgui/blob/main/LICENSE.rst",
    qmax=40.0, r=[round(v, 4) for v in data[:, 0]], g=[round(v, 5) for v in data[:, 1]],
    rmin=1.7, rmax=18.0,
    fit=dict(scale=fit.x[0], a=fit.x[1], u=fit.x[2], qdamp=fit.x[3], delta2=fit.x[4], rw=rw),
)

with open(sys.argv[2], "w") as handle:
    json.dump(out, handle, separators=(",", ":"))
