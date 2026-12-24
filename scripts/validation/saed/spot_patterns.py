"""Single-crystal spot patterns with known answers, made without any code of this site.

Usage: python -I spot_patterns.py <repo dir> <output.json> [zones per phase] [seed] [levels]

For phases in all seven crystal systems (CIF files in scripts/cif-cache, read by pymatgen, and one
triclinic polymer from data/reference/polymers.json) and their zone axes in order of length:
 - the reciprocal lattice is pymatgen's (Lattice.reciprocal_lattice_crystallographic),
 - reflections of the zone get their kinematic structure factors here, with numpy, from pymatgen's
   atom positions and its electron scattering parameters (ATOMIC_SCATTERING_PARAMS of
   pymatgen.analysis.diffraction.tem), so absences come from the atoms, not from symmetry rules,
 - forbidden reflections that are the sum of two allowed ones appear with a probability of 1/2, as
   double diffraction makes them do,
 - the pattern is turned by a random angle and disturbed: position noise, elliptical distortion,
   an error of the scale, spots left out, spots that do not belong.
Symmetry equivalents for the comparison come from spglib (through pymatgen).

Level 1 "clean", 2 "typical", 3 "poor": see LEVELS. Positions are pixels from the centre, x right
and y down; the zone axis points out of the image towards the viewer.
"""
import itertools, json, os, sys, warnings
import numpy as np
import pymatgen.core
from pymatgen.analysis.diffraction.tem import ATOMIC_SCATTERING_PARAMS
from pymatgen.core import Lattice, Structure
from pymatgen.core.operations import SymmOp
from pymatgen.io.cif import CifParser
from pymatgen.symmetry.analyzer import SpacegroupAnalyzer

warnings.filterwarnings('ignore')

PHASES = {
    'cubic': ['9008463', '2104737', '9006587', '9007497', '9001364', '1009013'],
    'hexagonal': ['1577381', '1531960', '9011577'],
    'trigonal': ['5000035', '1000032', '9015390', '1011330'],
    'tetragonal': ['9007531', '9015929', '2300612', '9009162'],
    'orthorhombic': ['9009087', '9012221', '9009669', '9002158'],
    'monoclinic': ['9007448', '7212242', '9013437'],
    'triclinic': ['pet'],
}
# noise (px), distortion (|difference of the two axes| / 2), scale error, share left out, extra spots
LEVELS = {
    1: dict(noise=0.3, distortion=0.002, scale=0.01, left_out=0.0, extra=0),
    2: dict(noise=0.7, distortion=0.006, scale=0.03, left_out=0.1, extra=3),
    3: dict(noise=1.5, distortion=0.012, scale=0.05, left_out=0.3, extra=8),
}
RADIUS = 900  # px: spots farther out are off the image
MOST = 60     # spots kept, the nearest to the centre


def polymer(repo, name):
    data = json.load(open(os.path.join(repo, 'data', 'reference', 'polymers.json')))
    p = next(p for p in data['phases'] if p['id'] == name)
    c = p['cell']
    lattice = Lattice.from_parameters(c['a'], c['b'], c['c'], c['alpha'], c['beta'], c['gamma'])
    species, coords = [], []
    for atom in p['structure']['atoms']:
        for op in p['structure']['ops']:
            x = SymmOp.from_xyz_str(op).operate(atom['x']) % 1
            if not any(s == atom['element'] and np.all(np.abs((x - y + 0.5) % 1 - 0.5) < 1e-3)
                       for s, y in zip(species, coords)):
                species.append(atom['element'])
                coords.append(x)
    return Structure(lattice, species, coords)


def structure_of(repo, source):
    if source.isdigit():
        path = os.path.join(repo, 'scripts', 'cif-cache', f'{source}.cif')
        return CifParser(path, occupancy_tolerance=10).parse_structures(primitive=False)[0]
    return polymer(repo, source)


def amplitudes(structure, hkl, g):
    """|F| for electrons of each hkl (rows), g = 1/d in 1/A, with an overall B of 0.5 A^2."""
    s2 = (g / 2) ** 2
    total = np.zeros(len(hkl), dtype=complex)
    for site in structure:
        phase = np.exp(2j * np.pi * (hkl @ site.frac_coords))
        for element, occupancy in site.species.items():
            c = np.array(ATOMIC_SCATTERING_PARAMS[element.symbol])
            f = (c[:, 0][None, :] * np.exp(-c[:, 1][None, :] * s2[:, None])).sum(axis=1)
            total += occupancy * f * phase
    return np.abs(total) * np.exp(-0.5 * s2)


def laue_rotations(structure):
    ops = SpacegroupAnalyzer(structure, symprec=0.01).get_symmetry_operations(cartesian=False)
    seen = {}
    for op in ops:
        r = np.rint(op.rotation_matrix).astype(int)
        for m in (r, -r):
            seen[tuple(m.ravel().tolist())] = m
    return list(seen.values())


def zones_by_length(structure, rotations, count, largest=5):
    m = structure.lattice.matrix
    axes = []
    for u in itertools.product(range(-largest, largest + 1), repeat=3):
        if u == (0, 0, 0) or np.gcd.reduce(u) != 1:
            continue
        axes.append((float(np.linalg.norm(np.array(u) @ m)), u))
    # Positive indices first among equals, so the list reads well.
    axes.sort(key=lambda t: (round(t[0], 6), sum(v < 0 for v in t[1]), [-v for v in t[1]]))
    out, done = [], set()
    for length, u in axes:
        if u in done:
            continue
        for r in rotations:
            done.add(tuple((r @ np.array(u)).tolist()))
        out.append(u)
        if len(out) == count:
            break
    return out


