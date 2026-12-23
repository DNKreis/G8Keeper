package io.github.dnkreis.g8keeper.ui

import android.content.Context
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.dnkreis.g8keeper.R
import io.github.dnkreis.g8keeper.transfer.ImportException
import io.github.dnkreis.g8keeper.transfer.ImportResult
import io.github.dnkreis.g8keeper.transfer.importConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException

/** Same limit as the extension. */
private const val MAX_IMPORT_BYTES = 1_000_000

/** Asks for the file's password, then shows what it holds before keeping it. */
@Composable
fun ImportDialog(uri: Uri, canMerge: Boolean, onDismiss: () -> Unit, onImport: (ImportResult, replace: Boolean) -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    // Not saved across a process restart: a password must not reach the disk.
    val password = remember { TextFieldState() }
    var error by remember { mutableStateOf<String?>(null) }
    var working by remember { mutableStateOf(false) }
    var found by remember { mutableStateOf<ImportResult?>(null) }

    found?.let {
        ImportPreview(it, canMerge, onDismiss, onImport)
        return
    }

    fun read() {
        working = true
        error = null
        scope.launch {
            try {
                val text = readText(context, uri)
                if (text == null) error = resources.getString(R.string.import_unreadable) else found = importConfig(text, password.text.toString())
            } catch (e: ImportException) {
                error = e.message
            } finally {
                working = false
            }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.import_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.import_hint))
                OutlinedSecureTextField(password, enabled = !working, isError = error != null)
                if (working) LinearProgressIndicator(Modifier.fillMaxWidth())
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            TextButton(onClick = ::read, enabled = !working && password.text.isNotEmpty()) {
                Text(stringResource(R.string.import_confirm))
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}

@Composable
fun ImportPreview(result: ImportResult, canMerge: Boolean, onDismiss: () -> Unit, onImport: (ImportResult, replace: Boolean) -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.import_button)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    if (result.instances.isEmpty()) stringResource(R.string.import_nothing)
                    else stringResource(R.string.import_preview, result.instances.joinToString { it.name }),
                )
                for (rejected in result.rejected) {
                    Text(
                        stringResource(R.string.import_rejected, rejected.name, rejected.reason),
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        },
        confirmButton = {
            if (result.instances.isNotEmpty()) {
                if (canMerge) {
                    TextButton(onClick = { onImport(result, true) }) {
                        Text(stringResource(R.string.import_replace), color = MaterialTheme.colorScheme.error)
                    }
                }
                TextButton(onClick = { onImport(result, !canMerge) }) { Text(stringResource(R.string.import_add)) }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}

/** The file's text, or `null` if it cannot be read or is too large to be an export. */
private suspend fun readText(context: Context, uri: Uri): String? = withContext(Dispatchers.IO) {
    try {
        context.contentResolver.openInputStream(uri)?.use { stream ->
            val buffer = ByteArray(MAX_IMPORT_BYTES + 1)
            var size = 0
            while (size < buffer.size) {
                val read = stream.read(buffer, size, buffer.size - size)
                if (read < 0) break
                size += read
            }
            if (size > MAX_IMPORT_BYTES) null else buffer.decodeToString(0, size)
        }
    } catch (_: IOException) {
        null
    } catch (_: SecurityException) {
        null
    }
}
