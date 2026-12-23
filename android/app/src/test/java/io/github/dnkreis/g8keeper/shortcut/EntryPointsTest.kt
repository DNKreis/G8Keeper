package io.github.dnkreis.g8keeper.shortcut

import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import io.github.dnkreis.g8keeper.G8KeeperApp
import io.github.dnkreis.g8keeper.KnockActivity
import io.github.dnkreis.g8keeper.R
import io.github.dnkreis.g8keeper.instance
import io.github.dnkreis.g8keeper.knock.Connection
import io.github.dnkreis.g8keeper.knock.KnockFlow
import io.github.dnkreis.g8keeper.protocol.KnockResult
import io.github.dnkreis.g8keeper.vault.AuthResult
import io.github.dnkreis.g8keeper.vault.FakeGuard
import io.github.dnkreis.g8keeper.vault.VaultData
import io.github.dnkreis.g8keeper.vault.VaultResult
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import okhttp3.Dns
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import javax.net.SocketFactory

/** The app without a Keystore nor a network: only counts the sequences. */
class TestApp : G8KeeperApp() {
    val knocked = mutableListOf<String>()
    var answer = CompletableDeferred<KnockResult>()

    override fun newKeyGuard() = FakeGuard()

    override fun newKnockFlow(probeTimeoutMs: Int) = KnockFlow(
        connector = { FakeConnection },
        clock = { 0L },
        knock = { _, instance, _ ->
            knocked += instance.name
            answer.await()
        },
        probe = { null },
    )

    private object FakeConnection : Connection {
        override val dns: Dns = Dns.SYSTEM
        override val socketFactory: SocketFactory = SocketFactory.getDefault()
        override val isVpn = false

        override suspend fun awaitChange() = awaitCancellation()
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(application = TestApp::class)
class EntryPointsTest {
    private val app = ApplicationProvider.getApplicationContext<TestApp>()
    private val manager = app.getSystemService(ShortcutManager::class.java)
    private val home = instance(id = "i1", name = "Home")
    private val office = instance(id = "i2", name = "Office")

    private fun store(data: VaultData) = runBlocking {
        assertEquals(VaultResult.Done, app.vault.update({ AuthResult.Granted(it) }) { data })
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    @Test
    fun aShortcutHoldsNoSecretAndFollowsItsInstance() {
        val shortcuts = Shortcuts(app)
        shortcuts.sync(listOf(home, office))
        assertEquals(listOf("Home", "Office"), manager.dynamicShortcuts.sortedBy { it.rank }.map { it.shortLabel })
        assertTrue(shortcuts.pin(office))

        val intent = manager.pinnedShortcuts.single().intent
        assertEquals(KnockActivity::class.java.name, intent?.component?.className)
        assertEquals(setOf("instance"), intent?.extras?.keySet())
        assertEquals("i2", intent?.getStringExtra("instance"))

        shortcuts.sync(listOf(home, office.copy(name = "Work")))
        assertEquals("Work", manager.pinnedShortcuts.single().shortLabel)
        shortcuts.sync(listOf(home))
        assertEquals(listOf("Home"), manager.dynamicShortcuts.map { it.shortLabel })
    }

    @Test
    fun aSecondTapDoesNotStartOverASequenceInProgress() {
        store(VaultData(listOf(home, office)))
        val window = Robolectric.buildActivity(KnockActivity::class.java, KnockActivity.intent(app, "i1")).setup()
        idle()
        assertEquals(listOf("Home"), app.knocked)
        window.newIntent(KnockActivity.intent(app, "i1"))
        idle()
        assertEquals(listOf("Home"), app.knocked)

        // Another instance takes over.
        window.newIntent(KnockActivity.intent(app, "i2"))
        idle()
        assertEquals(listOf("Home", "Office"), app.knocked)

        // Once it is over, a tap starts a new one; a rotation does not.
        app.answer.complete(KnockResult.Failure("Refused"))
        idle()
        window.recreate()
        idle()
        assertEquals(2, app.knocked.size)
        window.newIntent(KnockActivity.intent(app, "i2"))
        idle()
        assertEquals(listOf("Home", "Office", "Office"), app.knocked)
    }

    @Test
    fun theTileOpensItsInstance() {
        store(VaultData(listOf(home, office), tileInstanceId = "i2"))
        // What KnockTileService sends: the simulated phone has no quick settings panel to tap.
        Robolectric.buildActivity(KnockActivity::class.java, KnockActivity.intent(app, instanceId = null)).setup()
        idle()
        assertEquals(listOf("Office"), app.knocked)
    }

    /** Some launchers keep the shortcut of a deleted instance. */
    @Test
    fun aShortcutWithoutItsInstanceSendsNothing() {
        store(VaultData(listOf(home)))
        Robolectric.buildActivity(KnockActivity::class.java, KnockActivity.intent(app, "i2")).setup()
        idle()
        assertEquals(emptyList<String>(), app.knocked)
    }

    /** For the eye only: left in `build/screens`. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun drawsTheIcons() {
        val bitmap = Bitmap.createBitmap(420, 216, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap).apply { drawColor(Color.DKGRAY) }
        Shortcuts(app).icon("#ea580c").loadDrawable(app)?.apply { setBounds(0, 0, 216, 216) }?.draw(canvas)
        app.getDrawable(R.drawable.ic_tile)?.apply { setBounds(240, 30, 396, 186) }?.draw(canvas)
        val file = File("build/screens/9-icons.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) }
    }
}
