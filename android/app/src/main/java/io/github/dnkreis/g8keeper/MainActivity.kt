package io.github.dnkreis.g8keeper

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import io.github.dnkreis.g8keeper.ui.HomeScreen
import io.github.dnkreis.g8keeper.vault.PhoneAuthenticator
import io.github.dnkreis.g8keeper.vault.Vault
import io.github.dnkreis.g8keeper.vault.canAuthenticate

class MainActivity : ComponentActivity() {
    private val vault: Vault get() = (application as G8KeeperApp).vault

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Hidden from screenshots, screen sharing and the recent apps.
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val transparent = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = transparent, navigationBarStyle = transparent)
        val authenticator = PhoneAuthenticator(this)
        setContent { HomeScreen(vault, authenticator, hasScreenLock = { canAuthenticate(this) }) }
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) vault.onBackground()
    }
}
