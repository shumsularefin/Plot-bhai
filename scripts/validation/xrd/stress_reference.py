"""Independent reference values for the residual stress wizard (tests/validation-xrd-stress.test.ts).

Elastic constants: S1 and 1/2 S2 of cubic polycrystals by averaging the full fourth-rank tensors over
grains numerically, with no use of the closed formulas in src/core/xrd/stress/elastic.ts.
- Reuss: the strain along the measured direction of grains under the mean stress, averaged over the
  rotation about the hkl normal.
- Voigt: the inverse of the stiffness tensor averaged over random rotations (Gauss quadrature).
- Kroener: every grain is an Eshelby sphere in the average medium; the constraint tensor is built from
  the Eshelby tensor of a sphere, and the average medium is iterated until <strain> = applied strain.

Run: python -I scripts/validation/xrd/stress_reference.py > tests/fixtures/validation/xrd-stress.json
"""
import json
import numpy as np

MAT = {'fe-alpha': (231.4, 134.7, 116.4), 'cu': (169.68, 122.55, 74.493), 'w': (522.39, 204.37, 160.83)}
HKL = [(2, 1, 1), (2, 0, 0), (3, 1, 1), (2, 2, 2), (4, 2, 0)]
I = np.eye(3)
Is = 0.5 * (np.einsum('ik,jl->ijkl', I, I) + np.einsum('il,jk->ijkl', I, I))
J = np.einsum('ij,kl->ijkl', I, I) / 3


def cubic(c11, c12, c44):
    c = c12 * np.einsum('ij,kl->ijkl', I, I) + 2 * c44 * Is
    for i in range(3):
        c[i, i, i, i] += c11 - c12 - 2 * c44
    return c


def mandel(t):
    p = [(0, 0), (1, 1), (2, 2), (1, 2), (0, 2), (0, 1)]
    f = [1, 1, 1, 2**.5, 2**.5, 2**.5]
    return np.array([[t[a + b] * f[i] * f[j] for j, b in enumerate(p)] for i, a in enumerate(p)])


def unmandel(m):
    p = {(0, 0): 0, (1, 1): 1, (2, 2): 2, (1, 2): 3, (2, 1): 3, (0, 2): 4, (2, 0): 4, (0, 1): 5, (1, 0): 5}
    f = [1, 1, 1, 2**.5, 2**.5, 2**.5]
    t = np.zeros((3, 3, 3, 3))
    for a, i in p.items():
        for b, j in p.items():
            t[a + b] = m[i, j] / (f[i] * f[j])
    return t


inv4 = lambda t: unmandel(np.linalg.inv(mandel(t)))
dot = lambda a, b: np.einsum('ijmn,mnkl->ijkl', a, b)
rot = lambda t, r: np.einsum('ia,jb,kc,ld,abcd->ijkl', r, r, r, r, t, optimize=True)


def all_rotations():
    x, w = np.polynomial.legendre.leggauss(6)
    out = []
    for a in np.arange(8) * np.pi / 4:
        for g in np.arange(8) * np.pi / 4:
            for c, wc in zip(x, w):
                s = (1 - c * c)**.5
                za = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
                y = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
                zg = np.array([[np.cos(g), -np.sin(g), 0], [np.sin(g), np.cos(g), 0], [0, 0, 1]])
                out.append((za @ y @ zg, wc / 2 / 64))
    return out


ROT = all_rotations()
mean = lambda f: sum(w * f(r) for r, w in ROT)


def fibre(hkl):
    n = np.array(hkl, float); n /= np.linalg.norm(n)
    u = np.cross(n, [0.3, 0.5, 0.8]); u /= np.linalg.norm(u)
    v = np.cross(n, u)
    for g in np.arange(24) * np.pi / 12:
        a = np.cos(g) * u + np.sin(g) * v
        yield np.array([a, np.cross(n, a), n])  # rows: laboratory axes in crystal axes, z along hkl


def dec(tensor, hkl):
    """tensor: crystal tensor turning the mean stress into the grain strain."""
    m = np.mean([rot(tensor, r) for r in fibre(hkl)], axis=0)
    # strain along z for a stress sigma along x is S1; for sigma along z it is S1 + 1/2 S2
    return {'s1': 1e3 * m[2, 2, 0, 0], 'halfS2': 1e3 * (m[2, 2, 2, 2] - m[2, 2, 0, 0])}


def kroner(c):
    ceff = mean(lambda r: rot(c, r))
    for _ in range(100):
        # isotropic part
        k = np.einsum('iijj', ceff) / 9
        g = (np.einsum('ijij', ceff) - 3 * k) / 10
        nu = (3 * k - 2 * g) / (2 * (3 * k + g))
        esh = (1 + nu) / (3 * (1 - nu)) * J + 2 * (4 - 5 * nu) / (15 * (1 - nu)) * (Is - J)
        # strain in grain = [I + E : C^-1 : (c - C)]^-1 : mean strain
        a = lambda r: inv4(Is + dot(esh, dot(inv4(ceff), rot(c, r) - ceff)))
        new = mean(lambda r: dot(rot(c, r), a(r)))
        if np.abs(new - ceff).max() < 1e-10:
            break
        ceff = new
    conc = inv4(Is + dot(esh, dot(inv4(ceff), c - ceff)))
    return dot(conc, inv4(ceff)), g


out = {'constants': [], 'tilts': None}
for name, cij in MAT.items():
    c = cubic(*cij)
    voigt = inv4(mean(lambda r: rot(c, r)))
    kr, g = kroner(c)
    for hkl in HKL:
        out['constants'].append({
            'material': name, 'hkl': hkl, 'reuss': dec(inv4(c), hkl), 'voigt': dec(voigt, hkl),
            'kroner': dec(kr, hkl), 'kronerShear': g})

# Tilts: a full stress tensor in the sample frame, the strain projected on the diffraction vector.
s1, hs2 = -1.3e-6, 5.8e-6
sigma = np.array([[420., 60, -55], [60, 150, 20], [-55, 20, 0]])
eps = hs2 * sigma + s1 * np.trace(sigma) * I
phi = np.radians(30)
rng = np.random.default_rng(4)
rows = []
for psi in [-50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50]:
    p = np.radians(psi)
    q = np.array([np.sin(p) * np.cos(phi), np.sin(p) * np.sin(phi), np.cos(p)])
    d = 1.1702 * (1 + q @ eps @ q)
    rows.append({'psi': psi, 'd': d, 'noisy': d + rng.normal(0, 3e-5)})
e = np.array([np.cos(phi), np.sin(phi), 0])
X = np.array([[1, np.sin(np.radians(r['psi']))**2, np.sin(2 * np.radians(r['psi']))] for r in rows])
y = np.array([r['noisy'] for r in rows])
import scipy.optimize as so
f = lambda p: (X @ p - y) / 3e-5
sol = so.least_squares(f, [1.17, 0, 0], x_scale=[1, 1e-3, 1e-3], xtol=1e-15, ftol=1e-15, gtol=1e-15)
cov = np.linalg.inv(sol.jac.T @ sol.jac)
out['tilts'] = {'s1': s1 * 1e6, 'halfS2': hs2 * 1e6, 'd0': 1.1702, 'normal': float(e @ sigma @ e),
                'shear': float(e @ sigma @ [0, 0, 1]), 'sigmaD': 3e-5, 'rows': rows,
                'fit': {'p': list(sol.x), 'se': list(np.sqrt(np.diag(cov))), 'chi2': float((sol.fun**2).sum() / 8)}}
print(json.dumps(out, indent=1))
