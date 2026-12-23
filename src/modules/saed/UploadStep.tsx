import { useState } from 'preact/hooks';
import { FileDrop } from '../../ui/FileDrop';
import { HelpTip } from '../../ui/HelpTip';
import { SessionSection } from '../../ui/SessionSection';
import type { StepContext } from '../../ui/wizard/types';
import { newId } from '../particles/data';
import { decodeImage } from '../particles/decode';
import { pixelAspect, pixelNm, pixelPerNm } from '../../core/microscopy/pixelSize';
import { pixelSizeFromFile } from './analysis';
import { FORMAT_NAMES, IMAGE_ACCEPT, imageInfo, sha256Hex } from '../particles/imageFile';
import { cacheImage, clearImageCache } from '../particles/useImage';
import { initialSaedData, type SaedData } from './data';
import { EXAMPLE_DESCRIPTION, EXAMPLE_PER_PIXEL, makeExampleImage } from './example';
import { ImageGate, useSaedImage } from './ImageGate';
import { PatternViewer } from './PatternViewer';
import { SAED_SESSION_HINT, saedSession } from './session';
import { saedImages } from './store';

/** Wizard step 1: load a diffraction pattern, or the synthetic example. */
export function UploadStep({ data, update }: StepContext<SaedData>) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const imageState = useSaedImage(data);
  const missing = data.image !== null && imageState.status === 'error';
  const hasWork = data.centre !== null || data.addedRings.length > 0 || data.phases.length > 0;

  const load = async (name: string, blob: Blob, synthetic: boolean) => {
    setProblem(null);
    setNote(null);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const sha256 = await sha256Hex(bytes);
    const old = data.image;
    const same = missing && old?.sha256 != null && old.sha256 === sha256;
    if (!same && hasWork) {
      const question =
        missing && old
          ? `This is not the image the session was made with (${old.name}). Its centre and rings would not fit. Load it anyway and clear them? The candidate phases are kept.`
          : 'Replace the pattern? This clears the centre and the rings; the calibration and the candidate phases are kept.';
      if (!window.confirm(question)) return;
    }
    setBusy('Opening the image…');
    const result = await decodeImage(bytes, blob);
    if (!result.ok) {
      setProblem(result.error);
      setBusy(null);
      return;
    }
    const { image } = result;
    const id = newId();
    try {
      await saedImages.save(id, blob);
    } catch {
      image.notes.push(
        'This browser would not store the image, so it will have to be loaded again after a refresh.',
      );
    }
    cacheImage(id, image);
    setBusy(null);
    if (same && old) {
      update({ image: { ...old, id, notes: image.notes } });
      setNote('This is the image the session was made with, so its centre and rings apply again.');
      return;
    }
    const { pixelSize } = image.settings;
    const stored = pixelSize && pixelPerNm(pixelSize);
    if (pixelSize && pixelNm(pixelSize) !== null)
      image.notes.push(
        `The file gives the pixel size in ${pixelSize.unit}, so it looks like an image of the sample, not a diffraction pattern. For particle sizes, open it in the Particle Size tool.`,
      );
    if (pixelSize && stored && pixelAspect(pixelSize) > 0.005)
      image.notes.push(
        'The pixels are not square according to the file. The pixel size along x is used for both directions, so rings would come out slightly elliptical.',
      );
    const info = imageInfo(image, { id, name, synthetic, bytes: bytes.length, sha256 });
    update({
      ...initialSaedData,
      image: info,
      calibration: synthetic
        ? { kind: 'pixel', perPixel: EXAMPLE_PER_PIXEL }
        : stored
          ? { kind: 'pixel', perPixel: stored }
          : data.calibration,
      scaleBar: synthetic || stored ? null : data.scaleBar,
      phases: data.phases,
      shown: data.shown,
      tolerancePercent: data.tolerancePercent,
      plot: data.plot,
    });
  };

  const loadFiles = (list: FileList | File[] | null) => {
    const file = list?.[0];
    if (file) void load(file.name, file, false);
  };

  const loadExample = async () => {
    setBusy('Drawing the example…');
    try {
      await load('example-saed-gold-synthetic.png', await makeExampleImage(), true);
    } catch {
      setProblem('The example image could not be drawn in this browser.');
      setBusy(null);
    }
  };

  const remove = () => {
    clearImageCache();
    void saedImages.remove();
    update({ ...initialSaedData, phases: data.phases, shown: data.shown });
  };

  const info = data.image;
  return (
    <div class="particle-step saed-step">
      <p>
        Load a selected area electron diffraction (SAED) pattern of a polycrystalline or
        nanocrystalline sample: one with rings.{' '}
        <HelpTip term="SAED ring pattern">
          <p>
            In a TEM, an aperture selects an area of the sample and the lenses image its diffraction
            pattern. Many small crystals in random orientations give rings, one for each set of
            lattice planes, like a powder XRD pattern wrapped around the direct beam. The radius of
            a ring gives the spacing d of its planes, so the rings identify the phase. Patterns of a
            single crystal (spots) are not analysed here yet.
          </p>
        </HelpTip>
      </p>

      {info && (
        <article class="pattern-card" aria-label="Loaded pattern">
          <header class="pattern-card-header">
            <div class="pattern-name-field">
              <strong>{info.name}</strong>
              <span class="badge">{FORMAT_NAMES[info.format]}</span>
              {info.synthetic && <span class="badge badge-accent">Synthetic, not real data</span>}
            </div>
            <button type="button" class="btn btn-quiet" onClick={remove}>
              Remove<span class="visually-hidden"> the pattern</span>
            </button>
          </header>
          {missing && (
            <p class="message is-warning">
              <strong>Image needed:</strong> this session was made on {info.name} ({info.width} ×{' '}
              {info.height} pixels) but does not hold the image itself. Load the same file below to
              continue.
            </p>
          )}
          <ImageGate data={data}>
            {(image) => (
              <>
                <dl class="summary-grid">
                  <div>
                    <dt>Size</dt>
                    <dd>
                      {info.width} × {info.height} pixels
                    </dd>
                  </div>
                  <div>
                    <dt>Shown at</dt>
                    <dd>
                      {image.workScale < 1
                        ? `${Math.round(image.workScale * 100)} % (smaller working copy)`
                        : 'full size'}
                    </dd>
                  </div>
                  {info.pixelSize && (
                    <div>
                      <dt>Pixel size in the file</dt>
                      <dd>
                        {Number(info.pixelSize.x.toPrecision(5))} {info.pixelSize.unit}
                      </dd>
                    </div>
                  )}
                  {info.kV !== undefined && (
                    <div>
                      <dt>Accelerating voltage</dt>
                      <dd>{info.kV} kV</dd>
                    </div>
                  )}
                </dl>
                {pixelSizeFromFile(data) && (
                  <p class="message">
                    <strong>Calibrated:</strong> the pixel size stored in the file is used, so the
                    Calibrate step is already filled in. Check it with a standard when accuracy
                    matters.
                  </p>
                )}
                {info.synthetic && <p class="message">{EXAMPLE_DESCRIPTION}</p>}
                {info.notes.map((n) => (
                  <p key={n} class="message is-warning">
                    <strong>Check:</strong> {n}
                  </p>
                ))}
                <PatternViewer
                  data={data}
                  update={update}
                  image={image}
                  tool="pan"
                  label="Preview of the loaded pattern"
                />
              </>
            )}
          </ImageGate>
        </article>
      )}

      <FileDrop
        single
        target="saed"
        compact={info !== null}
        title="Drag and drop a diffraction pattern here"
        compactTitle="Use another pattern"
        button="Choose an image"
        formats="Gatan .dm3 or .dm4 (best: full camera depth, and the calibration is read from the file), TIFF, PNG or JPEG. The image stays on your device. Use an image without contrast stretching if you can."
        accept={IMAGE_ACCEPT}
        disabled={imageState.status === 'loading'}
        onFiles={loadFiles}
      />

      {!info && (
        <div class="upload-actions">
          <button type="button" class="btn" onClick={() => void loadExample()}>
            Try with example data
          </button>
          <span class="field-hint">
            Draws a synthetic gold ring pattern. It is not a real measurement.
          </span>
        </div>
      )}

      <p class="upload-status" role="status">
        {busy ?? note}
      </p>
      {problem && (
        <div class="import-problems" role="alert">
          <p>{problem}</p>
          <button type="button" class="btn btn-quiet" onClick={() => setProblem(null)}>
            Dismiss
          </button>
        </div>
      )}
      {!info && (
        <SessionSection
          codec={saedSession}
          data={data}
          update={update}
          step={0}
          stem="saed"
          hint={SAED_SESSION_HINT}
        />
      )}
    </div>
  );
}
