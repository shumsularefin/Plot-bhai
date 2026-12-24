"""Structure factors and electron density maps from gemmi, for tests/validation-density.test.ts.

gemmi (https://gemmi.readthedocs.io, checked with 0.7.5) calculates F(hkl) of alpha-quartz
(COD 5000035, non-centrosymmetric, with anisotropic U added for the test) and zincite (COD
1577381, anisotropic U from the file), and the calculated and difference maps by its own symmetry
expansion and Fourier transform. The "observed" amplitudes are F_calc changed by a fixed rule.

    pip install gemmi numpy
    python scripts/validation/xrd/density_gemmi.py > tests/fixtures/validation/density-gemmi.json

With a file name it reads a refinement CIF written by the site back with gemmi and prints it.
"""

import json
import math
import sys

import gemmi
import numpy as np

STRUCTURES = [
    {
        "name": "alpha-quartz",
        "hm": "P 32 2 1",
        "cell": [4.91239, 4.91239, 5.40385, 90, 90, 120],
        "atoms": [
            ("Si1", "Si", [0.4701, 0, 2 / 3], [0.007, 0.005, 0.006, 0.0025, 0.0004, 0.0008]),
            ("O1", "O", [0.4139, 0.2674, 0.7856], [0.015, 0.011, 0.012, 0.009, -0.003, -0.0045]),
        ],
        "dmin": 0.9,
        "grid": [48, 48, 60],
    },
    {
        "name": "zincite",
        "hm": "P 63 m c",
        "cell": [3.251, 3.251, 5.209, 90, 90, 120],
        "atoms": [
            ("Zn", "Zn", [1 / 3, 2 / 3, 0], [0.0068, 0.0068, 0.0061, 0.0034, 0, 0]),
            ("O", "O", [1 / 3, 2 / 3, 0.3823], [0.007, 0.007, 0.008, 0.0035, 0, 0]),
        ],
        "dmin": 0.8,
        "grid": [36, 36, 54],
    },
]


def small_structure(s):
    st = gemmi.SmallStructure()
    st.cell = gemmi.UnitCell(*s["cell"])
    st.spacegroup_hm = s["hm"]
    st.spacegroup = gemmi.SpaceGroup(s["hm"])
    for label, element, x, u in s["atoms"]:
        site = gemmi.SmallStructure.Site()
        site.label = label
        site.type_symbol = element
        site.element = gemmi.Element(element)
        site.fract = gemmi.Fractional(*x)
        site.occ = 1
        site.aniso = gemmi.SMat33d(*u)
        st.add_site(site)
    st.setup_cell_images()
    st.change_occupancies_to_crystallographic()
    return st


def main():
    out = []
    for s in STRUCTURES:
        st = small_structure(s)
        calc = gemmi.StructureFactorCalculatorX(st.cell)
        hkl = gemmi.make_miller_array(st.cell, st.spacegroup, s["dmin"], unique=True)
        f = np.array([calc.calculate_sf_from_small_structure(st, h.tolist()) for h in hkl])
        fo = np.abs(f) * (1 + 0.1 * np.cos(hkl @ np.array([1, 2, 3])))
        maps = {}
        for name, coefficient in (
            ("calculated", f),
            ("difference", (fo - np.abs(f)) * np.exp(1j * np.angle(f))),
        ):
            data = gemmi.ComplexAsuData(
                st.cell, st.spacegroup, hkl, coefficient.astype(np.complex64)
            )
            maps[name] = np.array(data.transform_f_phi_to_map(exact_size=s["grid"]), copy=True)
        n = s["grid"]
        points = [
            [i, j, k] for i in range(0, n[0], 7) for j in range(0, n[1], 11) for k in range(0, n[2], 13)
        ]
        out.append(
            {
                "name": s["name"],
                "cell": s["cell"],
                "ops": [op.triplet() for op in st.spacegroup.operations()],
                "atoms": [
                    {"label": a, "element": e, "x": x, "uAniso": u} for a, e, x, u in s["atoms"]
                ],
                "dmin": s["dmin"],
                "grid": n,
                "reflections": [
                    {
                        "hkl": h.tolist(),
                        "f": round(float(abs(c)), 5),
                        "phase": round(math.degrees(np.angle(c)), 4),
                        "fo": round(float(o), 5),
                    }
                    for h, c, o in zip(hkl, f, fo)
                ],
                "points": points,
                "maps": {
                    k: [round(float(m[tuple(p)]), 5) for p in points] for k, m in maps.items()
                },
            }
        )
    json.dump({"gemmi": gemmi.__version__, "structures": out}, sys.stdout)


def read_back(path):
    block = gemmi.cif.read(path).sole_block()
    st = gemmi.make_small_structure_from_block(block)
    print(st.cell, st.spacegroup.hm)
    for a in st.sites:
        print(a.label, a.element.name, a.fract.tolist(), a.occ, round(a.u_iso, 5))
    print(len(block.find("_refln_index_", ["h", "k", "l"])), "reflections")


if __name__ == "__main__":
    read_back(sys.argv[1]) if len(sys.argv) > 1 else main()
