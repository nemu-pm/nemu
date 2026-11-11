import BackgroundTasks
import ExpoModulesCore
import OSLog
import UIKit

/// `log stream --level debug --predicate 'subsystem == "pm.nemu.background-downloads"'`.
private let sessionLog = Logger(subsystem: "pm.nemu.background-downloads", category: "session")

/// How long an expired session keeps the app awake for JS to stop the queue and save it.
private let saveGraceSeconds: TimeInterval = 2

struct NemuBackgroundDownloadProgress: Record {
  @Field var title: String = ""
  @Field var subtitle: String = ""
  @Field var completed: Int = 0
  @Field var total: Int = 0
}

/**
 * Keeps the JS download queue running after the app leaves the foreground.
 * A download someone starts runs as a continued processing task on iOS 26+:
 * the system shows its progress and lets them stop it. Otherwise (older iOS,
 * a queue that resumed by itself, or a request still waiting to start) a
 * background task assertion gives the running chapters time to finish.
 *
 * JS drives it: `begin` when the queue starts, `update` with its progress,
 * `end` when it stops. `onExpire` says which of the two ran out.
 */
public final class NemuBackgroundDownloadsModule: Module {
  /// The running `BGContinuedProcessingTask` (iOS 26+).
  private var continued: AnyObject?
  /// A submitted request whose task has not started yet.
  private var pendingIdentifier: String?
  private var assertion: UIBackgroundTaskIdentifier = .invalid
  private var saveHold: UIBackgroundTaskIdentifier = .invalid
  private var progress = NemuBackgroundDownloadProgress()

  public func definition() -> ModuleDefinition {
    Name("NemuBackgroundDownloads")
    Events("onExpire")

    AsyncFunction("begin") { (progress: NemuBackgroundDownloadProgress, userInitiated: Bool) in
      self.progress = progress
      if self.continued != nil {
        self.apply()
        return
      }
      if self.assertion == .invalid { self.beginAssertion() }
      if userInitiated, self.pendingIdentifier == nil {
        if #available(iOS 26.0, *) { self.submit() }
      }
    }.runOnQueue(.main)

    AsyncFunction("update") { (progress: NemuBackgroundDownloadProgress) in
      self.progress = progress
      self.apply()
    }.runOnQueue(.main)

    AsyncFunction("end") { (success: Bool) in
      self.finish(success: success)
    }.runOnQueue(.main)

    OnDestroy {
      DispatchQueue.main.async { self.finish(success: false) }
    }
  }

  @available(iOS 26.0, *)
  private func submit() {
    guard let bundleIdentifier = Bundle.main.bundleIdentifier else { return }
    // Info.plist permits `<bundle id>.downloads.*`. A new suffix each time:
    // registering an identifier twice terminates the app.
    let identifier = "\(bundleIdentifier).downloads.\(UUID().uuidString)"
    let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) {
      [weak self] task in
      guard let task = task as? BGContinuedProcessingTask, let self else {
        task.setTaskCompleted(success: false)
        return
      }
      self.started(task, identifier: identifier)
    }
    guard registered else {
      sessionLog.error("register refused \(identifier, privacy: .public)")
      return
    }
    let request = BGContinuedProcessingTaskRequest(
      identifier: identifier, title: progress.title, subtitle: progress.subtitle)
    do {
      try BGTaskScheduler.shared.submit(request)
      pendingIdentifier = identifier
      sessionLog.debug("submitted \(identifier, privacy: .public)")
    } catch {
      sessionLog.error("submit failed: \(error.localizedDescription, privacy: .public)")
    }
  }

  @available(iOS 26.0, *)
  private func started(_ task: BGContinuedProcessingTask, identifier: String) {
    guard identifier == pendingIdentifier else {
      // The queue stopped before the task could start.
      task.setTaskCompleted(success: true)
      return
    }
    pendingIdentifier = nil
    continued = task
    sessionLog.debug("started \(identifier, privacy: .public)")
    // Called when the person stops it from the system UI, or the system does.
    task.expirationHandler = { [weak self, weak task] in
      DispatchQueue.main.async {
        guard let self, let task, self.continued === task else { return }
        sessionLog.debug("continued task expired")
        self.continued = nil
        self.holdForSave()
        self.sendEvent("onExpire", ["kind": "continued", "at": Date().timeIntervalSince1970 * 1000])
        task.setTaskCompleted(success: false)
      }
    }
    apply()
    endAssertion()
  }

  private func apply() {
    guard #available(iOS 26.0, *), let task = continued as? BGContinuedProcessingTask else { return }
    let total = max(progress.total, 1)
    task.progress.totalUnitCount = Int64(total)
    task.progress.completedUnitCount = Int64(min(max(progress.completed, 0), total))
    if task.title != progress.title || task.subtitle != progress.subtitle {
      task.updateTitle(progress.title, subtitle: progress.subtitle)
    }
  }

  private func finish(success: Bool) {
    if #available(iOS 26.0, *) {
      if let identifier = pendingIdentifier {
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier)
      }
      if let task = continued as? BGContinuedProcessingTask {
        if success { task.progress.completedUnitCount = task.progress.totalUnitCount }
        task.setTaskCompleted(success: success)
        sessionLog.debug("completed success=\(success)")
      }
    }
    pendingIdentifier = nil
    continued = nil
    endAssertion()
  }

  private func beginAssertion() {
    assertion = UIApplication.shared.beginBackgroundTask(withName: "Chapter downloads") { [weak self] in
      guard let self else { return }
      sessionLog.debug("background time expired")
      self.sendEvent("onExpire", ["kind": "assertion", "at": Date().timeIntervalSince1970 * 1000])
      self.endAssertion()
    }
    sessionLog.debug("assertion began")
  }

  private func endAssertion() {
    guard assertion != .invalid else { return }
    UIApplication.shared.endBackgroundTask(assertion)
    assertion = .invalid
  }

  /// A short assertion of its own, so JS can pause the queue and write it before the app suspends.
  private func holdForSave() {
    guard saveHold == .invalid else { return }
    saveHold = UIApplication.shared.beginBackgroundTask(withName: "Save downloads") { [weak self] in
      self?.releaseSaveHold()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + saveGraceSeconds) { [weak self] in
      self?.releaseSaveHold()
    }
  }

  private func releaseSaveHold() {
    guard saveHold != .invalid else { return }
    UIApplication.shared.endBackgroundTask(saveHold)
    saveHold = .invalid
  }
}
