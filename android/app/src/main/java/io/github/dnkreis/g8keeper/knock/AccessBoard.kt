package io.github.dnkreis.g8keeper.knock

import android.content.SharedPreferences
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** An access this close to its end gets a reminder and another colour. */
const val ENDING_SOON_MS = 10 * 60_000L

private val DURATION = Regex("""(\d{1,6})([mhd])""")

/** `6h` → milliseconds; `null` if the format is unknown. */
internal fun parseDuration(value: String): Long? {
    val (count, unit) = DURATION.matchEntire(value)?.destructured ?: return null
    return count.toLong() * when (unit) {
        "m" -> 60_000L
        "h" -> 3_600_000L
        else -> 86_400_000L
    }
}

/**
 * When the access granted by the last sequence ends, per instance, as in
 * the extension's `lib/access.ts`.
 *
 * Kept in clear: it has to outlive the lock, the app and a restart of the
 * phone, hence also a `clock` giving the time of day. It only holds
 * instance ids and times: no name, host or segment.
 *
 * An estimate: the server does not tell the real end. It never shortens an
 * access, so a longer one granted earlier to the same IP may still run.
 * Call it from the main thread.
 */
class AccessBoard(
    private val store: SharedPreferences,
    val clock: () -> Long,
    /** New end of an instance's access, `null` once forgotten. */
    private val onChange: (instanceId: String, end: Long?) -> Unit = { _, _ -> },
) {
    private val mutableEnds = MutableStateFlow(store.all.mapNotNull { (id, end) -> (end as? Long)?.let { id to it } }.toMap())
    val ends: StateFlow<Map<String, Long>> = mutableEnds.asStateFlow()

    fun granted(instanceId: String, durationMs: Long) {
        val end = clock() + durationMs
        store.edit { putLong(instanceId, end) }
        mutableEnds.value += instanceId to end
        onChange(instanceId, end)
    }

    /** Forgets the deleted instances. */
    fun keepOnly(instanceIds: Set<String>) {
        val gone = mutableEnds.value.keys - instanceIds
        if (gone.isEmpty()) return
        store.edit { gone.forEach(::remove) }
        mutableEnds.value -= gone
        gone.forEach { onChange(it, null) }
    }
}
