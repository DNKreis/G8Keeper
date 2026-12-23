package io.github.dnkreis.g8keeper.knock

import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.instance
import io.github.dnkreis.g8keeper.protocol.Decision
import io.github.dnkreis.g8keeper.protocol.KnockResult
import io.github.dnkreis.g8keeper.protocol.PendingChoice
import io.github.dnkreis.g8keeper.protocol.ProbeResult
import io.github.dnkreis.g8keeper.vault.VaultData
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import okhttp3.Dns
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import javax.net.SocketFactory

private const val HOUR = 3_600_000L

@OptIn(ExperimentalCoroutinesApi::class)
class KnockFlowTest {
    private class FakeConnection(override val isVpn: Boolean = false) : Connection {
        val changed = CompletableDeferred<Unit>()
        override val dns: Dns = Dns.SYSTEM
        override val socketFactory: SocketFactory = SocketFactory.getDefault()

        override suspend fun awaitChange() = changed.await()
    }

    private class FakeChoice(val answers: MutableList<() -> Boolean>, val takesMs: Long = 0) : PendingChoice {
        val sent = mutableListOf<String>()
        override val decision = Decision("id", listOf("1h", "6h", "24h"), 30)

        override suspend fun choose(duration: String): Boolean {
            sent += duration
            delay(takesMs)
            return answers.removeAt(0)()
        }
    }

    private val home = instance(probeUrl = "https://nas.example.com")
    private val connection = FakeConnection()
    private val probedAt = mutableListOf<Long>()

    /** When each access was reported, and the end it announced. */
    private val accesses = mutableListOf<Pair<Long, Long>>()

    private fun TestScope.flow(
        connector: Connector = Connector { connection },
        knock: suspend (Connection, Instance, (Int, Int) -> Unit) -> KnockResult,
    ) = KnockFlow(connector, { currentTime }, knock, { _, ms -> accesses += currentTime to currentTime + ms }) {
        probedAt += currentTime
        ProbeStatus(ProbeResult.Up, currentTime)
    }

    private fun TestScope.granted(choice: PendingChoice?) = flow { _, _, _ -> KnockResult.Success(choice) }

    @Test
    fun showsTheStepsThenTheDurations() = runTest {
        val flow = flow { _, _, onStep ->
            onStep(2, 3)
            delay(100)
            KnockResult.Success(FakeChoice(mutableListOf()))
        }
        launch { flow.run(home) }
        runCurrent()
        assertEquals(Phase.Running(2, 3), flow.state.value.phase)
        advanceTimeBy(101)
        assertEquals(Phase.Choosing(listOf("1h", "6h", "24h"), expiresAt = 30_100), flow.state.value.phase)
    }

    @Test
    fun sendsTheChosenDurationOnceAndProbesAgain() = runTest {
        val choice = FakeChoice(mutableListOf({ true }), takesMs = 200)
        val flow = granted(choice)
        launch { flow.run(home) }
        advanceTimeBy(10_000)
        launch { flow.choose(home, "6h") }
        launch { flow.choose(home, "24h") }
        advanceUntilIdle()
        assertEquals(listOf("6h"), choice.sent)
        assertEquals(Phase.Finished("6h"), flow.state.value.phase)
        assertEquals(listOf(5_000L, 13_200L), probedAt)
        assertEquals(listOf(0L to 30_000L + HOUR, 10_200L to 10_200L + 6 * HOUR), accesses)
        assertEquals(ProbeStatus(ProbeResult.Up, 13_200), flow.state.value.probe)
    }

    @Test
    fun withoutAChoiceTheServerDecides() = runTest {
        val flow = granted(FakeChoice(mutableListOf()))
        launch { flow.run(home) }
        advanceTimeBy(29_999)
        assertTrue(flow.state.value.phase is Phase.Choosing)
        advanceUntilIdle()
        assertEquals(Phase.Finished(null), flow.state.value.phase)
    }

