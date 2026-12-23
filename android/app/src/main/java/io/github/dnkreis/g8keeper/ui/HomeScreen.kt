package io.github.dnkreis.g8keeper.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.dnkreis.g8keeper.BuildConfig
import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.R
import io.github.dnkreis.g8keeper.knock.AccessBoard
import io.github.dnkreis.g8keeper.knock.ProbeBoard
import io.github.dnkreis.g8keeper.knock.ProbeStatus
import io.github.dnkreis.g8keeper.transfer.mergeInstances
import io.github.dnkreis.g8keeper.vault.Authenticator
import io.github.dnkreis.g8keeper.vault.Vault
import io.github.dnkreis.g8keeper.vault.VaultData
import io.github.dnkreis.g8keeper.vault.VaultResult
import io.github.dnkreis.g8keeper.vault.VaultState
import kotlinx.coroutines.launch

private const val HOME = ""
private const val SETTINGS = "settings"
private const val NEW = "new"
private const val EDIT = "edit:"

/** The main window: list, edition, settings and import. */
@Composable
fun MainScreen(
    vault: Vault,
    probes: ProbeBoard,
    access: AccessBoard,
    authenticator: Authenticator,
    hasScreenLock: () -> Boolean,
    onKnock: (Instance) -> Unit,
    onPin: (Instance) -> Boolean,
    onAddTile: (() -> Unit)?,
) {
    val state by vault.state.collectAsState()
    val scope = rememberCoroutineScope()
    val resources = LocalResources.current
    var screen by rememberSaveable { mutableStateOf(HOME) }
    var message by rememberSaveable { mutableStateOf<String?>(null) }
    var unreadable by rememberSaveable { mutableStateOf(false) }
    var importUri by rememberSaveable { mutableStateOf<Uri?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { importUri = it }
    val data = (state as? VaultState.Unlocked)?.data

    fun show(result: VaultResult, done: String? = null) {
        unreadable = result == VaultResult.Unreadable
        message = when (result) {
            VaultResult.Done -> done
            VaultResult.Cancelled -> null
            is VaultResult.Refused -> result.message
            VaultResult.Unreadable -> resources.getString(R.string.unreadable)
        }
    }

    fun update(done: String? = null, transform: (VaultData) -> VaultData) {
        message = null
        scope.launch {
            val result = vault.update(authenticator, transform)
            if (result == VaultResult.Done && screen != SETTINGS) screen = HOME
            show(result, done)
        }
    }

    /** Without a screen lock, nothing could protect a first configuration. */
    fun ifProtected(action: () -> Unit) {
        message = null
        if (hasScreenLock()) action() else message = resources.getString(R.string.no_screen_lock)
    }

    // Locked: what was being edited holds secrets, it is dropped.
    LaunchedEffect(state) { if (state == VaultState.Locked) screen = HOME }
    LaunchedEffect(data?.instances, data?.probeTimeoutMs) { data?.let(probes::refresh) }
    BackHandler(enabled = screen != HOME) { screen = HOME }

    G8Theme {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Column(
                modifier = Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                val edited = data?.instances?.find { screen == EDIT + it.id }
                when {
                    state == VaultState.Locked -> LockedContent(
                        message = message,
                        canErase = unreadable,
                        onUnlock = {
                            message = null
                            scope.launch { show(vault.unlock(authenticator)) }
                        },
                        onErase = {
                            message = null
                            unreadable = false
                            vault.erase()
                        },
                    )

                    screen == NEW || edited != null -> EditContent(
                        initial = edited,
                        others = data?.instances.orEmpty(),
                        message = message,
                        onCancel = { screen = HOME },
                        onSave = { saved ->
                            update { current ->
                                val known = current.instances.any { it.id == saved.id }
                                current.copy(
                                    instances = if (known) current.instances.map { if (it.id == saved.id) saved else it } else current.instances + saved,
                                )
                            }
                        },
                    )

                    screen == SETTINGS && data != null -> SettingsContent(
                        data = data,
                        message = message,
                        onBack = { screen = HOME },
                        onChange = { changed -> update { changed(it) } },
                        onImport = { picker.launch(arrayOf("*/*")) },
                        onAddTile = onAddTile,
                        onErase = {
                            screen = HOME
                            vault.erase()
                        },
                    )

                    else -> {
                        val statuses by probes.statuses.collectAsState()
                        val accessEnds by access.ends.collectAsState()
                        HomeContent(
                            instances = data?.instances.orEmpty(),
                            statuses = statuses,
                            tileInstance = data?.tileInstance?.takeIf { data.instances.size > 1 },
                            clock = probes.clock,
                            accessEnds = accessEnds,
                            accessClock = access.clock,
                            message = message,
                            unlocked = data != null,
                            onProbe = { data?.let(probes::refresh) },
                            onSettings = {
                                message = null
                                screen = SETTINGS
                            },
                            onLock = {
                                message = null
                                vault.lock()
                            },
                            onKnock = {
                                message = null
                                onKnock(it)
                            },
                            onEdit = {
                                message = null
                                screen = EDIT + it.id
                            },
                            onPin = { message = if (onPin(it)) null else resources.getString(R.string.pin_unsupported) },
                            onUseForTile = { chosen -> update { it.copy(tileInstanceId = chosen.id) } },
                            onDelete = { deleted -> update { it.copy(instances = it.instances - deleted) } },
                            onImport = { ifProtected { picker.launch(arrayOf("*/*")) } },
                            onAdd = { ifProtected { screen = NEW } },
                        )
                    }
                }
            }
        }

        importUri?.let { uri ->
            ImportDialog(
                uri = uri,
                canMerge = state != VaultState.Missing,
                onDismiss = { importUri = null },
                onImport = { result, replace ->
                    importUri = null
                    screen = HOME
                    update(done = resources.getString(R.string.import_reminder)) { current ->
                        current.copy(
                            instances = mergeInstances(current.instances, result.instances, replace),
                            probeTimeoutMs = if (replace) result.probeTimeoutMs else current.probeTimeoutMs,
                        )
                    }
                },
            )
        }
    }
}

