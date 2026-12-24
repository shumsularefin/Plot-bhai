/** The start button of a calculation, or its progress with a stop button while it runs. */
export function JobStatus({
  label,
  busyLabel,
  progress,
  failed,
  disabled = false,
  onStart,
  onStop,
}: {
  label: string;
  busyLabel: string;
  progress: number | null;
  failed: boolean;
  disabled?: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  return (
    <>
      <div class="upload-actions">
        {progress === null ? (
          <button type="button" class="btn btn-primary" disabled={disabled} onClick={onStart}>
            {label}
          </button>
        ) : (
          <>
            <span role="status">
              <progress value={progress} max={1} aria-label={busyLabel} /> {busyLabel}
            </span>
            <button type="button" class="btn" onClick={onStop}>
              Stop
            </button>
          </>
        )}
      </div>
      {failed && (
        <p class="message is-error" role="alert">
          <strong>Problem:</strong> the calculation stopped unexpectedly. Try again.
        </p>
      )}
    </>
  );
}
