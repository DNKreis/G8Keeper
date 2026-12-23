package io.github.dnkreis.g8keeper

import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.SystemClock
import io.github.dnkreis.g8keeper.vault.PhoneKeyGuard
import io.github.dnkreis.g8keeper.vault.Vault
import kotlinx.coroutines.MainScope

class G8KeeperApp : Application() {
    lateinit var vault: Vault
        private set

    override fun onCreate() {
        super.onCreate()
        vault = Vault(
            // Never part of a backup, on top of the manifest's rules.
            file = noBackupFilesDir.resolve("vault.json"),
            guard = PhoneKeyGuard(),
            scope = MainScope(),
            // Keeps running while the phone sleeps.
            clock = SystemClock::elapsedRealtime,
        )
        val screenOff = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = vault.lock()
        }
        registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF))
    }
}
