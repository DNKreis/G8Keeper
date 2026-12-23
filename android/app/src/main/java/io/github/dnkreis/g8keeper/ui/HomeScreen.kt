package io.github.dnkreis.g8keeper.ui

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.dnkreis.g8keeper.BuildConfig
import io.github.dnkreis.g8keeper.R
import io.github.dnkreis.g8keeper.transfer.ImportException
import io.github.dnkreis.g8keeper.transfer.importConfig
import io.github.dnkreis.g8keeper.vault.Authenticator
import io.github.dnkreis.g8keeper.vault.Vault
import io.github.dnkreis.g8keeper.vault.VaultData
import io.github.dnkreis.g8keeper.vault.VaultResult
import io.github.dnkreis.g8keeper.vault.VaultState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException

/** Same limit as the extension. */
private const val MAX_IMPORT_BYTES = 1_000_000

/**
 * Minimal screen (step 3 of docs/android-plan.md): first import, unlock,
 * lock, erase. The instance cards and the sequence come with step 4.
 */
@Composable
fun HomeScreen(vault: Vault, authenticator: Authenticator, hasScreenLock: () -> Boolean) {
    val state by vault.state.collectAsState()
    val scope = rememberCoroutineScope()
    val resources = LocalResources.current
    var message by rememberSaveable { mutableStateOf<String?>(null) }
    var importUri by rememberSaveable { mutableStateOf<Uri?>(null) }
    var confirmErase by rememberSaveable { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { importUri = it }

    fun show(result: VaultResult, done: String?) {
        message = when (result) {
            VaultResult.Done -> done
            VaultResult.Cancelled -> null
            is VaultResult.Refused -> result.message
            VaultResult.Unreadable -> resources.getString(R.string.unreadable)
        }
    }

    MaterialTheme(colorScheme = darkColorScheme()) {
        Surface(Modifier.fillMaxSize(), color = colorResource(R.color.background), contentColor = Color(0xFFE2E8F0)) {
            Column(
                modifier = Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
            ) {
                Text(stringResource(R.string.app_name), style = MaterialTheme.typography.headlineMedium)
                when (val current = state) {
                    VaultState.Missing -> {
                        Text(stringResource(R.string.no_instance))
                        Button(onClick = {
                            message = null
                            if (hasScreenLock()) picker.launch(arrayOf("*/*")) else message = resources.getString(R.string.no_screen_lock)
                        }) { Text(stringResource(R.string.import_button)) }
                    }

                    VaultState.Locked -> {
                        Text(stringResource(R.string.locked))
                        Button(onClick = {
                            message = null
                            scope.launch { show(vault.unlock(authenticator), done = null) }
                        }) { Text(stringResource(R.string.unlock)) }
                        TextButton(onClick = { confirmErase = true }) { Text(stringResource(R.string.erase)) }
                    }

                    is VaultState.Unlocked -> {
                        current.data.instances.forEach { instance ->
                            Card(Modifier.fillMaxWidth()) {
                                Column(Modifier.padding(16.dp)) {
                                    Text(instance.name, style = MaterialTheme.typography.titleMedium)
                                    Text(instance.baseUrl, style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                        Button(onClick = {
                            message = null
                            vault.lock()
                        }) { Text(stringResource(R.string.lock)) }
                        TextButton(onClick = { confirmErase = true }) { Text(stringResource(R.string.erase)) }
                    }
                }
                message?.let { Text(it, textAlign = TextAlign.Center) }
                Text(stringResource(R.string.version, BuildConfig.VERSION_NAME), style = MaterialTheme.typography.bodySmall)
            }
        }

        importUri?.let { uri ->
            ImportDialog(
                uri = uri,
                onDismiss = { importUri = null },
                onImported = { data, notes ->
                    importUri = null
                    scope.launch {
                        val done = (notes + resources.getString(R.string.import_reminder)).joinToString("\n")
                        show(vault.create(data, authenticator), done)
                    }
                },
            )
        }

        if (confirmErase) {
            AlertDialog(
                onDismissRequest = { confirmErase = false },
                text = { Text(stringResource(R.string.erase_confirm)) },
                confirmButton = {
                    TextButton(onClick = {
                        confirmErase = false
                        message = null
                        vault.erase()
                    }) { Text(stringResource(R.string.erase)) }
                },
                dismissButton = { TextButton(onClick = { confirmErase = false }) { Text(stringResource(R.string.cancel)) } },
            )
        }
    }
}

@Composable
private fun ImportDialog(uri: Uri, onDismiss: () -> Unit, onImported: (VaultData, notes: List<String>) -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    // Not saved across a process restart: a password must not reach the disk.
    val password = remember { TextFieldState() }
    var error by remember { mutableStateOf<String?>(null) }
    var working by remember { mutableStateOf(false) }

    fun read() {
        working = true
        error = null
        scope.launch {
            try {
                val text = readText(context, uri)
                if (text == null) {
                    error = resources.getString(R.string.import_unreadable)
                    return@launch
                }
                val result = importConfig(text, password.text.toString())
                val notes = result.rejected.map { resources.getString(R.string.import_rejected, it.name, it.reason) }
                if (result.instances.isEmpty()) {
                    error = (listOf(resources.getString(R.string.import_nothing)) + notes).joinToString("\n")
                } else {
                    onImported(VaultData(result.instances, result.probeTimeoutMs), notes)
                }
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
