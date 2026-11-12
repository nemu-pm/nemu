import { describe, expect, test } from "bun:test";
import {
  INITIAL_SOURCE_INSTALL_STATE,
  reduceSourceInstall,
  selectInstallingSource,
  type SourceInstallEvent,
  type SourceInstallState,
} from "./source-install";

const run = (events: SourceInstallEvent[]): SourceInstallState =>
  events.reduce(reduceSourceInstall, INITIAL_SOURCE_INSTALL_STATE);

const begin = (key: string): SourceInstallEvent => ({ type: "begin", key, name: key });
const end = (key: string): SourceInstallEvent => ({ type: "end", key });

describe("reduceSourceInstall", () => {
  test("one install shows and clears", () => {
    expect(selectInstallingSource(run([begin("r:a")]))).toMatchObject({ key: "r:a", count: 1 });
    expect(run([begin("r:a"), end("r:a")])).toEqual(INITIAL_SOURCE_INSTALL_STATE);
  });

  // U6: two installs overlapped; the second overwrote the indicator and the
  // first to finish closed the dialog while the other still ran.
  test("a second source keeps the dialog on the first until both end", () => {
    const both = run([begin("r:a"), begin("r:b")]);
    expect(selectInstallingSource(both)?.key).toBe("r:a");
    const aDone = reduceSourceInstall(both, end("r:a"));
    expect(selectInstallingSource(aDone)?.key).toBe("r:b");
    expect(selectInstallingSource(reduceSourceInstall(aDone, end("r:b")))).toBeNull();
  });

  test("the same key begun twice ends when both runs end", () => {
    const twice = run([begin("r:a"), begin("r:a")]);
    expect(twice.installs).toHaveLength(1);
    expect(selectInstallingSource(reduceSourceInstall(twice, end("r:a")))?.key).toBe("r:a");
    expect(run([begin("r:a"), begin("r:a"), end("r:a"), end("r:a")])).toEqual(
      INITIAL_SOURCE_INSTALL_STATE,
    );
  });

  test("ending an unknown key changes nothing", () => {
    const one = run([begin("r:a")]);
    expect(reduceSourceInstall(one, end("r:zzz"))).toBe(one);
  });
});
