/**
 * Welcome wizard steps, shared by the web and mobile wizards.
 *
 * The step order and the install outcome are the pure part; each app keeps
 * its own install side effect, completion write and sheet handling.
 */

export const WELCOME_WIZARD_STEPS = ["welcome", "language", "sources", "done"] as const;

export type WelcomeWizardStep = (typeof WELCOME_WIZARD_STEPS)[number];

export interface WelcomeWizardState {
  step: WelcomeWizardStep;
  /** An install run is in flight (only ever true on `sources`). */
  installing: boolean;
  /** Sources the last install run could not install; empty after a clean run. */
  failedSourceKeys: readonly string[];
}

export type WelcomeWizardEvent =
  | { type: "next" }
  | { type: "back" }
  | { type: "install-start" }
  | { type: "install-finished"; failedSourceKeys: readonly string[] }
  | { type: "install-cancelled" }
  /** Leave `sources` without installing what is left (after a failure). */
  | { type: "skip-install" };

export const INITIAL_WELCOME_WIZARD_STATE: WelcomeWizardState = {
  step: "welcome",
  installing: false,
  failedSourceKeys: [],
};

export function nextWelcomeWizardStep(step: WelcomeWizardStep): WelcomeWizardStep {
  const index = WELCOME_WIZARD_STEPS.indexOf(step);
  return WELCOME_WIZARD_STEPS[Math.min(index + 1, WELCOME_WIZARD_STEPS.length - 1)];
}

export function previousWelcomeWizardStep(step: WelcomeWizardStep): WelcomeWizardStep {
  const index = WELCOME_WIZARD_STEPS.indexOf(step);
  return WELCOME_WIZARD_STEPS[Math.max(index - 1, 0)];
}

/**
 * `next` walks welcome → language → sources. Leaving `sources` is only ever
 * the outcome of an install run: `install-finished` with nothing failed
 * reaches `done`; with failures the wizard stays on `sources` and shows them,
 * so the user can retry the rest or skip. `done` is left by completing, which
 * is the app's own write, not a step.
 */
export function reduceWelcomeWizard(
  state: WelcomeWizardState,
  event: WelcomeWizardEvent,
): WelcomeWizardState {
  switch (event.type) {
    case "next":
      if (state.installing || state.step === "sources" || state.step === "done") return state;
      return { ...state, step: nextWelcomeWizardStep(state.step) };
    case "back":
      if (state.installing || state.step === "welcome" || state.step === "done") return state;
      return { ...state, step: previousWelcomeWizardStep(state.step), failedSourceKeys: [] };
    case "install-start":
      if (state.step !== "sources" || state.installing) return state;
      return { ...state, installing: true, failedSourceKeys: [] };
    case "install-finished":
      if (state.step !== "sources") return state;
      return event.failedSourceKeys.length === 0
        ? { step: "done", installing: false, failedSourceKeys: [] }
        : { step: "sources", installing: false, failedSourceKeys: [...event.failedSourceKeys] };
    case "install-cancelled":
      if (state.step !== "sources" || !state.installing) return state;
      return { ...state, installing: false };
    case "skip-install":
      if (state.step !== "sources" || state.installing) return state;
      return { step: "done", installing: false, failedSourceKeys: [] };
  }
}
