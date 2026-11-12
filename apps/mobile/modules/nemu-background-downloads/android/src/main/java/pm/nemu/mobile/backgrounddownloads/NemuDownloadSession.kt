package pm.nemu.mobile.backgrounddownloads

import android.content.Context
import android.util.Log
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.workDataOf
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

internal const val TAG = "NemuBgDownloads"
internal const val WORK_NAME = "pm.nemu.downloads"
internal const val KEY_GENERATION = "generation"

/**
 * The process's one download session, shared by the Expo module (JS), the
 * worker that keeps the process in the foreground, and the notification's
 * action. `adb shell setprop log.tag.NemuBgDownloads DEBUG` shows its steps.
 */
internal object NemuDownloadSession {
  private val core = NemuDownloadSessionCore()
  private val flow = MutableStateFlow(core.state)
  val state: StateFlow<NemuDownloadSessionState> = flow.asStateFlow()

  /** The module's `onExpire` emitter; null while JS is not running. */
  @Volatile var onExpire: ((NemuDownloadExpiry) -> Unit)? = null

  fun begin(context: Context, progress: NemuDownloadProgress) {
    val generation = synchronized(this) { core.begin(progress).also { publish() } } ?: return
    debug("begin generation=$generation")
    val request = OneTimeWorkRequestBuilder<NemuDownloadWorker>()
      .setInputData(workDataOf(KEY_GENERATION to generation))
      // Starts at once; past the quota it still runs, as ordinary work.
      .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
      .build()
    // A worker still finishing the last session makes way for this one.
    WorkManager.getInstance(context.applicationContext)
      .enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.REPLACE, request)
  }

  fun update(progress: NemuDownloadProgress) = synchronized(this) {
    core.update(progress)
    publish()
  }

  fun setLabels(labels: NemuDownloadLabels) = synchronized(this) {
    core.setLabels(labels)
    publish()
  }

  /** JS ended the session: the worker sees it and finishes. */
  fun end() = synchronized(this) {
    if (core.end()) debug("end")
    publish()
  }

  /** "Pause All" on the notification. */
  fun stopRequested(context: Context) {
    val expiry = synchronized(this) { core.stopRequested().also { publish() } } ?: return
    debug("stopped from the notification")
    WorkManager.getInstance(context.applicationContext).cancelUniqueWork(WORK_NAME)
    onExpire?.invoke(expiry)
  }

  fun workerStopped(generation: Long) {
    val expiry = synchronized(this) { core.workerStopped(generation).also { publish() } } ?: return
    debug("worker $generation stopped by the system")
    onExpire?.invoke(expiry)
  }

  fun serves(generation: Long): Boolean = synchronized(this) { core.serves(generation) }

  private fun publish() {
    flow.value = core.state
  }

  private fun debug(message: String) {
    if (Log.isLoggable(TAG, Log.DEBUG)) Log.d(TAG, message)
  }
}
