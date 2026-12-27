package pm.nemu.mobile.backgrounddownloads

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NemuDownloadSessionCoreTest {
  private val first = NemuDownloadProgress("Downloading chapters", "0 of 3 chapters", 0, 300)
  private val later = NemuDownloadProgress("Downloading chapters", "1 of 3 chapters", 125, 300)

  @Test
  fun beginStartsOneWorkerPerSession() {
    val core = NemuDownloadSessionCore()
    assertEquals(1L, core.begin(first))
    // A download added mid-session (iOS: a second, user-initiated begin) reuses the worker.
    assertNull(core.begin(later))
    assertEquals(later, core.state.progress)
    assertTrue(core.serves(1))
    core.end()
    assertEquals(2L, core.begin(first))
    assertFalse(core.serves(1))
    assertTrue(core.serves(2))
  }

  @Test
  fun updatesOnlyARunningSession() {
    val core = NemuDownloadSessionCore()
    core.update(later)
    assertEquals(NemuDownloadProgress(), core.state.progress)
    core.begin(first)
    core.update(later)
    assertEquals(later, core.state.progress)
  }

  @Test
  fun endReportsWhetherASessionRan() {
    val core = NemuDownloadSessionCore()
    assertFalse(core.end())
    core.begin(first)
    assertTrue(core.end())
    assertFalse(core.end())
    assertFalse(core.state.active)
  }

  @Test
  fun theNotificationActionPausesLikeTheIosSystemStop() {
    val core = NemuDownloadSessionCore()
    assertNull(core.stopRequested())
    core.begin(first)
    assertEquals(NemuDownloadExpiry.CONTINUED, core.stopRequested())
    assertEquals("continued", NemuDownloadExpiry.CONTINUED.kind)
    assertFalse(core.state.active)
    // The cancelled worker then stops: nothing more to report.
    assertNull(core.workerStopped(1))
  }

  @Test
  fun aSystemStopExpiresOnlyTheSessionItsWorkerServed() {
    val core = NemuDownloadSessionCore()
    core.begin(first)
    core.end()
    core.begin(first)
    // The first session's worker, replaced by the second's.
    assertNull(core.workerStopped(1))
    assertTrue(core.state.active)
    assertEquals(NemuDownloadExpiry.ASSERTION, core.workerStopped(2))
    assertEquals("assertion", NemuDownloadExpiry.ASSERTION.kind)
    assertFalse(core.state.active)
  }

  @Test
  fun afterProcessDeathAWorkerHasNoSessionToServe() {
    // A fresh process: WorkManager reruns the saved request, JS has not begun.
    assertFalse(NemuDownloadSessionCore().serves(1))
  }

  @Test
  fun labelsSurviveSessions() {
    val core = NemuDownloadSessionCore()
    core.setLabels(NemuDownloadLabels("下载", "全部暂停"))
    core.begin(first)
    core.end()
    assertEquals(NemuDownloadLabels("下载", "全部暂停"), core.state.labels)
  }

  @Test
  fun theBarIsClampedLikeTheIosProgress() {
    assertEquals(300 to 125, later.bar)
    assertEquals(1 to 0, NemuDownloadProgress(completed = 0, total = 0).bar)
    assertEquals(100 to 100, NemuDownloadProgress(completed = 140, total = 100).bar)
    assertEquals(100 to 0, NemuDownloadProgress(completed = -5, total = 100).bar)
  }

  @Test
  fun asksForNotificationsOnceOnAndroid13AndLater() {
    assertTrue(shouldAskForNotificationPermission(33, granted = false, askedBefore = false))
    assertFalse(shouldAskForNotificationPermission(33, granted = false, askedBefore = true))
    assertFalse(shouldAskForNotificationPermission(36, granted = true, askedBefore = false))
    assertFalse(shouldAskForNotificationPermission(32, granted = false, askedBefore = false))
  }
}
