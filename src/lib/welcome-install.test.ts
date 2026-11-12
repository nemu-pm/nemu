import { describe, expect, it } from "bun:test";
import { reduceWelcomeWizard } from "@nemu/core/welcome-wizard";
import { runWelcomeInstalls } from "./welcome-install";

describe("runWelcomeInstalls", () => {
  it("skips installed sources, keeps going past a failure, and reports the failed keys", async () => {
    const installed: string[] = [];
    const failed = await runWelcomeInstalls({
      selectedSourceKeys: ["reg:a", "reg:b", "reg:c"],
      isInstalled: (_registryId, sourceId) => sourceId === "a",
      installSource: async (_registryId, sourceId) => {
        if (sourceId === "b") throw new Error("offline");
        installed.push(sourceId);
      },
    });
    expect(installed).toEqual(["c"]);
    expect(failed).toEqual(["reg:b"]);
  });

  // B4: the wizard used to move to "done" whatever the run returned.
  it("a run where everything failed keeps the wizard on sources", async () => {
    const failed = await runWelcomeInstalls({
      selectedSourceKeys: ["reg:a", "reg:b"],
      isInstalled: () => false,
      installSource: async () => {
        throw new Error("offline");
      },
    });
    const next = reduceWelcomeWizard(
      { step: "sources", installing: true, failedSourceKeys: [] },
      { type: "install-finished", failedSourceKeys: failed },
    );
    expect(next).toEqual({ step: "sources", installing: false, failedSourceKeys: ["reg:a", "reg:b"] });
  });
});