def pattern(structure, u, level, rng):
    b = structure.lattice.reciprocal_lattice_crystallographic.matrix  # rows a*, b*, c*
    u = np.array(u)
    # Out to 1.6 1/A (or the nearest 400 reflections): find the plane's points.
    gmax = 1.8
    n = [int(np.ceil(gmax * e)) for e in structure.lattice.abc]
    grid = np.stack(np.meshgrid(*[np.arange(-k, k + 1) for k in n], indexing='ij'), -1).reshape(-1, 3)
    grid = grid[(grid @ u == 0) & np.any(grid != 0, axis=1)]
    vec = grid @ b
    g = np.linalg.norm(vec, axis=1)
    keep = g <= gmax
    grid, vec, g = grid[keep], vec[keep], g[keep]
    f = amplitudes(structure, grid, g)
    allowed = f > 1e-4 * f.max()
    keys = {tuple(h) for h in grid[allowed].tolist()}
    double = np.array([
        (not a) and any(tuple((h - np.array(k)).tolist()) in keys for k in keys)
        for h, a in zip(grid, allowed)
    ]) if (~allowed).any() else np.zeros(len(grid), bool)
    # In the plane: z along the axis towards the viewer, x and y right-handed with it.
    z = u @ structure.lattice.matrix
    z = z / np.linalg.norm(z)
    x = vec[np.argmin(g)] / g.min()
    y = np.cross(z, x)
    plane = np.stack([vec @ x, vec @ y], 1)
    # What a detector shows: strong enough under a fall-off with g; |F|^2 spans many decades, so the
    # faintest spots recorded are taken at 1e-3 of the strongest, about what 8 to 12 bits hold.
    seen_i = f ** 2 * np.exp(-((g / 0.9) ** 2))
    shown = allowed & (seen_i > 1e-3 * seen_i.max())
    shown |= double & (rng.random(len(grid)) < 0.5) & (g < 0.9)
    if shown.sum() < 4:
        return None
    # The shortest spot sits at 60 to 160 px.
    per_pixel = g[shown].min() / rng.uniform(60, 160)
    L = LEVELS[level]
    idx = np.where(shown & (g / per_pixel < RADIUS))[0]
    idx = idx[np.argsort(g[idx], kind='stable')][:MOST]
    idx = idx[rng.random(len(idx)) >= L['left_out']]
    if len(idx) < 4 or np.linalg.matrix_rank(plane[idx], tol=1e-6) < 2:
        return None
    turn = rng.uniform(0, 2 * np.pi)
    rot = np.array([[np.cos(turn), -np.sin(turn)], [np.sin(turn), np.cos(turn)]])
    axis = rng.uniform(0, np.pi)
    e = L['distortion'] * rng.uniform(0.3, 1)
    n2 = np.array([np.cos(axis), np.sin(axis)])
    stretch = np.eye(2) * (1 - e) + 2 * e * np.outer(n2, n2)
    p = (plane[idx] / per_pixel) @ rot.T @ stretch.T + rng.normal(0, L['noise'], (len(idx), 2))
    spots = [[round(float(q[0]), 1), round(float(-q[1]), 1), *map(int, grid[i])] for q, i in zip(p, idx)]
    for _ in range(L['extra']):
        r, t = RADIUS * np.sqrt(rng.random()), rng.uniform(0, 2 * np.pi)
        spots.append([round(float(r * np.cos(t)), 1), round(float(r * np.sin(t)), 1)])
    scale = 1 + rng.uniform(-L['scale'], L['scale'])
    return {
        'axis': [int(v) for v in u],
        'level': level,
        'perPixel': float(f'{per_pixel * scale:.5g}'),  # what the user would be told, 1/A per px
        'scale': round(float(scale), 4),
        'forbidden': int(double[idx].sum()),
        'spots': spots,
    }


if __name__ == '__main__':
    repo, output = sys.argv[1], sys.argv[2]
    count = int(sys.argv[3]) if len(sys.argv) > 3 else 4
    seed = int(sys.argv[4]) if len(sys.argv) > 4 else 1
    levels = [int(v) for v in sys.argv[5]] if len(sys.argv) > 5 else [2]
    rng = np.random.default_rng(seed)
    out = {
        'source': f'pymatgen {pymatgen.core.__version__}',
        'made': 'scripts/validation/saed/spot_patterns.py',
        'phases': [],
    }
    for system, sources in PHASES.items():
        for source in sources:
            structure = structure_of(repo, source)
            rotations = laue_rotations(structure)
            entry = {
                'source': source,
                'system': system,
                'formula': structure.composition.reduced_formula,
                'laue': [''.join('-0+'[v + 1] for v in r.ravel()) for r in rotations],
                'cases': [],
            }
            # One triclinic phase stands for its system, so it gets more zones.
            zones = zones_by_length(structure, rotations, count * (3 if system == 'triclinic' else 1))
            for u in zones:
                for level in levels:
                    case = pattern(structure, u, level, rng)
                    if case:
                        entry['cases'].append(case)
            out['phases'].append(entry)
            print(system, source, entry['formula'], len(rotations), [c['axis'] for c in entry['cases']][:6])
    json.dump(out, open(output, 'w'), separators=(',', ':'))
    print('cases', sum(len(p['cases']) for p in out['phases']))
