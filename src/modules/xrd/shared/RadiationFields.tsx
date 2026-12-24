import {
  ANODES,
  effectiveWavelengthA,
  type Anode,
  type RadiationSettings,
} from '../../../core/xrd/radiation';
import { NumberInput } from '../NumberInput';

interface RadiationFieldsProps {
  value: RadiationSettings;
  onChange: (value: RadiationSettings) => void;
  /** Ask whether the data hold Kα1 only (needed when peaks are fitted). */
  askKAlpha2?: boolean;
}

/** The tube anode, or a typed wavelength for a synchrotron. */
export function RadiationFields({ value, onChange, askKAlpha2 }: RadiationFieldsProps) {
  const custom = value.customWavelengthA !== undefined;
  const tube: RadiationSettings = {
    anode: value.anode,
    kAlpha1Only: value.kAlpha1Only,
    kAlpha2Ratio: value.kAlpha2Ratio,
  };
  return (
    <div class="radiation-fields narrow-fields">
      <label class="inline-field">
        Radiation
        <select
          value={custom ? 'custom' : value.anode}
          onChange={(e) => {
            const chosen = e.currentTarget.value;
            onChange(
              chosen === 'custom'
                ? { ...tube, customWavelengthA: effectiveWavelengthA(value) }
                : { ...tube, anode: chosen as Anode },
            );
          }}
        >
          {(Object.keys(ANODES) as Anode[]).map((a) => (
            <option key={a} value={a}>
              {a} Kα ({ANODES[a].kAlpha1.toFixed(4)} Å)
            </option>
          ))}
          <option value="custom">Other wavelength (synchrotron)</option>
        </select>
      </label>
      {custom && (
        <NumberInput
          label="Wavelength (Å)"
          value={value.customWavelengthA ?? null}
          min={0}
          max={10}
          onChange={(v) => v !== null && onChange({ ...value, customWavelengthA: v })}
        />
      )}
      {askKAlpha2 && !custom && (
        <label class="check">
          <input
            type="checkbox"
            checked={value.kAlpha1Only}
            onChange={(e) => onChange({ ...value, kAlpha1Only: e.currentTarget.checked })}
          />
          Data contain Kα1 only (monochromator)
        </label>
      )}
    </div>
  );
}

/** The radiation in words, for a methods text. */
export function radiationText(r: RadiationSettings): string {
  return r.customWavelengthA !== undefined
    ? `a wavelength of ${r.customWavelengthA} Å`
    : `${r.anode} Kα radiation (Kα1 ${ANODES[r.anode].kAlpha1} Å)`;
}
