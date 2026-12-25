import { describe, expect, test } from "bun:test";
import {
  mobileDownloadBackgroundHost,
  MobileDownloadBackgroundSession,
  MobileDownloadKeepAlive,
  mobileDownloadSessionRunning,
  type MobileDownloadBackgroundProgress,
} from "./mobileDownloadBackground";
import { mobileDownloadChapterKey } from "./mobileDownloadPaths";
import { createMobileDownloadState } from "./mobileDownloadQueue";
import type { MobileDownloadJob, MobileDownloadJobStatus, MobileDownloadState } from "./mobileDownloadTypes";

const manga = { registryId: "aidoku", sourceId: "en.demo", mangaId: "m1" };
const key = (id: string) => mobileDownloadChapterKey({ ...manga, chapterId: id });

const job = (id: string, status: MobileDownloadJobStatus, pagesDone = 0, pageCount = 0): MobileDownloadJob => ({
  key: key(id),
  ...manga,
  chapter: { id, title: id },
  mangaTitle: "Demo",
  status,
  pagesDone,
  pageCount,
  bytes: 0,
  createdAt: 0,
  updatedAt: 0,
});

function state(jobs: MobileDownloadJob[], done: string[] = []): MobileDownloadState {
  const chapters: MobileDownloadState["chapters"] = {};
  for (const id of done) {
    chapters[key(id)] = { key: key(id), ...manga, chapter: { id }, mangaTitle: "Demo", pageCount: 4, bytes: 1, completedAt: 1 };
  }
  return { ...createMobileDownloadState(), jobs, chapters };
}

function setup() {
  const calls: Array<
    | { kind: "begin"; progress: MobileDownloadBackgroundProgress; userInitiated: boolean }
    | { kind: "update"; progress: MobileDownloadBackgroundProgress }
    | { kind: "end"; success: boolean }
  > = [];
  const session = new MobileDownloadBackgroundSession(
    {
      begin: (progress, userInitiated) => calls.push({ kind: "begin", progress, userInitiated }),
      update: (progress) => calls.push({ kind: "update", progress }),
      end: (success) => calls.push({ kind: "end", success }),
    },
    (done, total) => ({ title: "Downloading chapters", subtitle: `${done} of ${total}` }),
  );
  return { session, calls };
}

describe("background download session", () => {
  test("a download someone starts begins a session the system shows", () => {
    const { session, calls } = setup();
    session.sync(state([]), false, 0);
    expect(calls).toEqual([]);
    session.sync(state([job("c1", "queued"), job("c2", "queued")]), true, 1);
    expect(calls).toEqual([
      {
        kind: "begin",
        userInitiated: true,
        progress: { title: "Downloading chapters", subtitle: "0 of 2", completed: 0, total: 200 },
      },
    ]);
  });

  test("a queue that resumes on its own (relaunch, network back) only asks for background time", () => {
    const { session, calls } = setup();
    session.sync(state([job("c1", "queued")]), false, 0);
    session.sync(state([job("c1", "downloading")]), true, 0);
    expect(calls).toEqual([
      expect.objectContaining({ kind: "begin", userInitiated: false }),
    ]);
  });

  test("reports pages and finished chapters, and only when the shown progress changes", () => {
    const { session, calls } = setup();
    session.sync(state([]), false, 0);
    session.sync(state([job("c1", "downloading"), job("c2", "queued")]), true, 1);
    session.sync(state([job("c1", "downloading", 1, 4), job("c2", "queued")]), true, 1);
    session.sync(state([job("c1", "downloading", 1, 4), job("c2", "queued")]), true, 1);
    session.sync(state([job("c2", "downloading")], ["c1"]), true, 1);
    expect(calls.slice(1)).toEqual([
      { kind: "update", progress: { title: "Downloading chapters", subtitle: "0 of 2", completed: 25, total: 200 } },
      { kind: "update", progress: { title: "Downloading chapters", subtitle: "1 of 2", completed: 100, total: 200 } },
    ]);
  });

  test("chapters added mid-session join it, and may start the system's session then", () => {
    const { session, calls } = setup();
    session.sync(state([job("c1", "downloading")]), true, 0);
    session.sync(state([job("c1", "downloading"), job("c2", "queued")]), true, 1);
    expect(calls.map((call) => [call.kind, "userInitiated" in call ? call.userInitiated : null])).toEqual([
      ["begin", false],
      ["begin", true],
    ]);
    expect(calls[1]).toMatchObject({ progress: { subtitle: "0 of 2", total: 200 } });
  });

  test("ends when the queue drains, pauses, waits for the network or fails", () => {
    const drained = setup();
    drained.session.sync(state([job("c1", "downloading")]), true, 1);
    drained.session.sync(state([], ["c1"]), false, 1);
    // Nothing runs: nothing more to end.
    drained.session.sync(state([], ["c1"]), false, 1);
    expect(drained.calls.at(-1)).toEqual({ kind: "end", success: true });
    expect(drained.calls.filter((call) => call.kind === "end")).toHaveLength(1);

    const paused = setup();
    paused.session.sync(state([job("c1", "downloading")]), true, 1);
    paused.session.sync(state([job("c1", "paused")]), false, 1);
    expect(paused.calls.at(-1)).toEqual({ kind: "end", success: true });

    const waiting = setup();
    waiting.session.sync(state([job("c1", "downloading")]), true, 1);
    waiting.session.sync(state([job("c1", "queued")]), false, 1);
    expect(waiting.calls.at(-1)).toEqual({ kind: "end", success: false });

    const failed = setup();
    failed.session.sync(state([job("c1", "downloading")]), true, 1);
    failed.session.sync(state([job("c1", "failed")]), false, 1);
    expect(failed.calls.at(-1)).toEqual({ kind: "end", success: false });
  });

  test("a new session counts only its own chapters", () => {
    const { session, calls } = setup();
    session.sync(state([job("c1", "downloading")]), true, 1);
    session.sync(state([], ["c1"]), false, 1);
    session.sync(state([job("c2", "queued")], ["c1"]), true, 2);
    expect(calls.at(-1)).toMatchObject({ kind: "begin", userInitiated: true, progress: { subtitle: "0 of 1", total: 100 } });
  });

  test("close ends a running session once", () => {
    const { session, calls } = setup();
    session.close();
    session.sync(state([job("c1", "downloading")]), true, 1);
    session.close();
    session.close();
    expect(calls.map((call) => call.kind)).toEqual(["begin", "end"]);
  });
});

