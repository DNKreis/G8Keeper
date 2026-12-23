package io.github.dnkreis.g8keeper.knock

import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.protocol.ProbeResult
import io.github.dnkreis.g8keeper.vault.VaultData
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.plus

/** Result of a probe and when it was made (ms, same clock as [ProbeBoard]). */
data class ProbeStatus(val result: ProbeResult, val at: Long)

/** Last known access to each instance's protected resource. In memory only. */
class ProbeBoard(
    scope: CoroutineScope,
    val clock: () -> Long,
    private val probe: suspend (url: String, timeoutMs: Long) -> ProbeResult,
) {
    private val jobs = Job(scope.coroutineContext[Job])
    private val scope = scope + jobs
    private val mutableStatuses = MutableStateFlow<Map<String, ProbeStatus>>(emptyMap())
    val statuses: StateFlow<Map<String, ProbeStatus>> = mutableStatuses.asStateFlow()

    fun refresh(data: VaultData) {
        jobs.cancelChildren()
        mutableStatuses.update { known -> known.filterKeys { id -> data.instances.any { it.id == id } } }
        for (instance in data.instances) scope.launch { check(instance, data.probeTimeoutMs) }
    }

    /** `null` if the instance has no probe URL. */
    suspend fun check(instance: Instance, timeoutMs: Int): ProbeStatus? {
        if (instance.probeUrl.isBlank()) return null
        val status = ProbeStatus(probe(instance.probeUrl, timeoutMs.toLong()), clock())
        mutableStatuses.update { it + (instance.id to status) }
        return status
    }

    /** The vault was locked: nothing about the instances stays visible. */
    fun clear() {
        jobs.cancelChildren()
        mutableStatuses.value = emptyMap()
    }
}
