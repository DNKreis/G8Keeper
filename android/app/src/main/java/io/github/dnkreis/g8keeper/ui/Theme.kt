package io.github.dnkreis.g8keeper.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.dnkreis.g8keeper.R

/** Same colours as the server's success page. */
private val colors = darkColorScheme(
    primary = Color(0xFF60A5FA),
    onPrimary = Color(0xFF0F172A),
    background = Color(0xFF0F172A),
    onBackground = Color(0xFFE2E8F0),
    surface = Color(0xFF0F172A),
    onSurface = Color(0xFFE2E8F0),
    onSurfaceVariant = Color(0xFF94A3B8),
    surfaceContainerHighest = Color(0xFF1E293B),
    surfaceContainerHigh = Color(0xFF1E293B),
    surfaceContainer = Color(0xFF1E293B),
    outline = Color(0xFF475569),
    outlineVariant = Color(0xFF334155),
    secondaryContainer = Color(0xFF334155),
    error = Color(0xFFF87171),
)

val UpColor = Color(0xFF4ADE80)
val WarningColor = Color(0xFFFBBF24)

@Composable
fun G8Theme(content: @Composable () -> Unit) = MaterialTheme(colorScheme = colors, content = content)

/** The instances' colours are validated (`#rrggbb`) before being stored. */
fun parseColor(hex: String): Color = Color(0xFF000000 or hex.removePrefix("#").toLong(16))

@Composable
fun Dot(color: Color, size: Int = 10) = Box(Modifier.size(size.dp).background(color, CircleShape))

@Composable
fun ConfirmDialog(text: String, action: String, onConfirm: () -> Unit, onDismiss: () -> Unit) = AlertDialog(
    onDismissRequest = onDismiss,
    text = { Text(text) },
    confirmButton = {
        TextButton(onClick = {
            onDismiss()
            onConfirm()
        }) { Text(action, color = MaterialTheme.colorScheme.error) }
    },
    dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
)
