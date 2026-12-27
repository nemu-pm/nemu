package pm.nemu.mobile.backgrounddownloads

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** The notification's "Pause All": JS pauses the queue, as the iOS system UI's stop does. */
class NemuDownloadStopReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    NemuDownloadSession.stopRequested(context)
  }
}
