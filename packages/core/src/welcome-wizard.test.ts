import { describe, expect, test } from "bun:test";
import {
  INITIAL_WELCOME_WIZARD_STATE,
  nextWelcomeWizardStep,
  previousWelcomeWizardStep,
  reduceWelcomeWizard,
  type WelcomeWizardEvent,
  type WelcomeWizardState,
} from "./welcome-wizard";

const at = (
  step: WelcomeWizardState["step"],
  extra: Partial<WelcomeWizardState> = {},
): WelcomeWizardState => ({ step, installing: false, failedSourceKeys: [], ...extra });

describe("welcome wizard steps", () => {
  test("next and previous clamp at the ends", () => {
    expect(nextWelcomeWizardStep("welcome")).toBe("language");
    expect(nextWelcomeWizardStep("sources")).toBe("done");
    expect(nextWelcomeWizardStep("done")).toBe("done");
    expect(previousWelcomeWizardStep("language")).toBe("welcome");
    expect(previousWelcomeWizardStep("welcome")).toBe("welcome");
  });
});

describe("reduceWelcomeWizard", () => {
  const rows: Array<[string, WelcomeWizardState, WelcomeWizardEvent, WelcomeWizardState]> = [
    ["welcome next → language", at("welcome"), { type: "next" }, at("language")],
    ["language next → sources", at("language"), { type: "next" }, at("sources")],
    ["sources next is not a step (install decides)", at("sources"), { type: "next" }, at("sources")],
    ["done next stays", at("done"), { type: "next" }, at("done")],
    ["language back → welcome", at("language"), { type: "back" }, at("welcome")],
    [
      "sources back → language and forgets failures",
      at("sources", { failedSourceKeys: ["r:a"] }),
      { type: "back" },
      at("language"),
    ],
    ["back while installing is ignored", at("sources", { installing: true }), { type: "back" }, at("sources", { installing: true })],
    ["install-start on sources", at("sources", { failedSourceKeys: ["r:a"] }), { type: "install-start" }, at("sources", { installing: true })],
    ["install-start elsewhere is ignored", at("language"), { type: "install-start" }, at("language")],
    ["second install-start is ignored", at("sources", { installing: true }), { type: "install-start" }, at("sources", { installing: true })],
    [
      "clean install → done",
      at("sources", { installing: true }),
      { type: "install-finished", failedSourceKeys: [] },
      at("done"),
    ],
    [
      "nothing to install → done",
      at("sources"),
      { type: "install-finished", failedSourceKeys: [] },
      at("done"),
    ],
    // B4: the web wizard moved to done whatever happened.
    [
      "failed install stays on sources with the failures",
      at("sources", { installing: true }),
      { type: "install-finished", failedSourceKeys: ["r:a", "r:b"] },
      at("sources", { failedSourceKeys: ["r:a", "r:b"] }),
    ],
    ["install-finished elsewhere is ignored", at("done"), { type: "install-finished", failedSourceKeys: ["r:a"] }, at("done")],
    ["install-cancelled ends the run on sources", at("sources", { installing: true }), { type: "install-cancelled" }, at("sources")],
    ["install-cancelled when idle is ignored", at("sources"), { type: "install-cancelled" }, at("sources")],
    ["skip-install after a failure → done", at("sources", { failedSourceKeys: ["r:a"] }), { type: "skip-install" }, at("done")],
    ["skip-install while installing is ignored", at("sources", { installing: true }), { type: "skip-install" }, at("sources", { installing: true })],
    ["skip-install elsewhere is ignored", at("language"), { type: "skip-install" }, at("language")],
  ];

  test.each(rows)("%s", (_name, state, event, expected) => {
    expect(reduceWelcomeWizard(state, event)).toEqual(expected);
  });

  test("starts on welcome with nothing in flight", () => {
    expect(INITIAL_WELCOME_WIZARD_STATE).toEqual(at("welcome"));
  });
});
