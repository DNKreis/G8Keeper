package io.github.dnkreis.g8keeper

import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import io.github.dnkreis.g8keeper.tile.KnockTileService
import io.github.dnkreis.g8keeper.ui.MainScreen
import io.github.dnkreis.g8keeper.vault.PhoneAuthenticator
import io.github.dnkreis.g8keeper.vault.canAuthenticate

class MainActivity : ComponentActivity() {
    private val app: G8KeeperApp get() = application as G8KeeperApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Hidden from screenshots, screen sharing and the recent apps.
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val transparent = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = transparent, navigationBarStyle = transparent)
        val authenticator = PhoneAuthenticator(this)
        setContent {
            MainScreen(
                vault = app.vault,
                probes = app.probes,
                access = app.access,
                authenticator = authenticator,
                hasScreenLock = { canAuthenticate(this) },
                onKnock = { startActivity(KnockActivity.intent(this, it.id)) },
                onPin = app.shortcuts::pin,
                onAddTile = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    { KnockTileService.requestAdd(this) }
                } else {
                    null
                },
            )
        }
    }

    /** Back from another app or from the sequence window. */
    override fun onResume() {
        super.onResume()
        app.vault.data()?.let(app.probes::refresh)
    }
}
