package pm.nemu.mobile.backgrounddownloads

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.takeWhile

private const val CHANNEL_ID = "downloads"
private const val NOTIFICATION_ID = 0x6e656d75

/** The notification redraws at most this often (Android drops faster updates anyway). */
private const val NOTIFY_INTERVAL_MS = 500L

/**
 * Keeps the process running while JS downloads chapters: an expedited worker
 * that promotes itself to a dataSync foreground service and shows the queue's
 * progress until JS ends the session. The downloading itself stays in the
 * shared JS queue (`MobileDownloadManager`), as on iOS.
 *
 * After process death WorkManager may run this again with no JS session in
 * the new process: it finishes at once (taking down a revived notification),
 * and the queue (saved to disk by JS) resumes when the app next starts.
 */
class NemuDownloadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
  private val generation = params.inputData.getLong(KEY_GENERATION, -1)

  override suspend fun getForegroundInfo(): ForegroundInfo =
    foregroundInfo(applicationContext, NemuDownloadSession.state.value)

  override suspend fun doWork(): Result {
    if (!NemuDownloadSession.serves(generation)) {
      // After process death the system can restart WorkManager's foreground
      // service with the last notification. WorkManager stops that service
      // only when a worker it moved to the foreground finishes: become one.
      if (showsNotification()) promote()
      return Result.success()
    }
    try {
      promote()
      NemuDownloadSession.state
        .takeWhile { it.active && it.generation == generation }
        .collect { state ->
          notify(state)
          delay(NOTIFY_INTERVAL_MS)
        }
    } catch (error: CancellationException) {
      // Stopped by the system (or replaced by a newer session's worker).
      NemuDownloadSession.workerStopped(generation)
      throw error
    } finally {
      // A newer session's worker owns the notification now.
      if (!NemuDownloadSession.state.value.active) {
        NotificationManagerCompat.from(applicationContext).cancel(NOTIFICATION_ID)
      }
    }
    return Result.success()
  }

  /**
   * A foreground service needs the app in the foreground to start (Android
   * 12+). A queue that resumes by itself in the background runs as an
   * expedited job instead, until its quota runs out.
   */
  private suspend fun promote() {
    try {
      setForeground(foregroundInfo(applicationContext, NemuDownloadSession.state.first()))
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      Log.w(TAG, "running without a foreground service: ${error.javaClass.simpleName}")
    }
  }

  private fun showsNotification(): Boolean =
    applicationContext.getSystemService(NotificationManager::class.java)
      ?.activeNotifications
      ?.any { it.id == NOTIFICATION_ID } == true

  private fun notify(state: NemuDownloadSessionState) {
    val manager = NotificationManagerCompat.from(applicationContext)
    // Denied (Android 13+): the service still runs, without a visible notification.
    if (!manager.areNotificationsEnabled()) return
    try {
      manager.notify(NOTIFICATION_ID, notification(applicationContext, state))
    } catch (error: SecurityException) {
      Log.w(TAG, "notification refused", error)
    }
  }
}

private fun foregroundInfo(context: Context, state: NemuDownloadSessionState): ForegroundInfo {
  val notification = notification(context, state)
  return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
    ForegroundInfo(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
  } else {
    ForegroundInfo(NOTIFICATION_ID, notification)
  }
}

private fun notification(context: Context, state: NemuDownloadSessionState): Notification {
  NotificationManagerCompat.from(context).createNotificationChannel(
    NotificationChannelCompat.Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_LOW)
      .setName(state.labels.channel)
      .setShowBadge(false)
      .build(),
  )
  val (max, position) = state.progress.bar
  val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  val stop = PendingIntent.getBroadcast(
    context,
    0,
    Intent(context, NemuDownloadStopReceiver::class.java).setPackage(context.packageName),
    flags,
  )
  val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
    PendingIntent.getActivity(context, 0, it, flags)
  }
  return NotificationCompat.Builder(context, CHANNEL_ID)
    .setSmallIcon(android.R.drawable.stat_sys_download)
    .setContentTitle(state.progress.title)
    .setContentText(state.progress.subtitle)
    .setProgress(max, position, false)
    .setContentIntent(open)
    .addAction(0, state.labels.stop, stop)
    .setCategory(NotificationCompat.CATEGORY_PROGRESS)
    .setOngoing(true)
    .setOnlyAlertOnce(true)
    .setSilent(true)
    .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
    .build()
}
