"""Test patterns for phase identification, for docs/validation.md and
tests/validation-identification.test.ts.

Every pattern is calculated by pymatgen (https://pymatgen.org) from a second, separately published
structure of a phase in the library; that structure is not in the library itself. The list of second
structures (second.json) and their CIF files are left by scripts/build-identification-library.ts in
scripts/source-cache/identification. Added are K-alpha-2, a zero error up to 0.12 deg, peak widths of
0.08 to 0.3 deg, preferred orientation (log-normal, sigma up to 0.35 per reflection), background and
counting noise. The first patterns are single phases, the others mixtures of 2 or 3 phases of at
least 12 wt% before rescaling.

    pip install pymatgen numpy
    python identification.py <cif folder> <second.json> <out.json> <singles> <mixtures> <seed> <library.json>
"""
import json,sys,warnings,os,numpy as np
from concurrent.futures import ProcessPoolExecutor
warnings.filterwarnings('ignore')
from pymatgen.io.cif import CifParser
from pymatgen.analysis.diffraction.xrd import XRDCalculator
C=sys.argv[1]; sec=json.load(open(sys.argv[2])); out=sys.argv[3]; N=int(sys.argv[4]); M=int(sys.argv[5]); seed=int(sys.argv[6])
lib={str(p[0]):p for p in json.load(open(sys.argv[7]))['phases']}
x=np.arange(10,90,0.02)
def lines(pair):
    a,b=pair
    try:
        s=CifParser(f'{C}/{b}.cif',occupancy_tolerance=1.1).parse_structures(primitive=False)[0]
        if len(s)>120: return None
        r=[]
        for w,k in ((1.540593,1),(1.544427,0.5)):
            p=XRDCalculator(wavelength=w).get_pattern(s,two_theta_range=(5,92),scaled=False)
            r.append((p.x.tolist(),(p.y*k).tolist(),[str(h[0]['hkl']) for h in p.hkls]))
        v=float(s.volume); m=float(s.composition.weight)
        return a,b,r,v,m
    except Exception as e: return None
def curve(L,rng,fw,shift,tex):
    y=np.zeros_like(x); t={}
    for xs,ys,h in L[2]:
        for p,i,k in zip(xs,ys,h):
            if k not in t: t[k]=np.exp(rng.normal(0,tex))
            u=((x-p-shift)/(fw/2))**2; y+=i*t[k]*(0.5/(1+u)+0.5*np.exp(-np.log(2)*u))
    return y/L[3]**2   # intensity per volume
def pattern(Ls,wt,rng):
    fw=rng.uniform(.08,.3); sh=rng.uniform(-.12,.12); tex=rng.uniform(0,.35)
    y=sum(w/(L[4]/L[3])*curve(L,rng,fw,sh,tex) for L,w in zip(Ls,wt))
    top=10**rng.uniform(3,4.2); bg=top*rng.uniform(.03,.15)
    y=y/y.max()*top+bg*(1+2*np.exp(-(x-10)/12)); y=rng.poisson(y)
    return dict(truth=[int(L[0]) for L in Ls],from_=[int(L[1]) for L in Ls],w=list(map(float,wt)),fw=fw,shift=sh,tex=tex,top=top,y=y.tolist())
if __name__=='__main__':
    rng=np.random.default_rng(seed); ids=[(a,b) for a,b in sec.items() if a in lib]; rng.shuffle(ids)
    with ProcessPoolExecutor(3) as ex: L=[l for l in ex.map(lines,ids[:int(N*1.25)],chunksize=4) if l]
    P=[pattern([l],[1.],rng) for l in L[:N]]
    for _ in range(M):
        k=rng.integers(2,4); i=rng.choice(len(L),k,replace=False); w=rng.dirichlet(np.ones(k)*4); w=np.maximum(w,.12); w/=w.sum()
        P.append(pattern([L[j] for j in i],w,rng))
    json.dump(P,open(out,'w')); print(len(L),len(P))