@Composable
private fun LockedContent(message: String?, canErase: Boolean, onUnlock: () -> Unit, onErase: () -> Unit) {
    var confirmErase by remember { mutableStateOf(false) }
    Text(stringResource(R.string.app_name), style = MaterialTheme.typography.headlineMedium)
    Column(
        modifier = Modifier.fillMaxWidth().padding(top = 96.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(stringResource(R.string.locked), style = MaterialTheme.typography.titleLarge)
        Button(onClick = onUnlock) { Text(stringResource(R.string.unlock)) }
        message?.let { Text(it, textAlign = TextAlign.Center) }
        // Only once Android has destroyed the key: nothing is left to unlock.
        if (canErase) TextButton(onClick = { confirmErase = true }) { Text(stringResource(R.string.erase)) }
    }
    if (confirmErase) {
        ConfirmDialog(stringResource(R.string.erase_confirm), stringResource(R.string.erase), onErase) { confirmErase = false }
    }
}

@Composable
fun HomeContent(
    instances: List<Instance>,
    statuses: Map<String, ProbeStatus>,
    /** `null` when there is no choice to make. */
    tileInstance: Instance?,
    clock: () -> Long,
    accessEnds: Map<String, Long>,
    /** Time of day, unlike `clock`. */
    accessClock: () -> Long,
    message: String?,
    unlocked: Boolean,
    onProbe: () -> Unit,
    onSettings: () -> Unit,
    onLock: () -> Unit,
    onKnock: (Instance) -> Unit,
    onEdit: (Instance) -> Unit,
    onPin: (Instance) -> Unit,
    onUseForTile: (Instance) -> Unit,
    onDelete: (Instance) -> Unit,
    onImport: () -> Unit,
    onAdd: () -> Unit,
) {
    Text(stringResource(R.string.app_name), style = MaterialTheme.typography.headlineMedium)
    if (unlocked) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            if (instances.any { it.probeUrl.isNotBlank() }) TextButton(onClick = onProbe) { Text(stringResource(R.string.probe_now)) }
            TextButton(onClick = onSettings) { Text(stringResource(R.string.settings)) }
            TextButton(onClick = onLock) { Text(stringResource(R.string.lock)) }
        }
    }
    message?.let { Text(it) }
    for (instance in instances) {
        InstanceCard(
            instance = instance,
            status = statuses[instance.id],
            clock = clock,
            accessEnd = accessEnds[instance.id],
            accessClock = accessClock,
            onKnock = { onKnock(instance) },
            isTile = instance.id == tileInstance?.id,
            onEdit = { onEdit(instance) },
            onPin = { onPin(instance) },
            onUseForTile = if (tileInstance == null || instance.id == tileInstance.id) null else ({ onUseForTile(instance) }),
            onDelete = { onDelete(instance) },
        )
    }
    if (instances.isEmpty()) {
        Text(stringResource(R.string.no_instance), Modifier.padding(vertical = 24.dp))
        Button(onClick = onImport, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.import_button)) }
    }
    OutlinedButton(onClick = onAdd, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.add_button)) }
    Text(
        stringResource(R.string.version, BuildConfig.VERSION_NAME),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun InstanceCard(
    instance: Instance,
    status: ProbeStatus?,
    clock: () -> Long,
    accessEnd: Long?,
    accessClock: () -> Long,
    onKnock: () -> Unit,
    isTile: Boolean,
    onEdit: () -> Unit,
    onPin: () -> Unit,
    onUseForTile: (() -> Unit)?,
    onDelete: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    Card(Modifier.fillMaxWidth()) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(6.dp).fillMaxHeight().background(parseColor(instance.color)))
            Column(Modifier.weight(1f).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(instance.name, style = MaterialTheme.typography.titleMedium)
                if (instance.probeUrl.isBlank()) {
                    Text(stringResource(R.string.no_probe), style = MaterialTheme.typography.bodySmall)
                } else {
                    ProbeLine(status, clock)
                }
                accessEnd?.let { AccessLine(it, accessClock) }
                if (isTile) {
                    Text(
                        stringResource(R.string.tile_instance),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Button(onClick = onKnock) { Text(stringResource(R.string.knock)) }
                    Box {
                        TextButton(onClick = { menu = true }) { Text(stringResource(R.string.more)) }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            @Composable
                            fun item(label: Int, action: () -> Unit) = DropdownMenuItem(
                                text = { Text(stringResource(label)) },
                                onClick = {
                                    menu = false
                                    action()
                                },
                            )
                            item(R.string.edit, onEdit)
                            item(R.string.pin, onPin)
                            onUseForTile?.let { item(R.string.use_for_tile, it) }
                            item(R.string.delete) { confirmDelete = true }
                        }
                    }
                }
            }
        }
    }
    if (confirmDelete) {
        ConfirmDialog(
            text = stringResource(R.string.delete_confirm, instance.name),
            action = stringResource(R.string.delete),
            onConfirm = onDelete,
            onDismiss = { confirmDelete = false },
        )
    }
}
