"""Independent check of the elliptical distortion measurement of the SAED tool
(src/core/saed/ellipse.ts). Shares no code with the site and uses a different method.

Patterns  Drawn here with numpy: rings of face-centred cubic gold (a = 4.0782 A, radii from
          sqrt(h^2+k^2+l^2)/a at 0.005 1/A per pixel) with made-up intensities, on a falling
          background, stretched by a known ratio of axes along a known direction. Variants: more
          noise, a beam stop, spotty rings (random spots) and texture arcs.
Analysis  Rings are followed in 72 directions: the image is read along each ray with
          scipy.ndimage.map_coordinates (averaged over 5 degrees) and a Gaussian on a straight
          line is fitted by scipy.optimize.curve_fit. The exact polar equation of an ellipse,
          with one ratio, one azimuth and one centre for all rings and a radius for each, is then
          fitted to all points by scipy.optimize.least_squares (loss 'soft_l1').

Commands (python3 -I scripts/validation/saed/ellipse.py ...):
  draw DIR            writes case-*.pgm and cases.json, with the truth and the result of this script
  table DIR           after `node scripts/validation/saed/measure.mjs DIR`, prints both beside the truth
  fixture DIR         writes the three patterns and references read by tests/saed-distortion.test.ts
"""

import gzip
import json
import math
import sys
from pathlib import Path

import numpy as np
import scipy
from scipy import ndimage, optimize

A = 4.0782
G_PER_PIXEL = 0.005
SIZE = 520
# h^2 + k^2 + l^2 of the first fcc lines, and heights in grey levels
LINES = {3: 120, 4: 60, 8: 45, 11: 50, 12: 18, 19: 25, 20: 22}
RADII = {n: math.sqrt(n) / A / G_PER_PIXEL for n in LINES}


def draw(ratio, azimuth, seed, noise=4.0, stop=False, spots=0, arcs=0, sigma=1.8, centre=(262.7, 255.4)):
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:SIZE, 0:SIZE] + 0.5
    dx, dy = x - centre[0], -(y - centre[1])  # y upwards, so angles are anticlockwise
    t = math.radians(azimuth)
    # undo the stretch: along the long axis divide by sqrt(ratio), across it multiply
    u = (dx * math.cos(t) + dy * math.sin(t)) / math.sqrt(ratio)
    v = (-dx * math.sin(t) + dy * math.cos(t)) * math.sqrt(ratio)
    r = np.hypot(u, v)
    img = 380 / (1 + (r / 22) ** 2)
    for n, h in LINES.items():
        ring = h * np.exp(-((r - RADII[n]) ** 2) / (2 * sigma**2))
        if arcs:
            ring *= np.abs(np.cos(arcs / 2 * (np.arctan2(v, u) - 0.4))) ** 30
        if spots:
            ring *= 0
            for _ in range(int(spots * n**0.5)):
                a = rng.uniform(0, 2 * math.pi)
                rr = RADII[n] + rng.normal(0, 0.8)
                uu, vv = rr * math.cos(a) * math.sqrt(ratio), rr * math.sin(a) / math.sqrt(ratio)
                px = centre[0] + uu * math.cos(t) - vv * math.sin(t)
                py = centre[1] - (uu * math.sin(t) + vv * math.cos(t))
                i0, j0 = int(py), int(px)
                if not (8 < i0 < SIZE - 8 and 8 < j0 < SIZE - 8):
                    continue
                part = np.s_[i0 - 7 : i0 + 8, j0 - 7 : j0 + 8]
                bright = rng.exponential(1.2 * h)
                ring[part] += bright * np.exp(
                    -((x[part] - px) ** 2 + (y[part] - py) ** 2) / (2 * 1.3**2)
                )
        img += ring
    if stop:
        s = math.radians(-50)
        along, across = dx * math.cos(s) + dy * math.sin(s), -dx * math.sin(s) + dy * math.cos(s)
        img[(along > -14) & (np.abs(across) < 10)] = 8
    img += rng.normal(0, noise, img.shape)
    return np.clip(np.rint(img), 0, 255).astype(np.uint8)


def ellipse_radius(theta, radius, eta, phi):
    return radius / np.sqrt(np.cosh(2 * eta) - np.sinh(2 * eta) * np.cos(2 * (theta - phi)))


