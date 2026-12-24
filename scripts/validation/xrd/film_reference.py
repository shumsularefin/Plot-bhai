"""Reference values for the thin film wizard (tests/validation-xrd-film.test.ts), from other software:
refnx 0.1.68 (reflectivity, resolution smearing and a fitted noisy curve), xraylib 4.3 and
periodictable 2.1 (optical constants), and geometry written out here for the epitaxial film.

Run: python -I scripts/validation/xrd/film_reference.py > tests/fixtures/validation/xrd-film.json
"""
import json
import numpy as np
import xraylib as xl
import periodictable as pt
from periodictable import xsf
from refnx.analysis import CurveFitter, Objective, Transform
from refnx.dataset import ReflectDataset
from refnx.reflect import SLD, ReflectModel, reflectivity

LAM = 1.5405929
E = 12.398419843 / LAM
out = {'wavelength': LAM}

# Optical constants: delta and beta.
out['optics'] = []
for f, counts, rho in [('Si', {'Si': 1}, 2.33), ('TiO2', {'Ti': 1, 'O': 2}, 3.9), ('Au', {'Au': 1}, 19.3),
                       ('Ta2O5', {'Ta': 2, 'O': 5}, 8.2), ('Ni', {'Ni': 1}, 8.9)]:
    n = xsf.index_of_refraction(pt.formula(f), density=rho, wavelength=LAM)
    out['optics'].append({'formula': f, 'counts': counts, 'density': rho,
                          'xraylib': [1 - xl.Refractive_Index_Re(f, E, rho), xl.Refractive_Index_Im(f, E, rho)],
                          'periodictable': [1 - n.real, -n.imag]})

# Reflectivity of stacks given as (thickness, SLD, iSLD, roughness) in A and 1e-6 / A^2.
stacks = {
    'bare': [[0, 0, 0, 0], [0, 20.07, 0.458, 3.0]],
    'oxide': [[0, 0, 0, 0], [350, 31.2, 1.5, 6.0], [0, 20.07, 0.458, 2.0]],
    'three': [[0, 0, 0, 0], [40, 60.0, 3.0, 4.0], [220, 124.0, 11.0, 5.0], [15, 18.9, 0.24, 3.0], [0, 20.07, 0.458, 2.0]],
}
theta = np.linspace(0.05, 4, 80)
q = 4 * np.pi * np.sin(np.radians(theta)) / LAM
out['reflectivity'] = {'theta': list(theta), 'stacks': [
    {'name': k, 'slabs': s, 'R': list(reflectivity(q, np.array(s, float), dq=0))} for k, s in stacks.items()]}

# Resolution: FWHM in theta of 0.02 deg applied by refnx (constant dq from dtheta).
fwhm = 0.02
fine = np.linspace(0.3, 2, 60)
qf = 4 * np.pi * np.sin(np.radians(fine)) / LAM
dq = 4 * np.pi / LAM * np.cos(np.radians(fine)) * np.radians(fwhm)
from refnx.reflect import SLD as S
air, film, si = S(0), S(31.2 + 1.5j), S(20.07 + 0.458j)
m = ReflectModel(air | film(350, 6) | si(0, 2), bkg=0, dq_type='pointwise', threads=1, quad_order=41)
out['smeared'] = {'theta': list(fine), 'fwhm': fwhm, 'R': list(m(qf, x_err=dq))}

# A noisy curve made and fitted by refnx: log10 residuals, as in the wizard.
rng = np.random.default_rng(7)
th = np.arange(0.25, 3.0, 0.01)
qq = 4 * np.pi * np.sin(np.radians(th)) / LAM
truth = ReflectModel(air | film(352, 7) | si(0, 3), scale=1, bkg=0, dq=0, threads=1)
counts = rng.poisson(1e7 * truth(qq) + 5).astype(float)
keep = counts > 0
th, qq, counts = th[keep], qq[keep], counts[keep]
f2 = SLD(31.0 + 1.5j)
layer = f2(340, 5)
model = ReflectModel(air | layer | si(0, 2), scale=1e7, bkg=4, dq=0, threads=1)
model.scale.setp(vary=True, bounds=(3e6, 3e7)); model.bkg.setp(vary=True, bounds=(0.5, 50))
layer.thick.setp(vary=True, bounds=(250, 450)); layer.rough.setp(vary=True, bounds=(0, 20))
f2.real.setp(vary=True, bounds=(20, 45)); model.structure[-1].rough.setp(vary=True, bounds=(0, 20))
# Equal weights on log10: sigma of y chosen so every log residual has the same weight.
obj = Objective(model, ReflectDataset((qq, counts, counts * np.log(10) * 0.05)), transform=Transform('logY'))
fit = CurveFitter(obj)
fit.fit('differential_evolution', seed=1, workers=1); fit.fit('least_squares')
names = ['scale', 'bkg', 'thickness', 'sld', 'roughness', 'substrateRoughness']
pars = [model.scale, model.bkg, layer.thick, f2.real, layer.rough, model.structure[-1].rough]
res = np.log10(counts) - np.log10(model(qq))
s = np.sqrt((res**2).sum() / (len(res) - 6)) / 0.05
out['fit'] = {'theta': list(np.round(th, 6)), 'counts': list(counts), 'rms': float(np.sqrt((res**2).mean())),
              'iSld': 1.5, 'substrate': [20.07, 0.458],
              'parameters': {n: {'value': float(p.value), 'se': float(p.stderr * s)} for n, p in zip(names, pars)}}

# Epitaxy: SiGe-like film strained tetragonally on Si; angles from the lattice, with an offset added.
as_, a0, nu, R = 5.4310, 5.4760, 0.28, 0.35
apar = as_ + R * (a0 - as_)
aperp = a0 - 2 * nu / (1 - nu) * (apar - a0)
tt = lambda d: 2 * np.degrees(np.arcsin(LAM / 2 / d))
off = 0.013
out['epitaxy'] = {'substrate': as_, 'a0': a0, 'nu': nu, 'R': R, 'inPlane': apar, 'normal': aperp, 'offset': off,
                  'sub004': tt(as_ / 4) + off, 'film004': tt(aperp / 4) + off,
                  'film224': tt(1 / np.sqrt(8 / apar**2 + 16 / aperp**2)) + off}
out['satellites'] = {'period': 123.4, 'twoTheta': list(2 * np.degrees(np.arcsin(LAM / 2 * (0.7365 + np.arange(-2, 3) / 123.4))))}
print(json.dumps(out))
