package io.github.dnkreis.g8keeper.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.dnkreis.g8keeper.R
import io.github.dnkreis.g8keeper.knock.ENDING_SOON_MS
import io.github.dnkreis.g8keeper.knock.ProbeStatus
import io.github.dnkreis.g8keeper.protocol.ProbeResult
import kotlinx.coroutines.delay

/** `clock()`, read again every second while displayed. */
@Composable
fun ticking(clock: () -> Long): Long {
    val now by produceState(clock()) {
        while (true) {
            delay(1000)
            value = clock()
        }
    }
    return now
}

@Composable
fun ProbeLine(status: ProbeStatus?, clock: () -> Long) {
    val (color, text) = when (val result = status?.result) {
        null -> MaterialTheme.colorScheme.outline to stringResource(R.string.probing)
        ProbeResult.Up -> UpColor to stringResource(R.string.reachable, ago(status.at, clock))
        is ProbeResult.Down -> MaterialTheme.colorScheme.error to
            stringResource(R.string.unreachable, result.detail, ago(status.at, clock))
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Dot(color)
        Text(text, style = MaterialTheme.typography.bodySmall)
    }
}

/** When the access granted by the last sequence ends (`end`: same clock as `clock`). */
@Composable
fun AccessLine(end: Long, clock: () -> Long) {
    val left = end - ticking(clock)
    val (color, text) = when {
        left <= 0 -> MaterialTheme.colorScheme.onSurfaceVariant to stringResource(R.string.access_ended, ago(end, clock))
        left <= ENDING_SOON_MS -> WarningColor to stringResource(R.string.access_ends, remaining(left))
        else -> MaterialTheme.colorScheme.onSurface to stringResource(R.string.access_ends, remaining(left))
    }
    Text(text, style = MaterialTheme.typography.bodySmall, color = color)
}

/** Time left, rounded up: `5 h 12 min`, `8 min`. */
@Composable
private fun remaining(ms: Long): String {
    val total = ((ms + 59_999) / 60_000).toInt()
    val hours = total / 60
    val minutes = total % 60
    return when {
        hours == 0 -> stringResource(R.string.left_minutes, minutes)
        minutes == 0 -> stringResource(R.string.left_hours, hours)
        else -> stringResource(R.string.left_hours_minutes, hours, minutes)
    }
}

@Composable
private fun ago(at: Long, clock: () -> Long): String {
    val minutes = ((ticking(clock) - at) / 60_000).toInt()
    return when {
        minutes < 1 -> stringResource(R.string.just_now)
        minutes < 60 -> stringResource(R.string.minutes_ago, minutes)
        else -> stringResource(R.string.hours_ago, minutes / 60)
    }
}
