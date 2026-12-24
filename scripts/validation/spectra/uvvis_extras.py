"""Independent reference values for the colour and isosbestic code of the UV-Vis tool.

Colour: colour-science 0.4.7 (BSD-3-Clause), CIE 1931 2 degree observer and D65, 5 nm integration.
Isosbestic points: made-up two-species spectra (Gaussian bands on the energy axis), with the exact
crossing found by root finding (scipy) on the noise-free molar spectra.

    pip install colour-science scipy numpy
    python -I scripts/validation/spectra/uvvis_extras.py
"""

import json
import warnings
from pathlib import Path

import numpy as np
from scipy.optimize import brentq

warnings.filterwarnings("ignore")
import colour  # noqa: E402

OUT = Path(__file__).resolve().parents[3] / "tests/fixtures/validation/uvvis-extras-reference.json"
SHAPE = colour.SpectralShape(380, 780, 5)
CMFS = colour.MSDS_CMFS["CIE 1931 2 Degree Standard Observer"].copy().align(SHAPE)
D65 = colour.SDS_ILLUMINANTS["D65"].copy().align(SHAPE)


def edge(l, l0, w, lo, hi):
    return lo + (hi - lo) / (1 + np.exp(-(l - l0) / w))


CURVES = {
    "white": lambda l: 0 * l + 1.0,
    "grey": lambda l: 0 * l + 0.25,
    "yellow powder (edge at 515 nm)": lambda l: edge(l, 515, 8, 0.06, 0.85),
    "orange powder (edge at 580 nm)": lambda l: edge(l, 580, 12, 0.05, 0.7),
    "blue solution (band at 660 nm)": lambda l: 10 ** (-1.4 * np.exp(-(((l - 660) / 45) ** 2))),
    "green film": lambda l: 0.05 + 0.6 * np.exp(-(((l - 530) / 35) ** 2)),
    "dark red": lambda l: edge(l, 640, 9, 0.02, 0.45),
}


def colours():
    out = []
    grid = np.arange(350, 801, 1.0)
    white = colour.sd_to_XYZ(
        colour.SpectralDistribution(np.ones(len(SHAPE.range())), SHAPE.range()),
        CMFS, D65, method="Integration",
    ) / 100
    for name, f in CURVES.items():
        w = SHAPE.range()
        sd = colour.SpectralDistribution(f(w), w)
        XYZ = colour.sd_to_XYZ(sd, CMFS, D65, method="Integration") / 100
        xy = colour.XYZ_to_xy(XYZ)
        rgb = colour.XYZ_to_sRGB(XYZ, apply_cctf_encoding=True)
        out.append({
            "name": name,
            "percent": [round(v, 9) for v in (100 * f(grid)).tolist()],
            "XYZ": (100 * XYZ).tolist(),
            "xy": xy.tolist(),
            "Lab": colour.XYZ_to_Lab(XYZ, colour.XYZ_to_xy(white)).tolist(),
            "rgb": np.clip(255 * rgb, 0, 255).tolist(),
        })
    return {"fromNm": 350, "stepNm": 1, "curves": out}


def band(l, l0, width_ev, h):
    return h * np.exp(-(((1239.841984 / l - 1239.841984 / l0) / width_ev) ** 2))


def isosbestic():
    a = lambda l: band(l, 400, 0.25, 1.8e4) + band(l, 300, 0.2, 0.6e4)
    b = lambda l: band(l, 317, 0.3, 1.0e4) + band(l, 520, 0.2, 0.4e4)
    third = lambda l: band(l, 370, 0.3, 1.6e4)
    grid = np.arange(260, 621, 1.0)
    fine = np.arange(262, 600, 0.25)
    d = a(fine) - b(fine)
    roots = [brentq(lambda l: a(l) - b(l), fine[i], fine[i + 1])
             for i in range(len(fine) - 1) if d[i] * d[i + 1] < 0]
    top = max(a(grid).max(), b(grid).max())
    exact = [{"nm": r, "share": float(a(r) / top)} for r in roots]
    rng = np.random.default_rng(3)
    c0 = 5e-5
    two, three = [], []
    for k, x in enumerate([1, 0.8, 0.6, 0.45, 0.3, 0.2]):
        two.append((c0 * (x * a(grid) + (1 - x) * b(grid)) + rng.normal(0, 0.002, len(grid))).tolist())
        # A -> C -> B: an intermediate C moves the crossings.
        y = [0, 0.19, 0.33, 0.35, 0.3, 0.2][k]
        three.append((c0 * (x * a(grid) + y * third(grid) + (1 - x - y) * b(grid))
                      + rng.normal(0, 0.002, len(grid))).tolist())
    r = lambda s: [[round(v, 6) for v in q] for q in s]
    return {"fromNm": 260, "stepNm": 1, "exact": exact, "twoSpecies": r(two), "threeSpecies": r(three)}


OUT.write_text(json.dumps({
    "software": f"colour-science {colour.__version__}, numpy {np.__version__}",
    "colour": colours(), "isosbestic": isosbestic(),
}))
print("written", OUT)
