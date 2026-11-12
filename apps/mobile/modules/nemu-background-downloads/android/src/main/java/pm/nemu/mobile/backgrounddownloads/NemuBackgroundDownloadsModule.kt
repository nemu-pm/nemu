package pm.nemu.mobile.backgrounddownloads

import android.Manifest
import android.content.Context
import android.os.Build
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class NemuBackgroundDownloadProgressRecord : Record {
  @Field var title: String = ""
  @Field var subtitle: String = ""
  @Field var completed: Int = 0
  @Field var total: Int = 0

  fun toProgress() = NemuDownloadProgress(title, subtitle, completed, total)
}

class NemuBackgroundDownloadLabelsRecord : Record {
  @Field var channel: String = ""
  @Field var stop: String = ""
}

private const val PREFERENCES = "pm.nemu.background-downloads"
private const val ASKED_FOR_NOTIFICATIONS = "askedForNotifications"

/**
 * The Android side of `nemu-background-downloads`, with the iOS module's
 * contract: JS calls `begin` when the queue starts, `update` with its
 * progress, `end` when it stops; `onExpire` says the session ended without
 * JS (`continued`: "Pause All" on the notification; `assertion`: the system
 * stopped the foreground service). See [NemuDownloadWorker].
 */
class NemuBackgroundDownloadsModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React context is gone" }.applicationContext

  override fun definition() = ModuleDefinition {
    Name("NemuBackgroundDownloads")
    Events("onExpire")

    OnCreate {
      NemuDownloadSession.onExpire = { expiry ->
        sendEvent("onExpire", mapOf("kind" to expiry.kind, "at" to System.currentTimeMillis().toDouble()))
      }
    }

    OnDestroy {
      NemuDownloadSession.onExpire = null
      NemuDownloadSession.end()
    }

    // `userInitiated` only decides whether iOS shows its system UI; here
    // every session shows the notification.
    AsyncFunction("begin") { progress: NemuBackgroundDownloadProgressRecord, _: Boolean ->
      NemuDownloadSession.begin(context, progress.toProgress())
    }

    AsyncFunction("update") { progress: NemuBackgroundDownloadProgressRecord ->
      NemuDownloadSession.update(progress.toProgress())
    }

    AsyncFunction("end") { _: Boolean ->
      NemuDownloadSession.end()
    }

    AsyncFunction("setLabels") { labels: NemuBackgroundDownloadLabelsRecord ->
      NemuDownloadSession.setLabels(NemuDownloadLabels(labels.channel, labels.stop))
    }

    // Android 13+: asks once, when the first download starts. Downloads run
    // either way; without it the notification stays hidden.
    AsyncFunction("requestNotificationPermission") { promise: Promise ->
      val permissions = appContext.permissions
      val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
      val granted = permissions?.hasGrantedPermissions(Manifest.permission.POST_NOTIFICATIONS) == true
      val ask = shouldAskForNotificationPermission(
        Build.VERSION.SDK_INT,
        granted,
        preferences.getBoolean(ASKED_FOR_NOTIFICATIONS, false),
      )
      if (!ask || permissions == null) {
        promise.resolve(Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || granted)
        return@AsyncFunction
      }
      preferences.edit().putBoolean(ASKED_FOR_NOTIFICATIONS, true).apply()
      permissions.askForPermissions({ result ->
        promise.resolve(result[Manifest.permission.POST_NOTIFICATIONS]?.status == PermissionsStatus.GRANTED)
      }, Manifest.permission.POST_NOTIFICATIONS)
    }
  }
}

/** Only Android 13+ has the runtime permission; asked for once, never again after an answer. */
internal fun shouldAskForNotificationPermission(sdk: Int, granted: Boolean, askedBefore: Boolean): Boolean =
  sdk >= 33 && !granted && !askedBefore
