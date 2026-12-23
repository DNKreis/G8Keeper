package io.github.dnkreis.g8keeper.ui

import android.app.Application
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.instance
import io.github.dnkreis.g8keeper.knock.AccessBoard
import io.github.dnkreis.g8keeper.knock.KnockUi
import io.github.dnkreis.g8keeper.knock.Phase
import io.github.dnkreis.g8keeper.knock.ProbeBoard
import io.github.dnkreis.g8keeper.knock.ProbeStatus
import io.github.dnkreis.g8keeper.protocol.ProbeResult
import io.github.dnkreis.g8keeper.transfer.ImportResult
import io.github.dnkreis.g8keeper.transfer.RejectedInstance
import io.github.dnkreis.g8keeper.vault.AuthResult
import io.github.dnkreis.g8keeper.vault.FakeGuard
import io.github.dnkreis.g8keeper.vault.Vault
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The real screens, on a simulated phone. Pictures are left in `build/screens`. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, qualifiers = "w400dp-h860dp-xhdpi")
class ScreensTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val folder = TemporaryFolder()

    private val vault by lazy { Vault(File(folder.root, "vault.json"), guard, MainScope(), { 0L }, Dispatchers.Unconfined) }
    private val knocked = mutableListOf<Instance>()
    private val pinned = mutableListOf<String>()
    private val guard = FakeGuard()
    private var now = 0L
    private val access by lazy {
        AccessBoard(ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("access", Context.MODE_PRIVATE), { now })
    }

    private fun picture(name: String) {
        val file = File("build/screens/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use {
            compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }

    private fun showApp(hasScreenLock: Boolean = true) = compose.setContent {
        val probes = ProbeBoard(MainScope(), { 0L }) { url, _ ->
            if ("nas" in url) ProbeResult.Up else ProbeResult.Down("timeout")
        }
        MainScreen(vault, probes, access, { AuthResult.Granted(it) }, { hasScreenLock }, { knocked += it }, { pinned.add(it.name) }, onAddTile = {})
    }

    private fun fill(label: String, text: String) = compose.onNodeWithText(label).performScrollTo().performTextReplacement(text)

    private fun click(text: String) = compose.onNodeWithText(text).performScrollTo().performClick()

    /** The field's internal text is always in clear: only the drawing tells. */
    private fun segmentPixels(): IntArray {
        val image = compose.onNodeWithText("Segment 1").performScrollTo().captureToImage()
        return IntArray(image.width * image.height).also(image::readPixels)
    }

    private fun addInstance(name: String, probeUrl: String) {
        click("Add manually")
        fill("Name", name)
        fill("G8Keeper URL", "https://gate.example.com/")
        fill("Segment 1", "/aaa11111,/bbb22222,/ccc33333")
        fill("Probe URL", probeUrl)
        click("Save")
        compose.waitForIdle()
    }

    @Test
    fun addsKnocksEditsLocksAndDeletes() {
        showApp()
        picture("1-empty")
        addInstance("Home", "https://nas.example.com")
        addInstance("Office", "https://intranet.example.com")
        compose.onNodeWithText("Reachable · just now").assertExists()
        compose.onNodeWithText("Unreachable (timeout) · just now").assertExists()
        picture("2-home")
        assertEquals(listOf("/aaa11111", "/bbb22222", "/ccc33333"), vault.data()?.instances?.first()?.paths)
        assertEquals("https://gate.example.com", vault.data()?.instances?.first()?.baseUrl)

        compose.onAllNodesWithText("Knock")[1].performClick()
        assertEquals(listOf("Office"), knocked.map { it.name })

        compose.onAllNodesWithText("More")[0].performClick()
        compose.onNodeWithText("Edit").performClick()
        compose.onNodeWithContentDescription("Blue").assertIsSelected()
        val masked = segmentPixels()
        click("Show")
        assertFalse(masked.contentEquals(segmentPixels()))
        click("Hide")
        assertTrue(masked.contentEquals(segmentPixels()))
        picture("3-edit")
        fill("Name", "House")
        click("Save")
        assertEquals(listOf("House", "Office"), vault.data()?.instances?.map { it.name })

        click("Settings")
        picture("4-settings")
        click("10 min")
        assertEquals(10, vault.data()?.relockMinutes)
        click("Back")

        compose.onAllNodesWithText("More")[1].performClick()
        compose.onNodeWithText("Delete").performClick()
        compose.onNodeWithText("Delete the \"Office\" instance?").assertExists()
        compose.onNodeWithText("Delete").performClick()
        assertEquals(listOf("House"), vault.data()?.instances?.map { it.name })

        click("Lock")
        assertNull(vault.data())
        compose.onNodeWithText("House").assertDoesNotExist()
        picture("5-locked")
        compose.onNodeWithText("Erase everything").assertDoesNotExist()
        click("Unlock")
        compose.onNodeWithText("House").assertExists()
    }

    @Test
    fun countsDownToTheEndOfTheAccess() {
        showApp()
        addInstance("Home", "https://nas.example.com")
        addInstance("Office", "")
        compose.onNodeWithText("Access en", substring = true).assertDoesNotExist()
        val (home, office) = vault.data()!!.instances.map { it.id }
        compose.runOnIdle {
            access.granted(home, 6 * 3_600_000L)
            access.granted(office, 9 * 60_000L)
        }
        compose.onNodeWithText("Access ends in 6 h").assertExists()
        compose.onNodeWithText("Access ends in 9 min").assertExists()
        picture("10-access")
        now = 48 * 60_000L + 1
        compose.mainClock.advanceTimeBy(1_100)
        compose.onNodeWithText("Access ends in 5 h 12 min").assertExists()
        compose.onNodeWithText("Access ended · 39 min ago").assertExists()
    }

    @Test
    fun picksTheInstanceOfTheTileAndPins() {
        showApp()
        addInstance("Home", "")
        compose.onNodeWithText("Quick settings tile").assertDoesNotExist()
        addInstance("Office", "")
        assertEquals("Home", vault.data()?.tileInstance?.name)
        compose.onAllNodesWithText("More")[1].performClick()
        picture("8-menu")
        compose.onNodeWithText("Use for the tile").performClick()
        compose.waitForIdle()
        assertEquals("Office", vault.data()?.tileInstance?.name)
        compose.onNodeWithText("Quick settings tile").assertExists()
        compose.onAllNodesWithText("More")[1].performClick()
        compose.onNodeWithText("Use for the tile").assertDoesNotExist()
        compose.onNodeWithText("Add to home screen").performClick()
        assertEquals(listOf("Office"), pinned)
    }

    /** Otherwise the app would be stuck for good. */
    @Test
    fun offersToEraseOnceTheKeyIsLost() {
        showApp()
        addInstance("Home", "")
        click("Lock")
        val key = guard.key
        guard.key = null
        click("Unlock")
        compose.onNodeWithText("Erase everything").assertExists()
        guard.key = key
        click("Unlock")
        click("Lock")
        compose.onNodeWithText("Erase everything").assertDoesNotExist()
        guard.key = null
        click("Unlock")
        click("Erase everything")
        compose.onAllNodesWithText("Erase everything")[1].performClick()
        compose.onNodeWithText("No instance yet.").assertExists()
    }

    @Test
    fun lockingDropsAnEditionInProgress() {
        showApp()
        addInstance("Home", "")
        compose.onNodeWithText("More").performClick()
        compose.onNodeWithText("Edit").performClick()
        fill("Name", "Half typed")
        compose.runOnIdle { vault.lock() }
        compose.onNodeWithText("Half typed").assertDoesNotExist()
        click("Unlock")
        compose.onNodeWithText("Home").assertExists()
        compose.onNodeWithText("Half typed").assertDoesNotExist()
    }

    @Test
    fun explainsWhatIsWrongInTheForm() {
        showApp()
        click("Add manually")
        fill("G8Keeper URL", "http://gate.example.com")
        fill("Segment 1", "short")
        click("Save")
        picture("6-errors")
        assertNull(vault.data())
    }

    @Test
    fun refusesAPhoneWithoutAScreenLock() {
        showApp(hasScreenLock = false)
        click("Add manually")
        compose.onNodeWithText("Set a screen lock", substring = true).assertExists()
        compose.onNodeWithText("Save").assertDoesNotExist()
    }

    @Test
    fun previewsAnImport() {
        val answers = mutableListOf<Boolean>()
        val result = ImportResult(listOf(instance()), 3000, listOf(RejectedInstance("Old", "HTTPS required.")))
        compose.setContent { G8Theme { ImportPreview(result, canMerge = true, {}, { _, replace -> answers += replace }) } }
        compose.onNodeWithText("Left out: Old (HTTPS required.)").assertExists()
        compose.onNodeWithText("Add").performClick()
        compose.onNodeWithText("Replace everything").performClick()
        assertEquals(listOf(false, true), answers)
    }

    @Test
    fun showsEachPhaseOfTheSequence() {
        val chosen = mutableListOf<String>()
        val phases = listOf(
            KnockUi(Phase.Running(2, 3)),
            KnockUi(Phase.Choosing(listOf("1h", "6h", "24h"), 27_000), vpn = true, probing = true),
            KnockUi(Phase.Finished("6h"), probe = ProbeStatus(ProbeResult.Up, 0)),
            KnockUi(Phase.Failed("Sequence refused (response 404).")),
        )
        compose.setContent {
            G8Theme {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (ui in phases) Box(Modifier.padding(horizontal = 12.dp)) { KnockContent(instance(), ui, { 0L }, { chosen += it }, {}, {}) }
                }
            }
        }
        compose.onNodeWithText("Knock 2/3…").assertExists()
        compose.onNodeWithText("Trust duration (27 s)").assertExists()
        compose.onNodeWithText("6h").performClick()
        assertEquals(listOf("6h"), chosen)
        compose.onNodeWithText("Duration confirmed: 6h.").assertExists()
        compose.onNodeWithText("Try again").assertExists()
        picture("7-sequence")
    }

    /** Another app must only be able to open the main window. */
    @Test
    fun onlyTheMainWindowIsOpenToOtherApps() {
        val context = ApplicationProvider.getApplicationContext<Application>()
        val info = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_ACTIVITIES)
        val own = info.activities.orEmpty().filter { it.name.startsWith("io.github.dnkreis.g8keeper.") }
        assertEquals(2, own.size)
        assertEquals(listOf("MainActivity"), own.filter { it.exported }.map { it.name.substringAfterLast('.') })

        val services = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_SERVICES).services.orEmpty()
        val tile = services.single { it.exported && it.name.startsWith("io.github.dnkreis.g8keeper.") }
        assertEquals("android.permission.BIND_QUICK_SETTINGS_TILE", tile.permission)
    }
}
