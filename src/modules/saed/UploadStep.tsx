import { useRef, useState } from 'preact/hooks';
import { HelpTip } from '../../ui/HelpTip';
import { SessionSection } from '../../ui/SessionSection';
import type { StepContext } from '../../ui/wizard/types';
import { newId, type ImageInfo } from '../particles/data';
import { decodeImage } from '../particles/decode';
import { ImageViewer } from '../particles/ImageViewer';
import { cacheImage, clearImageCache } from '../particles/useImage';
import { initialSaedData, type SaedData } from './data';
import { EXAMPLE_DESCRIPTION, EXAMPLE_PER_PIXEL, makeExampleImage } from './example';
import { ImageGate, useSaedImage } from './ImageGate';
import { SAED_SESSION_HINT, saedSession } from './session';
import { saedImages } from './store';

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  try {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

const FORMAT_NAMES = { png: 'PNG', jpeg: 'JPEG', tiff: 'TIFF' } as const;

/** Wizard step 1: load a diffraction pattern, or the synthetic example. */
export function UploadStep({ data, update }: StepContext<SaedData>) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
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
    const result = await decodeImage(name, bytes, blob);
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
    const info: ImageInfo = {
      id,
      name,
      width: image.width,
      height: image.height,
      format: image.format,
      synthetic,
      notes: image.notes,
      bytes: bytes.length,
      sha256,
    };
    update({
      ...initialSaedData,
      image: info,
      calibration: synthetic ? { kind: 'pixel', perPixel: EXAMPLE_PER_PIXEL } : data.calibration,
      scaleBar: synthetic ? null : data.scaleBar,
      phases: data.phases,
      shown: data.shown,
      tolerancePercent: data.tolerancePercent,
      plot: data.plot,
    });
  };

  const loadFiles = (list: FileList | null) => {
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
                </dl>
                {info.synthetic && <p class="message">{EXAMPLE_DESCRIPTION}</p>}
                {info.notes.map((n) => (
                  <p key={n} class="message is-warning">
                    <strong>Check:</strong> {n}
                  </p>
                ))}
                <ImageViewer image={image} tool="pan" label="Preview of the loaded pattern" />
              </>
            )}
          </ImageGate>
        </article>
      )}

      <div
        class={`drop-zone${info ? ' is-compact' : ''}${dragging ? ' is-dragging' : ''}`}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          loadFiles(e.dataTransfer?.files ?? null);
        }}
      >
        {info ? (
          <p class="drop-zone-line">
            <strong>Use another pattern</strong> by dropping it here, or
          </p>
        ) : (
          <>
            <p class="drop-zone-title">Drag and drop a diffraction pattern here</p>
            <p class="field-hint">
              PNG, JPEG or TIFF (8 or 16 bit). The image stays on your device. Gatan .dm3 and .dm4
              files must be exported as TIFF first; note the pixel size (1/nm per pixel) shown in
              DigitalMicrograph for step 4. Use an image without contrast stretching if you can.
            </p>
          </>
        )}
        <button
          type="button"
          class={info ? 'btn' : 'btn btn-primary'}
          onClick={() => fileInput.current?.click()}
        >
          Choose an image
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".png,.jpg,.jpeg,.tif,.tiff,image/png,image/jpeg,image/tiff"
          class="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            loadFiles(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />
      </div>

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