    /** The answer wins over the countdown, even if it arrives after it. */
    @Test
    fun aChoiceBeingSentIsNotCutByTheCountdown() = runTest {
        val flow = granted(FakeChoice(mutableListOf({ true }), takesMs = 5_000))
        launch { flow.run(home) }
        advanceTimeBy(28_000)
        launch { flow.choose(home, "1h") }
        advanceTimeBy(3_000)
        assertEquals(true, (flow.state.value.phase as Phase.Choosing).sending)
        advanceUntilIdle()
        assertEquals(Phase.Finished("1h"), flow.state.value.phase)
    }

    @Test
    fun anUnreachableServerAllowsAnotherTryWhileThereIsTime() = runTest {
        val choice = FakeChoice(mutableListOf({ throw IOException() }, { true }))
        val flow = granted(choice)
        launch { flow.run(home) }
        runCurrent()
        flow.choose(home, "1h")
        val phase = flow.state.value.phase as Phase.Choosing
        assertEquals(false, phase.sending)
        assertEquals("Server unreachable, please try again.", phase.error)
        flow.choose(home, "1h")
        assertEquals(Phase.Finished("1h"), flow.state.value.phase)
    }

    @Test
    fun aRefusedChoiceSaysTheDefaultApplies() = runTest {
        val flow = granted(FakeChoice(mutableListOf({ false })))
        launch { flow.run(home) }
        runCurrent()
        flow.choose(home, "1h")
        val phase = flow.state.value.phase as Phase.Finished
        assertNull(phase.duration)
        assertTrue(phase.note.orEmpty().startsWith("Choice refused"))
        assertEquals(listOf(0L to 30_000L + HOUR), accesses)
    }

    @Test
    fun aNetworkChangeStopsTheSequence() = runTest {
        var stopped = false
        val flow = flow { _, _, _ ->
            try {
                awaitCancellation()
            } finally {
                stopped = true
            }
        }
        launch { flow.run(home) }
        runCurrent()
        connection.changed.complete(Unit)
        advanceUntilIdle()
        assertTrue(stopped)
        assertEquals(Phase.Failed("The network changed during the sequence: please try again."), flow.state.value.phase)
        assertEquals(emptyList<Long>(), probedAt)
    }

    @Test
    fun sendsNothingWithoutANetwork() = runTest {
        var knocks = 0
        val flow = flow(connector = { null }) { _, _, _ ->
            knocks++
            KnockResult.Success(null)
        }
        flow.run(home)
        assertEquals(0, knocks)
        assertEquals(Phase.Failed("No network: nothing was sent."), flow.state.value.phase)
    }

    @Test
    fun warnsAboutAVpnAndReportsARefusal() = runTest {
        val flow = flow(connector = { FakeConnection(isVpn = true) }) { _, _, _ -> KnockResult.Failure("Refused") }
        flow.run(home)
        assertTrue(flow.state.value.vpn)
        assertEquals(Phase.Failed("Refused"), flow.state.value.phase)
        assertEquals(emptyList<Pair<Long, Long>>(), accesses)
    }

    @Test
    fun anOlderServerWithoutADecisionStillGrants() = runTest {
        val flow = granted(null)
        flow.run(instance())
        assertEquals(Phase.Finished(null), flow.state.value.phase)
        assertEquals(emptyList<Long>(), probedAt)
    }

    @Test
    fun theBoardForgetsEverythingWhenCleared() = runTest {
        val board = ProbeBoard(backgroundScope, { currentTime }) { _, _ ->
            delay(500)
            ProbeResult.Up
        }
        val data = VaultData(listOf(home, instance(id = "i2", name = "No probe")))
        board.refresh(data)
        advanceTimeBy(501)
        assertEquals(setOf("i1"), board.statuses.value.keys)
        board.refresh(data)
        advanceTimeBy(100)
        board.clear()
        advanceTimeBy(1_000)
        assertEquals(emptyMap<String, ProbeStatus>(), board.statuses.value)
    }
}
