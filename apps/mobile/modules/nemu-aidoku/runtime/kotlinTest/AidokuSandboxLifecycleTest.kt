package pm.nemu.mobile.aidoku

import android.os.RemoteException
import androidx.javascriptengine.MemoryLimitExceededException
import androidx.javascriptengine.SandboxDeadException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class AidokuSandboxLifecycleTest {
  @Test
  fun onlyALoginHandsItsFailedRequestsBackToTheSource() {
    for (kind in listOf("handle-basic-login", "handle-web-login")) {
      assertTrue(kind, aidokuSandboxHandsTransportFailureToSource(kind))
    }
    for (kind in listOf("home", "search", "pages", "handle-notification", "process-page-image", "")) {
      assertFalse(kind, aidokuSandboxHandsTransportFailureToSource(kind))
    }
  }

  @Test
  fun recyclePolicyTripsOnlyAtAnOperationBoundaryAndResetsItsCount() {
    val policy = AidokuSandboxRecyclePolicy(maxEvaluations = 3)

    policy.recordEvaluation()
    policy.recordEvaluation()
    assertEquals(2, policy.evaluationCountForTesting())
    assertFalse(policy.takeRecycleAtBoundary())

    policy.recordEvaluation()
    // Reaching the ceiling requests a recycle; it does not close a runtime in
    // the middle of the active replay or image-message operation.
    assertEquals(3, policy.evaluationCountForTesting())
    assertTrue(policy.takeRecycleAtBoundary())
    assertEquals(0, policy.evaluationCountForTesting())
    assertFalse(policy.takeRecycleAtBoundary())
  }

  @Test
  fun memoryPressureRequestsRecycleAndNewGenerationRequiresRegistration() {
    val policy = AidokuSandboxRecyclePolicy(maxEvaluations = 100)
    policy.recordEvaluation()
    policy.requestRecycle()

    assertTrue(policy.takeRecycleAtBoundary())
    assertFalse(aidokuSandboxSessionNeedsRegistration(7, 7))
    assertTrue(aidokuSandboxSessionNeedsRegistration(7, 8))

    policy.recordEvaluation()
    policy.markIsolateReset()
    assertEquals(0, policy.evaluationCountForTesting())
    assertFalse(policy.takeRecycleAtBoundary())
  }

  @Test
  fun imageOperationKindForwardsOnlyTheTwoImageRounds() {
    assertEquals(
      "process-cover-image",
      aidokuSandboxImageOperationKind("process-cover-image")
    )
    assertEquals(
      "process-page-image",
      aidokuSandboxImageOperationKind("process-page-image")
    )
    // Anything else must not reach an unrelated operation over the image
    // transport; `optString` also yields "" for a missing or non-string kind.
    for (requested in listOf(null, "", "  ", "listing-page", "PROCESS-COVER-IMAGE")) {
      assertEquals("process-page-image", aidokuSandboxImageOperationKind(requested))
    }
  }

  @Test
  fun pendingSandboxConnectionIsRetainedAcrossAnAbandonedWaitAndReused() {
    val tracker = AidokuPendingSandboxConnection<CompletableFuture<String>>()
    val first = CompletableFuture<String>()
    val factoryCalls = AtomicInteger(0)

    val initial = tracker.getOrCreate {
      factoryCalls.incrementAndGet()
      first
    }
    // A timeout/interruption deliberately does not clear the tracked bind.
    val retry = tracker.getOrCreate {
      factoryCalls.incrementAndGet()
      CompletableFuture.completedFuture("unexpected")
    }

    assertSame(initial, retry)
    assertSame(first, tracker.currentForTesting())
    assertEquals(1, factoryCalls.get())

    first.complete("connected")
    assertTrue(tracker.clearIfSame(first))
    assertNull(tracker.currentForTesting())
  }

  @Test
  fun pendingSandboxConnectionCanBeDetachedForLateShutdownCleanup() {
    val tracker = AidokuPendingSandboxConnection<CompletableFuture<String>>()
    val pending = CompletableFuture<String>()
    tracker.getOrCreate { pending }

    assertSame(pending, tracker.detach())
    assertNull(tracker.currentForTesting())
    assertNull(tracker.detach())
  }

  @Test
  fun onlyConfirmedSandboxDeathRequiresClosingTheConnection() {
    assertEquals(
      AidokuSandboxResetScope.ISOLATE,
      aidokuSandboxResetScope(MemoryLimitExceededException("bounded isolate OOM"))
    )
    assertEquals(
      AidokuSandboxResetScope.SANDBOX_CONNECTION,
      aidokuSandboxResetScope(SandboxDeadException("service died"))
    )
    assertEquals(
      AidokuSandboxResetScope.SANDBOX_CONNECTION,
      aidokuSandboxResetScope(
        ExecutionException("wrapped", SandboxDeadException("service died"))
      )
    )
    assertEquals(
      AidokuSandboxResetScope.SANDBOX_CONNECTION,
      aidokuSandboxResetScope(
        ExecutionException("wrapped", RemoteException("Binder transaction failed"))
      )
    )
  }

  @Test
  fun cancellingThirtyTwoQueuedCompletionFuturesCannotCancelNativeCleanup() {
    val executor = Executors.newSingleThreadExecutor()
    val queueBlocked = CountDownLatch(1)
    val releaseQueue = CountDownLatch(1)
    val cleanupFinished = CountDownLatch(32)
    val cleanupCount = AtomicInteger(0)
    try {
      executor.execute {
        queueBlocked.countDown()
        releaseQueue.await(5, TimeUnit.SECONDS)
      }
      assertTrue(queueBlocked.await(2, TimeUnit.SECONDS))

      val completions = List(32) {
        enqueueNonCancellableAidokuCleanup(executor) {
          cleanupCount.incrementAndGet()
          cleanupFinished.countDown()
          "disposed"
        }
      }
      completions.forEach { it.cancel(true) }
      releaseQueue.countDown()

      assertTrue(cleanupFinished.await(5, TimeUnit.SECONDS))
      assertEquals(32, cleanupCount.get())
      assertTrue(completions.all { it.isCancelled })
    } finally {
      releaseQueue.countDown()
      executor.shutdownNow()
    }
  }

  @Test
  fun destroyAndCreateShareOneAtomicOwnerLock() {
    val owner = AidokuSandboxManagerOwner<String>()
    val executor = Executors.newFixedThreadPool(2)
    val factoryStarted = CountDownLatch(1)
    val releaseFactory = CountDownLatch(1)
    val closed = CountDownLatch(1)
    val closeCount = AtomicInteger(0)
    try {
      val creation = executor.submit<String> {
        owner.getOrCreate {
          factoryStarted.countDown()
          releaseFactory.await(5, TimeUnit.SECONDS)
          "manager"
        }
      }
      assertTrue(factoryStarted.await(2, TimeUnit.SECONDS))
      val destruction = executor.submit {
        owner.destroy {
          closeCount.incrementAndGet()
          closed.countDown()
        }
      }

      releaseFactory.countDown()
      assertEquals("manager", creation.get(2, TimeUnit.SECONDS))
      destruction.get(2, TimeUnit.SECONDS)
      assertTrue(closed.await(2, TimeUnit.SECONDS))
      assertEquals(1, closeCount.get())
      assertTrue(owner.isDestroyedForTesting())
      assertNull(owner.current())

      try {
        owner.getOrCreate { "late-manager" }
        fail("OnDestroy must permanently reject a late manager creation.")
      } catch (_: IllegalStateException) {
        // Expected.
      }
    } finally {
      releaseFactory.countDown()
      executor.shutdownNow()
    }
  }

  /**
   * A typed source failure crosses to React Native as a bounded envelope so the
   * protocol layer can rebuild it (name, code, url, host); anything else stays
   * a native exception so the reset/retry paths keyed on exceptions are
   * untouched.
   */
  @Test
  fun typedSourceFailuresPropagateAsBoundedEnvelopes() {
    val cloudflare = JSONObject()
      .put("status", "error")
      .put("code", "runtime-failed")
      .put("detail", "Cloudflare challenge detected for https://reader.example.com/x (status 403)")
      .put("errorName", "CloudflareBlockedError")
      .put("errorUrl", "https://reader.example.com/x")
      .put("errorHost", "reader.example.com")
      .put("errorUserAgent", "UA")
      .put("ignored", "dropped")
    val envelope = aidokuSandboxPropagatedErrorEnvelope(cloudflare)
    assertTrue(envelope != null)
    assertEquals("error", envelope!!.getString("status"))
    assertEquals("CloudflareBlockedError", envelope.getString("errorName"))
    assertEquals("https://reader.example.com/x", envelope.getString("errorUrl"))
    assertEquals("reader.example.com", envelope.getString("errorHost"))
    assertEquals("UA", envelope.getString("errorUserAgent"))
    assertFalse(envelope.has("ignored"))

    val sourceFailure = JSONObject()
      .put("status", "error")
      .put("errorName", "AidokuResultError")
      .put("errorCode", -2)
    assertEquals(-2, aidokuSandboxPropagatedErrorEnvelope(sourceFailure)!!.getInt("errorCode"))

    assertNull(
      aidokuSandboxPropagatedErrorEnvelope(
        JSONObject().put("status", "error").put("detail", "boom").put("errorName", "MobileSourceDisabledError")
      )
    )
    assertNull(
      aidokuSandboxPropagatedErrorEnvelope(
        JSONObject().put("status", "error").put("code", "replay-rejected").put("detail", "Aidoku operation expired.")
      )
    )
    assertNull(
      aidokuSandboxPropagatedErrorEnvelope(
        JSONObject().put("status", "complete").put("errorName", "CloudflareBlockedError")
      )
    )

    val long = "a".repeat(5_000)
    val bounded = aidokuSandboxPropagatedErrorEnvelope(
      JSONObject().put("status", "error").put("errorName", "AidokuResultError").put("detail", long).put("errorUrl", long)
    )!!
    assertEquals(2_048, bounded.getString("detail").length)
    assertEquals(2_048, bounded.getString("errorUrl").length)
  }
}
