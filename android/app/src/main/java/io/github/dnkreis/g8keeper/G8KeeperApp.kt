package io.github.dnkreis.g8keeper

import android.app.Activity
import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.os.SystemClock
import io.github.dnkreis.g8keeper.knock.AccessBoard
import io.github.dnkreis.g8keeper.knock.KnockFlow
import io.github.dnkreis.g8keeper.knock.PhoneConnector
import io.github.dnkreis.g8keeper.knock.ProbeBoard
import io.github.dnkreis.g8keeper.protocol.KnockClient
import io.github.dnkreis.g8keeper.protocol.probe
import io.github.dnkreis.g8keeper.reminder.Reminders
import io.github.dnkreis.g8keeper.shortcut.Shortcuts
import io.github.dnkreis.g8keeper.vault.KeyGuard
import io.github.dnkreis.g8keeper.vault.PhoneKeyGuard
import io.github.dnkreis.g8keeper.vault.Vault
import io.github.dnkreis.g8keeper.vault.VaultState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.launch

/** Open for the tests: a simulated phone has no Keystore. */
open class G8KeeperApp : Application() {
    lateinit var vault: Vault
        private set
    lateinit var probes: ProbeBoard
        private set
    lateinit var access: AccessBoard
        private set
    lateinit var reminders: Reminders
        private set
    lateinit var shortcuts: Shortcuts
        private set

    override fun onCreate() {
        super.onCreate()
        val scope = MainScope()
        // Keeps running while the phone sleeps.
        val clock = SystemClock::elapsedRealtime
        // Never part of a backup, on top of the manifest's rules.
        vault = Vault(noBackupFilesDir.resolve("vault.json"), newKeyGuard(), scope, clock)
        probes = ProbeBoard(scope, clock) { url, timeoutMs -> probe(url, timeoutMs) }
        reminders = Reminders(this, System::currentTimeMillis)
        access = AccessBoard(getSharedPreferences("access", MODE_PRIVATE), System::currentTimeMillis, reminders::set)
        shortcuts = Shortcuts(this)
        scope.launch { vault.state.collect { if (it !is VaultState.Unlocked) probes.clear() } }
        scope.launch {
            vault.state.collect {
                when (it) {
                    VaultState.Missing -> access.keepOnly(emptySet())
                    VaultState.Locked -> Unit
                    is VaultState.Unlocked -> access.keepOnly(it.data.instances.map(Instance::id).toSet())
                }
            }
        }
        scope.launch(Dispatchers.Default) {
            vault.state.mapNotNull {
                when (it) {
                    VaultState.Missing -> emptyList()
                    // The names are unknown: the shortcuts stay as they are.
                    VaultState.Locked -> null
                    is VaultState.Unlocked -> it.data.instances
                }
            }.distinctUntilChanged().collect(shortcuts::sync)
        }

        val screenOff = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = vault.lock()
        }
        registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF))
        registerActivityLifecycleCallbacks(BackgroundWatcher(vault::onBackground))
    }

    protected open fun newKeyGuard(): KeyGuard = PhoneKeyGuard()

    open fun newKnockFlow(probeTimeoutMs: Int) = KnockFlow(
        connector = PhoneConnector(this),
        clock = SystemClock::elapsedRealtime,
        knock = { connection, instance, onStep ->
            KnockClient(connection.dns, connection.socketFactory).knock(instance, onStep)
        },
        onAccess = { instance, durationMs -> access.granted(instance.id, durationMs) },
        probe = { probes.check(it, probeTimeoutMs) },
    )
}

/** Calls `onBackground` when no window of the app is left on screen. */
private class BackgroundWatcher(private val onBackground: () -> Unit) : Application.ActivityLifecycleCallbacks {
    private var started = 0

    override fun onActivityStarted(activity: Activity) {
        started++
    }

    override fun onActivityStopped(activity: Activity) {
        started--
        if (started == 0 && !activity.isChangingConfigurations) onBackground()
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit

    override fun onActivityResumed(activity: Activity) = Unit

    override fun onActivityPaused(activity: Activity) = Unit

    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit

    override fun onActivityDestroyed(activity: Activity) = Unit
}
