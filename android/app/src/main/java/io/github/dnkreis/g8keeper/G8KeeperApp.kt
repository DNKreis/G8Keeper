package io.github.dnkreis.g8keeper

import android.app.Activity
import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.os.SystemClock
import io.github.dnkreis.g8keeper.knock.KnockFlow
import io.github.dnkreis.g8keeper.knock.PhoneConnector
import io.github.dnkreis.g8keeper.knock.ProbeBoard
import io.github.dnkreis.g8keeper.protocol.KnockClient
import io.github.dnkreis.g8keeper.protocol.probe
import io.github.dnkreis.g8keeper.vault.PhoneKeyGuard
import io.github.dnkreis.g8keeper.vault.Vault
import io.github.dnkreis.g8keeper.vault.VaultState
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch

class G8KeeperApp : Application() {
    lateinit var vault: Vault
        private set
    lateinit var probes: ProbeBoard
        private set

    override fun onCreate() {
        super.onCreate()
        val scope = MainScope()
        // Keeps running while the phone sleeps.
        val clock = SystemClock::elapsedRealtime
        // Never part of a backup, on top of the manifest's rules.
        vault = Vault(noBackupFilesDir.resolve("vault.json"), PhoneKeyGuard(), scope, clock)
        probes = ProbeBoard(scope, clock) { url, timeoutMs -> probe(url, timeoutMs) }
        scope.launch { vault.state.collect { if (it !is VaultState.Unlocked) probes.clear() } }

        val screenOff = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = vault.lock()
        }
        registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF))
        registerActivityLifecycleCallbacks(BackgroundWatcher(vault::onBackground))
    }

    fun newKnockFlow(probeTimeoutMs: Int) = KnockFlow(
        connector = PhoneConnector(this),
        clock = SystemClock::elapsedRealtime,
        knock = { connection, instance, onStep ->
            KnockClient(connection.dns, connection.socketFactory).knock(instance, onStep)
        },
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
