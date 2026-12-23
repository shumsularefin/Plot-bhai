"""Reads every microscope file in a folder with RosettaSciIO, for compare.ts.

The files are not kept in this repository, because the test data of RosettaSciIO
(https://github.com/hyperspy/rosettasciio, folders rsciio/tests/data/digitalmicrograph_* and
rsciio/tests/data/tiff) are under the GPL. Download the ones to check into a folder, then:

    pip install rosettasciio tifffile imagecodecs
    python -I scripts/validation/microscopy/reference.py FOLDER reference.json
    node scripts/validation/microscopy/compare.ts FOLDER reference.json
"""

import json
import pathlib
import sys

import numpy as np
from rsciio import digitalmicrograph, tiff

folder = pathlib.Path(sys.argv[1])
out = {}
for path in sorted(folder.rglob("*")):
    suffix = path.suffix.lower()
    if suffix not in (".dm3", ".dm4", ".tif", ".tiff"):
        continue
    reader = tiff if suffix.startswith(".tif") else digitalmicrograph
    try:
        signals = reader.file_reader(str(path))
    except Exception as error:  # the reference may refuse a file too
        out[str(path.relative_to(folder))] = {"error": str(error)}
        continue
    entries = []
    for signal in signals:
        data = np.asarray(signal["data"])
        if data.ndim < 2 or data.dtype.names or np.iscomplexobj(data):
            entries.append({"shape": list(data.shape), "plain": False})
            continue
        frame = data.reshape((-1, *data.shape[-2:]))[0].astype("float64")
        x = signal["axes"][-1]
        entries.append(
            {
                "shape": list(frame.shape),
                "plain": True,
                "sum": float(frame.sum()),
                "first": [float(v) for v in frame.ravel()[:5]],
                "scale": float(x["scale"]),
                "units": str(x["units"]),
            }
        )
    out[str(path.relative_to(folder))] = {"signals": entries}
pathlib.Path(sys.argv[2]).write_text(json.dumps(out, indent=1))
