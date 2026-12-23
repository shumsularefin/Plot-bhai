import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

/** The methods text with a button to copy it, or what is missing for one. */
export function MethodsSection({
  text,
  missing,
}: {
  text: string | null;
  missing: ComponentChildren;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied.');
    } catch {
      setCopied('Copying was blocked; select the text and copy it instead.');
    }
  };
  return (
    <section class="material-section" aria-labelledby="saed-methods">
      <h3 id="saed-methods" class="export-title">
        Methods text
      </h3>
      {text ? (
        <>
          <textarea
            class="methods-text"
            aria-labelledby="saed-methods"
            readOnly
            rows={8}
            value={text}
          />
          <div class="radiation-fields">
            <button type="button" class="btn" onClick={() => void copy()}>
              Copy the methods text
            </button>
            <span role="status" class="field-hint">
              {copied}
            </span>
          </div>
        </>
      ) : (
        missing
      )}
    </section>
  );
}
