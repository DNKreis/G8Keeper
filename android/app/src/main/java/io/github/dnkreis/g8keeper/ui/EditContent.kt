package io.github.dnkreis.g8keeper.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.TextObfuscationMode
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.R
import io.github.dnkreis.g8keeper.validation.InstanceField
import io.github.dnkreis.g8keeper.validation.normalizeBaseUrl
import io.github.dnkreis.g8keeper.validation.parsePaths
import io.github.dnkreis.g8keeper.validation.validateInstance
import java.util.UUID

/** Same palette as the extension (`lib/colors.ts`). */
private val PALETTE = listOf(
    "#2563eb" to "Blue",
    "#0891b2" to "Cyan",
    "#0d9488" to "Teal",
    "#16a34a" to "Green",
    "#ca8a04" to "Mustard",
    "#ea580c" to "Orange",
    "#dc2626" to "Red",
    "#db2777" to "Pink",
    "#7c3aed" to "Purple",
    "#64748b" to "Slate",
)

private const val MAX_SEGMENTS = 5
private const val DEFAULT_DELAY_MS = 500

/**
 * What is typed stays in memory only (`remember`, not `rememberSaveable`):
 * Android would otherwise write the segments to disk with the saved state.
 */
@Composable
fun EditContent(
    initial: Instance?,
    others: List<Instance>,
    message: String?,
    onCancel: () -> Unit,
    onSave: (Instance) -> Unit,
) {
    val id = remember { initial?.id ?: UUID.randomUUID().toString() }
    val name = remember { TextFieldState(initial?.name.orEmpty()) }
    var color by remember { mutableStateOf(initial?.color?.lowercase() ?: PALETTE[others.size % PALETTE.size].first) }
    val baseUrl = remember { TextFieldState(initial?.baseUrl ?: "https://") }
    val segments = remember { List(MAX_SEGMENTS) { TextFieldState(initial?.paths?.getOrNull(it).orEmpty()) } }
    val delayMs = remember { TextFieldState((initial?.delayMs ?: DEFAULT_DELAY_MS).toString()) }
    val probeUrl = remember { TextFieldState(initial?.probeUrl.orEmpty()) }
    var visible by remember { mutableStateOf(false) }
    var errors by remember { mutableStateOf<Map<InstanceField, String>>(emptyMap()) }

    fun save() {
        val url = baseUrl.text.toString().trim()
        val instance = Instance(
            id = id,
            name = name.text.toString().trim(),
            color = color,
            baseUrl = normalizeBaseUrl(url) ?: url,
            // A whole SEQUENCE_PATHS value may have been pasted into one field.
            paths = segments.flatMap { parsePaths(it.text.toString()) },
            delayMs = delayMs.text.toString().trim().toIntOrNull() ?: -1,
            probeUrl = probeUrl.text.toString().trim(),
        )
        errors = validateInstance(instance, others).errors
        if (errors.isEmpty()) onSave(instance)
    }

    Text(
        stringResource(if (initial == null) R.string.new_instance else R.string.edit_instance),
        style = MaterialTheme.typography.headlineMedium,
    )
    Field(name, R.string.field_name, errors[InstanceField.NAME])

    Text(stringResource(R.string.field_color), style = MaterialTheme.typography.labelLarge)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        // A colour typed in the extension may not be in the palette.
        val own = initial?.color?.lowercase()?.takeIf { hex -> PALETTE.none { it.first == hex } }
        for ((hex, label) in PALETTE + listOfNotNull(own?.let { it to it })) {
            ColorChip(hex, label, selected = hex == color) { color = hex }
        }
    }

    Field(baseUrl, R.string.field_base_url, errors[InstanceField.BASE_URL], R.string.field_base_url_hint, KeyboardType.Uri)

    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text(stringResource(R.string.field_segments), Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
        TextButton(onClick = { visible = !visible }) {
            Text(stringResource(if (visible) R.string.hide_segments else R.string.show_segments))
        }
    }
    segments.forEachIndexed { index, segment ->
        OutlinedSecureTextField(
            state = segment,
            modifier = Modifier.fillMaxWidth(),
            label = { Text(stringResource(if (index < 3) R.string.field_segment else R.string.field_segment_optional, index + 1)) },
            isError = InstanceField.PATHS in errors,
            textObfuscationMode = if (visible) TextObfuscationMode.Visible else TextObfuscationMode.Hidden,
        )
    }
    errors[InstanceField.PATHS]?.let { Text(it, color = MaterialTheme.colorScheme.error) }

    Field(delayMs, R.string.field_delay, errors[InstanceField.DELAY_MS], keyboard = KeyboardType.Number)
    Field(probeUrl, R.string.field_probe_url, errors[InstanceField.PROBE_URL], R.string.field_probe_url_hint, KeyboardType.Uri)

    message?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onClick = ::save) { Text(stringResource(R.string.save)) }
        TextButton(onClick = onCancel) { Text(stringResource(R.string.cancel)) }
    }
}

@Composable
private fun Field(
    state: TextFieldState,
    label: Int,
    error: String?,
    hint: Int? = null,
    keyboard: KeyboardType = KeyboardType.Text,
) {
    val support = error ?: hint?.let { stringResource(it) }
    OutlinedTextField(
        state = state,
        modifier = Modifier.fillMaxWidth(),
        label = { Text(stringResource(label)) },
        supportingText = support?.let { { Text(it) } },
        isError = error != null,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard),
        lineLimits = TextFieldLineLimits.SingleLine,
    )
}

@Composable
private fun ColorChip(hex: String, label: String, selected: Boolean, onClick: () -> Unit) {
    val ring = if (selected) MaterialTheme.colorScheme.onBackground else MaterialTheme.colorScheme.background
    Box(
        modifier = Modifier
            .size(48.dp)
            .clip(CircleShape)
            .selectable(selected, role = Role.RadioButton, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(34.dp).background(parseColor(hex), CircleShape).border(3.dp, ring, CircleShape))
    }
}
