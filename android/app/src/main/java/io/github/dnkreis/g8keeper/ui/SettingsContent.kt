package io.github.dnkreis.g8keeper.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import io.github.dnkreis.g8keeper.R
import io.github.dnkreis.g8keeper.vault.VaultData

private val RELOCK_MINUTES = listOf(0, 1, 5, 10, 30)
private val PROBE_TIMEOUTS_MS = listOf(1000, 3000, 5000, 10_000)

@Composable
fun SettingsContent(
    data: VaultData,
    message: String?,
    onBack: () -> Unit,
    onChange: ((VaultData) -> VaultData) -> Unit,
    onImport: () -> Unit,
    onAddTile: (() -> Unit)?,
    onErase: () -> Unit,
) {
    var confirmErase by remember { mutableStateOf(false) }
    TextButton(onClick = onBack) { Text(stringResource(R.string.back)) }
    Text(stringResource(R.string.settings), style = MaterialTheme.typography.headlineMedium)
    message?.let { Text(it, color = MaterialTheme.colorScheme.error) }

    Text(stringResource(R.string.relock_title), style = MaterialTheme.typography.titleMedium)
    for (minutes in RELOCK_MINUTES) {
        Choice(
            text = if (minutes == 0) stringResource(R.string.relock_leaving) else stringResource(R.string.relock_minutes, minutes),
            selected = data.relockMinutes == minutes,
        ) { onChange { it.copy(relockMinutes = minutes) } }
    }
    Text(stringResource(R.string.relock_note), style = MaterialTheme.typography.bodySmall)

    Text(stringResource(R.string.probe_timeout_title), style = MaterialTheme.typography.titleMedium)
    // The extension accepts any value: an imported one is listed too.
    for (timeout in (PROBE_TIMEOUTS_MS + data.probeTimeoutMs).distinct().sorted()) {
        Choice(
            text = stringResource(R.string.probe_timeout_value, (timeout / 1000.0).toString().removeSuffix(".0")),
            selected = data.probeTimeoutMs == timeout,
        ) { onChange { it.copy(probeTimeoutMs = timeout) } }
    }

    if (onAddTile != null) {
        OutlinedButton(onClick = onAddTile, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.add_tile)) }
    }
    OutlinedButton(onClick = onImport, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.import_button)) }
    TextButton(onClick = { confirmErase = true }) {
        Text(stringResource(R.string.erase), color = MaterialTheme.colorScheme.error)
    }
    if (confirmErase) {
        ConfirmDialog(stringResource(R.string.erase_confirm), stringResource(R.string.erase), onErase) { confirmErase = false }
    }
}

@Composable
private fun Choice(text: String, selected: Boolean, onSelect: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(selected, role = Role.RadioButton, onClick = onSelect),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null)
        Text(text, Modifier.weight(1f))
    }
}
