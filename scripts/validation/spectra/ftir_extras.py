"""Independent reference values for the Kramers-Kronig, amide I and spectrum match code (FTIR).

Kramers-Kronig: the exact reflectance, n and k of a Lorentz oscillator model (complex dielectric
function, numpy). Amide I: a sum of Gaussian bands with known areas plus noise. Match: Pearson r of
two made-up spectra from scipy.

    pip install numpy scipy
    python -I scripts/validation/spectra/ftir_extras.py
"""

import json
from pathlib import Path

import numpy as np
from scipy.stats import pearsonr

OUT = Path(__file__).resolve().parents[3] / "tests/fixtures/validation/ftir-extras-reference.json"


def lorentz(v, eps_inf, osc):
    eps = eps_inf + sum(s * v0**2 / (v0**2 - v**2 - 1j * g * v) for v0, s, g in osc)
    return np.sqrt(eps)


def reflectance(m):
    return np.abs((m - 1) / (m + 1)) ** 2


def kk():
    v = np.arange(400, 4001, 4.0)
    cases = {
        # Weak bands, as in a polymer.
        "polymer-like": (2.25, [(1100, 0.03, 25), (1730, 0.02, 20), (2920, 0.01, 40)]),
        # A strong band, as in a silicate glass.
        "glass-like": (2.1, [(1080, 0.6, 70), (800, 0.03, 60)]),
    }
    out = []
    for name, (e, osc) in cases.items():
        m = lorentz(v, e, osc)
        out.append({"name": name, "R": reflectance(m).round(9).tolist(),
                    "n": m.real.round(6).tolist(), "k": m.imag.round(6).tolist()})
    return {"fromCm": 400, "stepCm": 4, "cases": out}


def amide():
    rng = np.random.default_rng(11)
    v = np.arange(1560, 1741, 1.0)
    truth = [(1633, 18, 0.30, "sheet"), (1656, 18, 0.50, "helix"), (1677, 16, 0.20, "turn")]
    c = 2 * np.sqrt(2 * np.log(2))
    y = sum(a * 30 * np.exp(-0.5 * ((v - p) / (w / c)) ** 2) / (w / c * np.sqrt(2 * np.pi))
            for p, w, a, _ in truth)
    y = y + rng.normal(0, 0.0005, len(v))
    return {"fromCm": 1560, "stepCm": 1, "absorbance": y.round(6).tolist(),
            "shares": {s: 100 * a for _, _, a, s in truth}}


def match():
    v = np.arange(400, 4001, 4.0)
    g = lambda c, w, h: h * np.exp(-(((v - c) / w) ** 2))
    a = g(1000, 60, 1) + g(1650, 30, 0.6) + g(2900, 50, 0.4) + 0.02
    b = g(1010, 60, 0.8) + g(1650, 30, 0.9) + g(3300, 120, 0.5)
    keep = (v < 2280) | (v > 2400)
    return {"fromCm": 400, "stepCm": 4, "a": a.round(8).tolist(), "b": b.round(8).tolist(),
            "r": float(pearsonr(a[keep], b[keep])[0])}


OUT.write_text(json.dumps({"software": f"numpy {np.__version__}", "kk": kk(), "amide": amide(), "match": match()}))
print("written", OUT)
