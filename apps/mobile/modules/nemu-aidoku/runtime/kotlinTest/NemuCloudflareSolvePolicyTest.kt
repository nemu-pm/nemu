package pm.nemu.mobile.aidoku

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Pins the Kotlin solver to the policy table both platforms share,
 * `runtime/fixtures/cloudflare-solve-policy.json` (on the test resource path
 * via `build.gradle`). The Swift twin is
 * `runtime/iosTest/NemuCloudflareChallengePolicyTests.swift`; the prose is
 * `CLOUDFLARE_SOLVE_POLICY.md`.
 */
class NemuCloudflareSolvePolicyTest {
  private val fixture: JSONObject by lazy {
    val stream = checkNotNull(
      javaClass.classLoader?.getResourceAsStream("cloudflare-solve-policy.json")
    ) { "runtime/fixtures is not on the unit-test resource path" }
    JSONObject(stream.bufferedReader().use { it.readText() })
  }

  private fun strings(array: JSONArray): Set<String> =
    (0 until array.length()).map { array.getString(it) }.toSet()

  private fun rows(key: String, parent: JSONObject = fixture): List<JSONObject> {
    val array = parent.getJSONArray(key)
    return (0 until array.length()).map { array.getJSONObject(it) }
  }

  @Test
  fun timingsAndBoundsMatchTheSharedTable() {
    assertEquals(fixture.getLong("hiddenTimeoutMs"), NemuCloudflareChallengePolicy.HIDDEN_TIMEOUT_MS)
    assertEquals(fixture.getLong("firstInteractionMs"), NemuCloudflareChallengePolicy.FIRST_INTERACTION_MS)
    assertEquals(fixture.getLong("probeIntervalMs"), NemuCloudflareChallengePolicy.PROBE_INTERVAL_MS)
    assertEquals(
      fixture.getLong("clearedDocumentGraceMs"),
      NemuCloudflareChallengePolicy.CLEARED_DOCUMENT_GRACE_MS
    )
    assertEquals(
      fixture.getLong("notChallengedGraceMs"),
      NemuCloudflareChallengePolicy.NOT_CHALLENGED_GRACE_MS
    )
    assertEquals(fixture.getInt("maxQueuedSolves"), NemuCloudflareChallengePolicy.MAX_QUEUED_SOLVES)
  }

  @Test
  fun failureReasonsAreTheSharedSetPlusTheAndroidOnlyOnes() {
    val expected = strings(fixture.getJSONArray("failureReasons")) +
      strings(fixture.getJSONArray("androidOnlyFailureReasons"))
    val actual = NemuCloudflareSolveFailure.values().map { it.reason }.toSet()
    assertEquals(expected, actual)
    assertEquals(expected.size, NemuCloudflareSolveFailure.values().size)
  }

  @Test
  fun presentRuleFollowsTheSharedTiming() {
    for (row in rows("presentRule")) {
      // Android's evidence for "the user has to act" is a challenge document
      // on screen; it cannot see the widget (CLOUDFLARE_SOLVE_POLICY.md).
      val needsUser = row.getBoolean("challengeNeedsUser")
      assertEquals(
        row.toString(),
        row.getBoolean("present"),
        NemuCloudflareChallengePolicy.shouldPresentChallenge(
          documentChallenged = needsUser,
          probeInterstitial = needsUser,
          elapsedMs = row.getLong("elapsedMs"),
          sheetVisible = row.getBoolean("sheetVisible")
        )
      )
    }
  }

  @Test
  fun hiddenDeadlineExtensionFollowsTheSharedTable() {
    for (row in rows("hiddenDeadlineExtension")) {
      val actual = NemuCloudflareChallengePolicy.hiddenDeadlineExtensionMs(
        clearedDocumentCommitted = row.getBoolean("clearedDocumentCommitted"),
        alreadyExtended = row.getBoolean("alreadyExtended"),
        sheetVisible = row.getBoolean("sheetVisible")
      )
      if (row.isNull("extendMs")) assertNull(row.toString(), actual)
      else assertEquals(row.toString(), row.getLong("extendMs"), actual)
    }
  }

  @Test
  fun solveCompletionFollowsTheSharedTable() {
    for (row in rows("solveComplete")) {
      assertEquals(
        row.toString(),
        row.getBoolean("complete"),
        NemuCloudflareChallengePolicy.isSolveComplete(
          clearance = if (row.isNull("clearance")) null else row.getString("clearance"),
          baselineClearance =
            if (row.isNull("baselineClearance")) null else row.getString("baselineClearance"),
          committedDocumentCleared = row.getBoolean("committedDocumentCleared"),
          probeReportsChallenge = row.getBoolean("probeReportsChallenge")
        )
      )
    }
  }

  @Test
  fun unchallengedLoadFollowsTheAndroidOnlyTable() {
    for (row in rows("unchallengedLoad", fixture.getJSONObject("androidOnly"))) {
      assertEquals(
        row.toString(),
        row.getBoolean("unchallenged"),
        NemuCloudflareChallengePolicy.isUnchallengedLoad(
          committedDocumentCleared = row.getBoolean("committedDocumentCleared"),
          challengeObserved = row.getBoolean("challengeObserved"),
          challengeOnScreen = row.getBoolean("challengeOnScreen"),
          sheetVisible = row.getBoolean("sheetVisible")
        )
      )
    }
  }
}
