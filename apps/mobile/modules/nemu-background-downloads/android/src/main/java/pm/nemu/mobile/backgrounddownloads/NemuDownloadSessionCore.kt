package pm.nemu.mobile.backgrounddownloads

/** What the notification shows; JS writes the copy (`downloads.backgroundTitle`…). */
data class NemuDownloadProgress(
  val title: String = "",
  val subtitle: String = "",
  /** Hundredths of a chapter: pages move the bar between chapters. */
  val completed: Int = 0,
  val total: Int = 0,
) {
  /** The bar's maximum and position, clamped like the iOS `Progress`. */
  val bar: Pair<Int, Int>
    get() {
      val max = total.coerceAtLeast(1)
      return max to completed.coerceIn(0, max)
    }
}

/** The channel name and the notification's one action, in the app's language. */
data class NemuDownloadLabels(val channel: String = "Downloads", val stop: String = "Pause All")

data class NemuDownloadSessionState(
  val active: Boolean = false,
  /** One per session: a worker serves only the session it was started for. */
  val generation: Long = 0,
  val progress: NemuDownloadProgress = NemuDownloadProgress(),
  val labels: NemuDownloadLabels = NemuDownloadLabels(),
)

/** Matches iOS: `continued` (the person stopped it), `assertion` (the system's time ran out). */
enum class NemuDownloadExpiry(val kind: String) {
  CONTINUED("continued"),
  ASSERTION("assertion"),
}

/**
 * The session's rules, free of Android so they run as plain JVM tests. JS
 * drives it (`begin` / `update` / `end`); the worker and the notification's
 * action report back. Not thread-safe: [NemuDownloadSession] serialises calls.
 */
class NemuDownloadSessionCore {
  var state = NemuDownloadSessionState()
    private set

  /** Returns the generation a new worker must run for, or null when one already serves it. */
  fun begin(progress: NemuDownloadProgress): Long? {
    if (state.active) {
      state = state.copy(progress = progress)
      return null
    }
    state = state.copy(active = true, generation = state.generation + 1, progress = progress)
    return state.generation
  }

  fun update(progress: NemuDownloadProgress) {
    if (state.active) state = state.copy(progress = progress)
  }

  fun setLabels(labels: NemuDownloadLabels) {
    state = state.copy(labels = labels)
  }

  /** Returns whether a session was running. */
  fun end(): Boolean {
    if (!state.active) return false
    state = state.copy(active = false)
    return true
  }

  /** The notification's action: JS pauses the queue, the session ends. */
  fun stopRequested(): NemuDownloadExpiry? = if (end()) NemuDownloadExpiry.CONTINUED else null

  /**
   * The worker for [generation] was stopped before JS ended its session (the
   * system's foreground-service time or the expedited quota ran out). A worker
   * replaced by a newer session's says nothing.
   */
  fun workerStopped(generation: Long): NemuDownloadExpiry? {
    if (!state.active || state.generation != generation) return null
    end()
    return NemuDownloadExpiry.ASSERTION
  }

  /** A worker still has a session to serve (false after process death: JS resumes the queue at launch). */
  fun serves(generation: Long): Boolean = state.active && state.generation == generation
}
