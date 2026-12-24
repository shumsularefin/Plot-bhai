import type { PersistedStore } from '../persist/persistedStore';
import type { WizardState, WizardStep } from './types';

/** Index of the step with this id; saved in a session file as the step on screen. */
export const stepIndex = (steps: readonly { id: string }[], id: string): number =>
  steps.findIndex((s) => s.id === id);

/** Opens the step with this id and moves the focus to its heading, as the step list does. */
export function goToStep<D>(
  store: PersistedStore<WizardState<D>>,
  steps: readonly WizardStep<D>[],
  id: string,
): void {
  const target = stepIndex(steps, id);
  if (target < 0) return;
  store.set((previous) => ({
    ...previous,
    step: target,
    furthest: Math.max(previous.furthest, target),
  }));
  requestAnimationFrame(() => document.getElementById('wizard-step-heading')?.focus());
}

interface StepButtonProps<D> {
  store: PersistedStore<WizardState<D>>;
  steps: readonly WizardStep<D>[];
  /** Id of the step to open. */
  to: string;
}

/**
 * A button that opens another step of the same tool. Put it wherever a step has nothing to show
 * because an earlier one is not done, so that the way out is one press.
 */
export function StepButton<D>({ store, steps, to }: StepButtonProps<D>) {
  const step = steps.find((s) => s.id === to);
  if (!step) return null;
  return (
    <button type="button" class="btn" onClick={() => goToStep(store, steps, to)}>
      Go to {step.tab ?? step.title}
    </button>
  );
}
