package io.github.dnkreis.g8keeper.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.R
import io.github.dnkreis.g8keeper.knock.KnockUi
import io.github.dnkreis.g8keeper.knock.Phase

/** Content of the sequence window. `instance` is `null` until the vault is unlocked. */
@Composable
fun KnockContent(
    instance: Instance?,
    ui: KnockUi,
    clock: () -> Long,
    onChoose: (String) -> Unit,
    onRetry: () -> Unit,
    onClose: () -> Unit,
) {
    Surface(Modifier.fillMaxWidth(), RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(
            modifier = Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (instance != null) Dot(parseColor(instance.color), size = 14)
                Text(instance?.name ?: stringResource(R.string.app_name), style = MaterialTheme.typography.titleLarge)
            }
            if (ui.vpn) Text(stringResource(R.string.vpn_warning), style = MaterialTheme.typography.bodySmall)

            when (val phase = ui.phase) {
                Phase.Starting -> Text(stringResource(R.string.starting))

                is Phase.Running -> {
                    Text(stringResource(R.string.knocking, phase.step, phase.total))
                    LinearProgressIndicator(progress = { phase.step.toFloat() / phase.total }, modifier = Modifier.fillMaxWidth())
                }

                is Phase.Choosing -> {
                    Text(stringResource(R.string.granted), color = UpColor)
                    val left = ((phase.expiresAt - ticking(clock) + 999) / 1000).coerceAtLeast(0).toInt()
                    Text(stringResource(R.string.choose_duration, left))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (duration in phase.durations) {
                            Button(onClick = { onChoose(duration) }, enabled = !phase.sending) { Text(duration) }
                        }
                    }
                    phase.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                }

                is Phase.Finished -> {
                    Text(stringResource(R.string.granted), color = UpColor)
                    phase.note?.let { Text(it) }
                    Text(
                        phase.duration?.let { stringResource(R.string.duration_confirmed, it) }
                            ?: stringResource(R.string.duration_default),
                    )
                }

                is Phase.Failed -> Text(phase.message, color = MaterialTheme.colorScheme.error)
            }

            if (ui.probing || ui.probe != null) ProbeLine(ui.probe.takeUnless { ui.probing }, clock)

            Row(Modifier.fillMaxWidth(), Arrangement.End) {
                if (ui.phase is Phase.Failed && instance != null) {
                    TextButton(onClick = onRetry) { Text(stringResource(R.string.retry)) }
                }
                val over = ui.phase is Phase.Finished || ui.phase is Phase.Failed || ui.phase is Phase.Choosing
                TextButton(onClick = onClose) { Text(stringResource(if (over) R.string.close else R.string.cancel)) }
            }
        }
    }
}
