package io.github.dnkreis.g8keeper.knock

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class)
class AccessBoardTest {
    private fun board() = AccessBoard(
        ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("access", Context.MODE_PRIVATE),
        clock = { 1_000 },
    )

    @Test
    fun readsTheServersDurationsAndIgnoresUnknownFormats() {
        assertEquals(30 * 60_000L, parseDuration("30m"))
        assertEquals(6 * 3_600_000L, parseDuration("6h"))
        assertEquals(2 * 86_400_000L, parseDuration("2d"))
        assertNull(parseDuration("forever"))
        assertNull(parseDuration("99999999999999999999h"))
    }

    @Test
    fun survivesARestartAndForgetsDeletedInstances() {
        board().apply {
            granted("a", 60_000)
            granted("a", 120_000)
            granted("b", 60_000)
        }
        val restarted = board()
        assertEquals(mapOf("a" to 121_000L, "b" to 61_000L), restarted.ends.value)
        restarted.keepOnly(setOf("a"))
        assertEquals(mapOf("a" to 121_000L), restarted.ends.value)
        assertEquals(mapOf("a" to 121_000L), board().ends.value)
    }
}