describe("native background host", () => {
  const progress = { title: "Downloading chapters", subtitle: "0 of 1 chapter", completed: 0, total: 100 };

  function native(options: { permission?: boolean; fail?: boolean } = {}) {
    const calls: string[] = [];
    const settle = (name: string) => {
      calls.push(name);
      return options.fail ? Promise.reject(new Error(name)) : Promise.resolve();
    };
    return {
      calls,
      module: {
        begin: (_progress: MobileDownloadBackgroundProgress, userInitiated: boolean) =>
          settle(`begin:${userInitiated}`),
        update: () => settle("update"),
        end: (success: boolean) => settle(`end:${success}`),
        ...(options.permission
          ? {
              requestNotificationPermission: () => {
                calls.push("permission");
                return options.fail ? Promise.reject(new Error("permission")) : Promise.resolve(false);
              },
            }
          : {}),
      },
    };
  }

  test("a download someone starts asks for the notification permission after the session begins", () => {
    const android = native({ permission: true });
    const host = mobileDownloadBackgroundHost(android.module);
    host.begin(progress, false);
    host.begin(progress, true);
    host.update(progress);
    host.end(true);
    expect(android.calls).toEqual(["begin:false", "begin:true", "permission", "update", "end:true"]);
  });

  test("iOS has no permission step", () => {
    const ios = native();
    mobileDownloadBackgroundHost(ios.module).begin(progress, true);
    expect(ios.calls).toEqual(["begin:true"]);
  });

  test("native failures never reach the queue", async () => {
    const failing = native({ permission: true, fail: true });
    const host = mobileDownloadBackgroundHost(failing.module);
    expect(() => {
      host.begin(progress, true);
      host.update(progress);
      host.end(false);
    }).not.toThrow();
    await Promise.resolve();
    expect(failing.calls).toEqual(["begin:true", "permission", "update", "end:false"]);
  });
});

describe("Android keep-alive (headless task while a session runs)", () => {
  const progress = { title: "Downloading chapters", subtitle: "0 of 1 chapter", completed: 0, total: 100 };
  const settled = async (promise: Promise<void>) => {
    let done = false;
    void promise.then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return done;
  };
  const flushes: string[] = [];
  const hold = (keepAlive: MobileDownloadKeepAlive) => ({
    keepAlive,
    flush: () => {
      flushes.push("flush");
      return Promise.resolve();
    },
  });
  const native = {
    begin: () => Promise.resolve(),
    update: () => Promise.resolve(),
    end: () => Promise.resolve(),
  };

  test("the task lasts until the session ends", async () => {
    const keepAlive = new MobileDownloadKeepAlive();
    const host = mobileDownloadBackgroundHost(native, hold(keepAlive));
    host.begin(progress, true);
    const first = keepAlive.task();
    const second = keepAlive.task();
    expect(await settled(first)).toBe(false);
    flushes.length = 0;
    host.end(true);
    expect(await settled(first)).toBe(true);
    expect(await settled(second)).toBe(true);
    // The queue's state is written before JS timers may stop.
    expect(flushes).toEqual(["flush"]);
  });

  test("a failed write still releases the task", async () => {
    const keepAlive = new MobileDownloadKeepAlive();
    const host = mobileDownloadBackgroundHost(native, { keepAlive, flush: () => Promise.reject(new Error("disk")) });
    host.begin(progress, false);
    const task = keepAlive.task();
    host.end(false);
    expect(await settled(task)).toBe(true);
  });

  test("a task that starts after the session ended finishes at once", async () => {
    const keepAlive = new MobileDownloadKeepAlive();
    const host = mobileDownloadBackgroundHost(native, hold(keepAlive));
    host.begin(progress, false);
    host.end(false);
    expect(await settled(keepAlive.task())).toBe(true);
  });

  test("a new session holds again", async () => {
    const keepAlive = new MobileDownloadKeepAlive();
    const session = new MobileDownloadBackgroundSession(
      mobileDownloadBackgroundHost(native, hold(keepAlive)),
      (done, total) => ({ title: "Downloading chapters", subtitle: `${done} of ${total}` }),
    );
    session.sync(state([job("c1", "downloading")]), true, 1);
    session.sync(state([], ["c1"]), false, 1);
    session.sync(state([job("c2", "queued")], ["c1"]), true, 2);
    const task = keepAlive.task();
    expect(await settled(task)).toBe(false);
    session.close();
    expect(await settled(task)).toBe(true);
  });
});

describe("session through network retries", () => {
  test("Android keeps the session through three failures in a row; iOS ends it", () => {
    expect(mobileDownloadSessionRunning(true, 0, false)).toBe(true);
    expect(mobileDownloadSessionRunning(false, 0, true)).toBe(false);
    expect([1, 2, 3, 4].map((failures) => mobileDownloadSessionRunning(false, failures, true))).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(mobileDownloadSessionRunning(false, 1, false)).toBe(false);
  });
});