def analyse(img, centre):
    """Ratio, azimuth, centre and ring radii, starting from the given centre."""
    data = ndimage.gaussian_filter(img.astype(float), 0.7)
    points = []
    for step in range(72):
        theta = math.radians(5 * step + 2.5)
        fan = theta + np.radians(np.linspace(-2, 2, 9))
        for k, (n, radius) in enumerate(RADII.items()):
            half = 9.0
            others = [abs(radius - o) for m, o in RADII.items() if m != n]
            half = min(half, 0.62 * min(others))
            r = np.arange(radius - half, radius + half, 0.5)
            px = centre[0] + np.outer(r, np.cos(fan)) - 0.5
            py = centre[1] - np.outer(r, np.sin(fan)) - 0.5
            if px.min() < 1 or py.min() < 1 or max(px.max(), py.max()) > SIZE - 2:
                continue
            line = ndimage.map_coordinates(data, [py, px], order=1).mean(axis=1)
            top = r[np.argmax(line)]
            try:
                p, cov = optimize.curve_fit(
                    lambda r, h, c, w, a, b: h * np.exp(-((r - c) ** 2) / (2 * w**2)) + a + b * (r - radius),
                    r,
                    line,
                    p0=[np.ptp(line), top, 2.0, line.min(), 0.0],
                    maxfev=400,
                )
            except RuntimeError:
                continue
            error = math.sqrt(cov[1, 1]) if np.isfinite(cov[1, 1]) else math.inf
            clear = p[0] > 6 * math.sqrt(max(cov[0, 0], 0)) and p[0] > 4
            if clear and error < 0.5 and 0.8 < abs(p[2]) < 4 and abs(p[1] - radius) < 0.85 * half:
                points.append((k, theta, p[1], max(error, 0.05)))
    if len(points) < 24:
        return None
    k, theta, r, error = (np.array(c) for c in zip(*points))
    k = k.astype(int)
    m = len(RADII)
    qx, qy = r * np.cos(theta), r * np.sin(theta)

    def residuals(p):
        x, y = qx - p[m + 2], qy - p[m + 3]
        eta, phi = math.hypot(p[m], p[m + 1]), math.atan2(p[m + 1], p[m]) / 2
        return (np.hypot(x, y) - ellipse_radius(np.arctan2(y, x), p[k], eta, phi)) / np.hypot(error, 0.15)

    start = [*RADII.values(), 1e-3, 1e-3, 0, 0]
    fit = optimize.least_squares(residuals, start, loss="soft_l1")
    p = fit.x
    eta, phi = math.hypot(p[m], p[m + 1]), math.degrees(math.atan2(p[m + 1], p[m]) / 2) % 180
    spacings = [1 / (p[i] * G_PER_PIXEL) if np.any(k == i) else None for i in range(m)]
    return {
        "ratio": math.exp(2 * eta),
        "azimuth": phi,
        "centre": [centre[0] + p[m + 2], centre[1] - p[m + 3]],
        "d": spacings,
        "points": len(points),
    }


CASES = [
    dict(ratio=1.0, azimuth=0),
    dict(ratio=1.005, azimuth=75),
    dict(ratio=1.01, azimuth=0),
    dict(ratio=1.01, azimuth=140),
    dict(ratio=1.02, azimuth=30),
    dict(ratio=1.02, azimuth=90, stop=True),
    dict(ratio=1.02, azimuth=165, noise=15.0),
    dict(ratio=1.03, azimuth=60, stop=True),
    dict(ratio=1.05, azimuth=120),
    dict(ratio=1.0, azimuth=0, spots=70),
    dict(ratio=1.02, azimuth=30, spots=70),
    dict(ratio=1.03, azimuth=110, spots=40, stop=True),
    dict(ratio=1.02, azimuth=45, arcs=2),
    dict(ratio=1.02, azimuth=45, arcs=4),
]
FIXTURE = [7, 10, 13]


def pgm(img):
    return b"P5\n%d %d\n255\n" % (img.shape[1], img.shape[0]) + img.tobytes()


def cases():
    for i, case in enumerate(CASES):
        centre = (262.7 + 0.31 * i, 255.4 - 0.17 * i)
        img = draw(**case, seed=100 + i, centre=centre)
        near = (round(centre[0]), round(centre[1]))
        yield i, case, centre, img, analyse(img, near)


command, out = sys.argv[1], Path(sys.argv[2])
true_d = [1 / (r * G_PER_PIXEL) for r in RADII.values()]
if command == "draw":
    listing = []
    for i, case, centre, img, result in cases():
        (out / f"case-{i}.pgm").write_bytes(pgm(img))
        listing.append(dict(file=f"case-{i}.pgm", truth=case, centre=centre, d=true_d, python=result))
    (out / "cases.json").write_text(json.dumps({"gPerPixel": G_PER_PIXEL, "cases": listing}, indent=1))
elif command == "fixture":
    listing = []
    for i, case, centre, img, result in cases():
        if i not in FIXTURE:
            continue
        name = f"saed-ellipse-{i}.pgm.gz"
        (out / name).write_bytes(gzip.compress(pgm(img), 9, mtime=0))
        listing.append(dict(file=name, truth=case, centre=centre, d=true_d, python=result))
    reference = {
        "generator": "scripts/validation/saed/ellipse.py",
        "versions": {"numpy": np.__version__, "scipy": scipy.__version__},
        "gPerPixel": G_PER_PIXEL,
        "cases": listing,
    }
    (out / "saed-ellipse-reference.json").write_text(json.dumps(reference, indent=1) + "\n")
elif command == "table":
    site = json.loads((out / "site.json").read_text())

    def worst(d):
        pairs = [(a, b) for a, b in zip(d, true_d) if a is not None]
        return f"{max(abs(a / b - 1) for a, b in pairs) * 100:.3f} % ({len(pairs)})" if pairs else "-"

    print("case | truth | this script | site | largest error in d: this script, site, site uncorrected")
    for case, s in zip(json.loads((out / "cases.json").read_text())["cases"], site):
        t, p = case["truth"], case["python"]
        extra = " ".join(f"{k}={v}" for k, v in t.items() if k not in ("ratio", "azimuth"))
        print(
            f"{case['file'][5:-4]} {extra or 'plain'} | {t['ratio']:.4f} {t['azimuth']:.0f} | "
            + (f"{p['ratio']:.4f} {p['azimuth']:.1f}" if p else "too few points")
            + " | "
            + (
                f"{s['ratio']:.4f}+-{s['ratioError']:.4f} {s['azimuth']:.1f}+-{s['azimuthError']:.1f}"
                f"{'' if s['significant'] else ' (not significant)'}"
                if s["ok"]
                else f"not determined: {s['reason']}"
            )
            + f" | {worst(p['d']) if p else '-'}, {worst(s['d'])}, {worst(s['dRound'])}"
        )
else:
    sys.exit(__doc__)
