package io.github.dnkreis.g8keeper.ui

import android.content.Context
import android.view.WindowManager
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import io.github.dnkreis.g8keeper.KnockActivity
import io.github.dnkreis.g8keeper.MainActivity
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The real windows and application object, without any configuration (no Keystore here). */
@RunWith(RobolectricTestRunner::class)
class WindowsTest {
    @get:Rule
    val compose = createEmptyComposeRule()

    private fun secure(flags: Int) = flags and WindowManager.LayoutParams.FLAG_SECURE

    @Test
    fun theMainWindowOpensHiddenFromScreenshots() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            compose.onNodeWithText("No instance yet.").assertExists()
            scenario.onActivity { assertNotEquals(0, secure(it.window.attributes.flags)) }
        }
    }

    @Test
    fun theSequenceWindowReportsAMissingConfiguration() {
        val intent = KnockActivity.intent(ApplicationProvider.getApplicationContext<Context>(), "unknown")
        ActivityScenario.launch<KnockActivity>(intent).use { scenario ->
            scenario.onActivity { assertNotEquals(0, secure(it.window.attributes.flags)) }
            compose.waitUntil(5_000) { runCatching { compose.onNodeWithText("could not be read", substring = true).assertExists() }.isSuccess }
            compose.onNodeWithText("Close").performClick()
            compose.waitForIdle()
            scenario.onActivity { assertTrue(it.isFinishing) }
        }
    }
}
