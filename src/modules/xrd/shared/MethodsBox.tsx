import { useId, useState } from 'preact/hooks';

/** The methods paragraph with a copy button, for the stress, thin film and pair distribution wizards. */
export function MethodsBox({ text }: { text: string }) {
  const id = useId();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied.');
    } catch {
      setCopied('Copying is blocked in this browser. Select the text and copy it by hand.');
    }
  };
  return (
    <section aria-labelledby={id}>
      <h3 id={id} class="export-title">
        Methods text
      </h3>
      <p class="field-hint">Written only from the settings you used and the numbers above.</p>
      <textarea
        class="methods-text"
        readOnly
        rows={9}
        value={text}
        aria-label="Methods paragraph"
      />
      <div class="export-actions">
        <button type="button" class="btn" onClick={() => void copy()}>
          Copy text
        </button>
      </div>
      <p class="export-status" role="status">
        {copied}
      </p>
    </section>
  );
}
