# Independent simulation: explicit layer stacking (Markov chain of layer shifts) in a hexagonal
# cell, powder average by histogramming the rods in |s|, then isotropic size broadening in s.
import numpy as np, json
from scipy.optimize import curve_fit

lam = 1.5405929
a = 3.615
d111 = a / np.sqrt(3)
ahex = a / np.sqrt(2)
N = 400
smax = 2 * np.sin(np.radians(75)) / lam
ds = 2e-5
edges = np.arange(0.3, smax, ds)
mid = (edges[1:] + edges[:-1]) / 2
l = np.arange(-6.5, 6.5, 2e-4) + 1e-4


def rod(r, al, be):
    w = np.exp(2j * np.pi * r / 3)
    v = np.array([1, 0], complex)
    J = [1.0]
    T = np.array(
        [
            [(1 - be) * ((1 - al) * w + al / w), be * ((1 - al) * w + al / w)],
            [be * ((1 - al) / w + al * w), (1 - be) * ((1 - al) / w + al * w)],
        ]
    )
    # state = sense used for this step; twin flips the sense of the following steps
    for m in range(1, N):
        v = v @ T
        J.append(v.sum())
    J = np.array(J)
    m = np.arange(N)
    c = J * (N - m) / N
    # FFT-free sum on one period, l in [0,1)
    lp = np.arange(0, 1, 2e-4) + 1e-4
    f = np.fft.fft(
        c * np.exp(-2j * np.pi * m * 1e-4), n=5000
    )  # exp(-2pi i m k/5000), spacing 2e-4
    y = 2 * np.real(f) - 1
    return np.tile(y, 13)  # l from -6.5: start phase .5


def pattern(al, be):
    H = np.zeros(len(mid))
    R = [np.roll(rod(r, al, be), 0) for r in (0, 1, 2)]
    lg = np.concatenate([np.arange(k, k + 1, 2e-4)[:5000] + 1e-4 for k in range(-6, 7)])
    for h in range(-7, 8):
        for k in range(-7, 8):
            g2 = 4 / 3 * (h * h + h * k + k * k) / ahex**2
            if g2 > smax**2:
                continue
            s = np.sqrt(g2 + (lg / d111) ** 2)
            y = R[(h - k) % 3]
            # atoms on (111) layers: hexagonal rod phase, structure factor constant
            H += np.histogram(s, edges, weights=y / np.maximum(s, 0.1) ** 2)[0]
    return H


def broaden(H, D, eta=0.5):
    w = 1 / D
    x = np.arange(-6 * w * 3, 6 * w * 3 + ds, ds)
    x = x[np.abs(x) < 18 * w]
    k = eta / (1 + 4 * x * x / w / w) + (1 - eta) * np.exp(
        -np.log(2) * 4 * x * x / w / w
    )
    from scipy.signal import fftconvolve

    return fftconvolve(H, k / k.sum(), "same")


def pv(x, h, c, w, e, b0, b1):
    u = 4 * (x - c) ** 2 / w**2
    return h * (e / (1 + u) + (1 - e) * np.exp(-np.log(2) * u)) + b0 + b1 * (x - c)


out = []
tt = 2 * np.degrees(np.arcsin(mid * lam / 2))
for D in (200.0,):
    for al, be in ((0, 0), (0.005, 0), (0.01, 0), (0.02, 0), (0.04, 0), (0.01, 0.02)):
        I = broaden(pattern(al, be), D)
        ks = []
        g = np.arange(36, 146, 0.02)
        Ig = np.interp(g, tt, I)
        for hkl in ((1, 1, 1), (2, 0, 0), (2, 2, 0), (3, 1, 1), (2, 2, 2), (4, 0, 0)):
            c = 2 * np.degrees(
                np.arcsin(lam * np.sqrt(sum(h * h for h in hkl)) / 2 / a)
            )
            hw = 2.2
            m = abs(g - c) < hw
            x = g[m]
            y = Ig[m]
            p, _ = curve_fit(
                pv,
                x,
                y,
                [y.max(), x[y.argmax()], 0.6, 0.5, 0, 0],
                bounds=(
                    [0, c - 1, 0.05, 0, -1e12, -1e12],
                    [1e15, c + 1, 4, 1, 1e12, 1e12],
                ),
            )
            ks.append(
                dict(
                    hkl=hkl,
                    tt=float(p[1]),
                    fwhm=float(p[2]),
                    eta=float(p[3]),
                    ideal=float(c),
                )
            )
        out.append(dict(alpha=al, beta=be, size=D, peaks=ks))
        print(
            D,
            al,
            be,
            [
                (
                    "".join(map(str, k["hkl"])),
                    round(k["tt"] - k["ideal"], 4),
                    round(k["fwhm"], 3),
                )
                for k in ks
            ],
        )
from pathlib import Path

TARGET = (
    Path(__file__).resolve().parents[3] / "tests/fixtures/validation/fcc-faults.json"
)
json.dump(dict(a=a, wavelength=lam, cases=out), open(TARGET, "w"))
