# Mobile source runtime: the layers in call order

A source operation on iOS or Android (a chapter list, a search, a page list, a cover) passes through the layers below, top to bottom. Each layer guarantees one thing; the layers under it rely on that and nothing else. File paths are under `apps/mobile/src/` unless noted.

| # | Layer | File | What it guarantees |
|---|---|---|---|
| 1 | Call site | `sources/mobileSourceDetails.ts`, `mobileSourceBrowseMetadata.ts`, `mobileSourceHome.ts`, `mobileSourceImages.ts`, `mobileSourceFilters.ts` | Names the source, the operation and a priority (`user`, `normal`, `background`), and passes the caller's abort signal. |
| 2 | In-flight requests | `lib/mobileSourceDetailRevalidation.ts` (`createMobileInflightRequests`) | One request per key at a time. A second caller joins the running one; the request runs at the best priority among its callers and drops to `background` when the last one leaves, so a re-subscribe can still join it. |
| 3 | Profile scope | `sources/mobileSourceProfileScope.ts` | Every execution key is `<scope>::<sourceKey>`. `assertActiveMobileSourceProfileScope` throws while a scope change is queued or running, or when the scope differs; a same-scope request (a boundary remount) does not fence. Transition handlers finish before the new scope is published. |
| 4 | Session cache | `sources/mobileSourceExecutorCache.ts` (`withSession`) | At most one live session per execution key, built single-flight. Calls for one key run one at a time through a per-key scheduler; the generation and the abort signal are checked when a call's turn starts. Pool of 3, idle sessions dropped after 5 minutes, a timed-out call removes its entry so the next call rebuilds. |
| 5 | Executor | `sources/mobileSourceExecutor.ts`, `mobileSourcePackageLoader.ts` | The package is `ready` or `blocked(reason)` before any sandbox work (`source-blocked`, `package-cache-failed`, `bytes-missing`, `invalid-package`, `metadata-mismatch`, `wasm-missing`); a repaired package record is handed back for persisting. |
| 6 | Sandbox bridge | `sources/mobileAidokuSandboxExecutorBridge.native.ts` | A session is created under a 40 s timeout and validated before use. Only `search`, `details`, `chapters`, `pages`, `filters`, `listings`, `listing-page` and `home` carry a native cancel; logins, notifications, settings writes and image processing are never preempted. |
| 7 | Runtime scheduler | `sources/mobileSourceRuntimeScheduler.ts` | One operation at a time on the native queue, highest priority first, FIFO within a priority. A waiting `user` task preempts a running `background` task at once and a `normal` one after 1.5 s; the preempted task re-queues with the same ticket, up to 8 times. Priority tickets only go up. A slot held for 45 s is released. |
| 8 | Native HTTP | `sources/mobileNativeHttpRetry.ts`, `mobileHttpForegroundGate.ts` | Idempotent requests retry up to 3 times with 250 ms to 2 s backoff. A request cut off by backgrounding waits for `active`, at most 10 minutes. `inactive` is not a background: only `background` starts a new epoch and only `active` releases waiting requests. |
| 9 | Native sandbox | `apps/mobile/modules/nemu-aidoku/runtime/kotlin/AidokuSandboxManager.kt`, `apps/mobile/modules/nemu-aidoku/ios/NemuAidokuIOSandboxManager.swift` | A serial executor per platform (a single-thread executor on Android, the `pm.nemu.aidoku.ios-sandbox` queue on iOS). A boot or reset bumps a generation; an operation bound to an older generation fails with a session error and layer 4 rebuilds on the next call. |

## Rules that follow from the order

- **Priority is decided at the top and only raised below.** Layer 1 names it, layer 2 may raise it when a more urgent caller joins, layer 7 enforces it. No layer lowers a running task's priority.
- **Cancellation flows down, results flow up through the same checks.** An abort at layer 1 removes an interest at layer 2; the request itself keeps running unless layer 7 preempts it. A result that arrives after the generation moved (layer 3 or 4) is dropped, not applied.
- **Settings and logins are not preemptible.** They enter the native queue at the caller's priority and finish; a login commit that straddles a profile change is rolled back by layer 3, not cancelled by layer 7.
- **The foreground gate is below the scheduler.** A task that waits for the foreground still holds its scheduler slot until the 45 s release, so background sweeps should carry the `background` priority and expect preemption.
- **Nothing here is shared with the web app.** The web runtime (`src/lib/sources/registry.ts`, `src/stores/source-install.ts`) runs sources in the page without a scheduler, a session cache or a foreground gate.

## Tests that pin each layer

`mobileSourceDetailRevalidation.test.ts` (2), `mobileSourceProfileScope.test.ts` (3), `mobileSourceExecutorCache.test.ts` (4), `mobileSourcePackageLoader.test.ts` and `mobileSourceRuntime.test.ts` (5), `mobileSourceRuntimeScheduler.test.ts` (7), `mobileHttpForegroundGate.test.ts` (8), `kotlinTest/AidokuSandboxLifecycleTest.kt` (9, Android). The bridge (6) and the iOS boot (9) are covered by the simulator pass, not by the Bun suite.
