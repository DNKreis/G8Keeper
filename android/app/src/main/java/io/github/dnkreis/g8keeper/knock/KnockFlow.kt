package io.github.dnkreis.g8keeper.knock

import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.protocol.KnockResult
import io.github.dnkreis.g8keeper.protocol.PendingChoice
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.selects.select
import java.io.IOException

/** The firewall needs a moment to let the address through. */
private const val PROBE_AFTER_KNOCK_MS = 5_000L
private const val PROBE_AFTER_CHOICE_MS = 3_000L

sealed interface Phase {
    /** Still something to wait for or to answer. */
    val isActive: Boolean get() = this is Starting || this is Running || this is Choosing

    data object Starting : Phase

    data class Running(val step: Int, val total: Int) : Phase

    /** Access granted, duration to choose before `expiresAt` (same clock as [KnockFlow]). */
    data class Choosing(
        val durations: List<String>,
        val expiresAt: Long,
        val sending: Boolean = false,
        val error: String? = null,
    ) : Phase

    /** Access granted. `duration` is `null` if the server applies its default one. */
    data class Finished(val duration: String?, val note: String? = null) : Phase

    data class Failed(val message: String) : Phase
}

data class KnockUi(
    val phase: Phase = Phase.Starting,
    val vpn: Boolean = false,
    val probing: Boolean = false,
    val probe: ProbeStatus? = null,
)

/** One sequence from start to end, whoever displays it. Call it from the main thread. */
class KnockFlow(
    private val connector: Connector,
    val clock: () -> Long,
    private val knock: suspend (Connection, Instance, onStep: (Int, Int) -> Unit) -> KnockResult,
    /** Access granted for this long (ms), as far as the phone can tell. */
    private val onAccess: (Instance, Long) -> Unit = { _, _ -> },
    private val probe: suspend (Instance) -> ProbeStatus?,
) {
    private val mutableState = MutableStateFlow(KnockUi())
    val state: StateFlow<KnockUi> = mutableState.asStateFlow()

    private var pending: PendingChoice? = null

    /** Returns once the access is granted and probed. Cancelling it stops the sequence. */
    suspend fun run(instance: Instance) {
        val connection = connector.open()
        if (connection == null) {
            phase(Phase.Failed("No network: nothing was sent."))
            return
        }
        mutableState.update { it.copy(vpn = connection.isVpn) }

        when (val result = knockOnOneNetwork(connection, instance)) {
            is KnockResult.Failure -> phase(Phase.Failed(result.message))
            is KnockResult.Success -> granted(instance, result.pending)
        }
    }

    private suspend fun knockOnOneNetwork(connection: Connection, instance: Instance): KnockResult = coroutineScope {
        val change = async { connection.awaitChange() }
        val result = async { knock(connection, instance) { step, total -> phase(Phase.Running(step, total)) } }
        select {
            result.onAwait { it }
            change.onAwait { KnockResult.Failure("The network changed during the sequence: please try again.") }
        }.also {
            change.cancel()
            result.cancel()
        }
    }

    private suspend fun granted(instance: Instance, choice: PendingChoice?) = coroutineScope {
        pending = choice
        val hasProbe = instance.probeUrl.isNotBlank()
        if (choice == null) {
            phase(Phase.Finished(duration = null))
        } else {
            val timeoutMs = choice.decision.timeoutSeconds * 1000L
            phase(Phase.Choosing(choice.decision.durations, clock() + timeoutMs))
            // Recorded now: the window may be closed before a choice. The server's default
            // duration is not in its page: the shortest one is a safe guess (1 h today).
            choice.decision.durations.mapNotNull(::parseDuration).minOrNull()?.let { onAccess(instance, timeoutMs + it) }
            async {
                delay(timeoutMs)
                // A choice being sent decides by itself.
                val current = state.value.phase
                if (current is Phase.Choosing && !current.sending) phase(Phase.Finished(duration = null))
            }
        }
        if (hasProbe) async { probeAfter(PROBE_AFTER_KNOCK_MS, instance) }
        Unit
    }

    suspend fun choose(instance: Instance, duration: String) {
        val current = state.value.phase as? Phase.Choosing ?: return
        val choice = pending ?: return
        if (current.sending) return
        phase(current.copy(sending = true, error = null))
        val next = try {
            if (choice.choose(duration)) {
                parseDuration(duration)?.let { onAccess(instance, it) }
                Phase.Finished(duration)
            } else {
                Phase.Finished(null, "Choice refused: time is up, or the phone's address changed.")
            }
        } catch (_: IOException) {
            if (clock() < current.expiresAt) {
                current.copy(sending = false, error = "Server unreachable, please try again.")
            } else {
                Phase.Finished(null)
            }
        }
        phase(next)
        if (next is Phase.Finished && instance.probeUrl.isNotBlank()) probeAfter(PROBE_AFTER_CHOICE_MS, instance)
    }

    private suspend fun probeAfter(delayMs: Long, instance: Instance) {
        mutableState.update { it.copy(probing = true) }
        delay(delayMs)
        val status = probe(instance)
        mutableState.update { it.copy(probing = false, probe = status) }
    }

    private fun phase(phase: Phase) = mutableState.update { it.copy(phase = phase) }
}
