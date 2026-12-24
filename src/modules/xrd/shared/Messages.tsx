import type { DataMessage } from '../../../core/xrd/types';

const LABELS = { error: 'Problem', warning: 'Check', info: 'Note' } as const;
const CLASSES = { error: 'is-error', warning: 'is-warning', info: 'is-info' } as const;

/** Plain messages about a result, each with its level in words. */
export function Messages({ messages }: { messages: readonly DataMessage[] }) {
  return (
    <>
      {messages.map((m) => (
        <p key={m.text} class={`message ${CLASSES[m.level]}`}>
          <strong>{LABELS[m.level]}:</strong> {m.text}
        </p>
      ))}
    </>
  );
}
