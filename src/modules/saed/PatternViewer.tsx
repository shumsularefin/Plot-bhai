import type { ComponentProps } from 'preact';
import { HelpTip } from '../../ui/HelpTip';
import type { ImageDisplay } from '../particles/display';
import { ImageViewer } from '../particles/ImageViewer';
import type { SaedData } from './data';

const DISPLAYS: { mode: ImageDisplay; label: string }[] = [
  { mode: 'normal', label: 'Normal' },
  { mode: 'brighter', label: 'Brighter' },
  { mode: 'logarithmic', label: 'Logarithmic' },
];

interface PatternViewerProps extends ComponentProps<typeof ImageViewer> {
  data: SaedData;
  update: (patch: Partial<SaedData>) => void;
}

/** The image viewer with a choice of how bright the pattern is drawn, kept from step to step. */
export function PatternViewer({ data, update, ...viewer }: PatternViewerProps) {
  const display = data.display ?? 'normal';
  return (
    <div class="saed-viewer">
      <fieldset class="segmented saed-display">
        <legend>
          Brightness on screen{' '}
          <HelpTip term="brightness on screen">
            <p>
              The direct beam is far brighter than the rings, so a pattern often looks almost black.
              "Brighter" lifts the dark parts (square root of the grey level); "Logarithmic" lifts
              them more and shows the full depth of a camera file. This changes only what you see:
              the rings, the profile and every number come from the recorded grey levels and stay
              the same.
            </p>
          </HelpTip>
        </legend>
        {DISPLAYS.map(({ mode, label }) => (
          <label key={mode} class={display === mode ? 'is-selected' : undefined}>
            <input
              type="radio"
              name="saed-display"
              checked={display === mode}
              onChange={() => update({ display: mode })}
            />
            {label}
          </label>
        ))}
        <span class="field-hint">For viewing only. It does not change the analysis.</span>
      </fieldset>
      <ImageViewer {...viewer} display={display} />
    </div>
  );
}
