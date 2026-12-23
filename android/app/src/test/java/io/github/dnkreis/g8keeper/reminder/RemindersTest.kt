package io.github.dnkreis.g8keeper.reminder

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.KnockActivity
import io.github.dnkreis.g8keeper.MainActivity
import io.github.dnkreis.g8keeper.instance
import io.github.dnkreis.g8keeper.protocol.Decision
import io.github.dnkreis.g8keeper.protocol.KnockResult
import io.github.dnkreis.g8keeper.protocol.PendingChoice
import io.github.dnkreis.g8keeper.shortcut.TestApp
import io.github.dnkreis.g8keeper.vault.AuthResult
import io.github.dnkreis.g8keeper.vault.VaultData
import io.github.dnkreis.g8keeper.vault.VaultResult
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlarmManager
import java.util.concurrent.TimeUnit

private const val MINUTE = 60_000L

@RunWith(RobolectricTestRunner::class)
@Config(application = TestApp::class)
class RemindersTest {
    private val app = ApplicationProvider.getApplicationContext<TestApp>()
    private val alarms = shadowOf(app.getSystemService(AlarmManager::class.java))
    private val notifications = shadowOf(app.getSystemService(NotificationManager::class.java))

    @Before
    fun storeTwoInstances() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        store(instance(id = "i1", name = "Home"), instance(id = "i2", name = "Office"))
    }

    private fun store(vararg instances: Instance) {
        runBlocking { assertEquals(VaultResult.Done, app.vault.update({ AuthResult.Granted(it) }) { VaultData(instances.toList()) }) }
        idle()
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    /** What the alarm does, without waiting for it. */
    private fun ring() {
        alarms.scheduledAlarms.toList().forEach { it.operation!!.send() }
        idle()
    }

    private fun titles() = notifications.allNotifications.map { it.extras.getString(Notification.EXTRA_TITLE) }

    @Test
    fun ringsTenMinutesBeforeTheEndOncePerInstance() {
        app.access.granted("i1", 60 * MINUTE)
        app.access.granted("i1", 360 * MINUTE)
        app.access.granted("i2", 60 * MINUTE)
        val ends = app.access.ends.value
        assertEquals(
            setOf(ends.getValue("i1") - 10 * MINUTE, ends.getValue("i2") - 10 * MINUTE),
            alarms.scheduledAlarms.map { it.triggerAtMs }.toSet(),
        )
        assertEquals(2, alarms.scheduledAlarms.size)
        assertTrue(alarms.scheduledAlarms.all { it.windowLengthMs == 0L && it.isAllowWhileIdle })
    }

    /** Possible on Android 12 only, where the user can take the permission back. */
    @Test
    fun stillRemindsWithoutExactAlarms() {
        ShadowAlarmManager.setCanScheduleExactAlarms(false)
        app.access.granted("i1", 60 * MINUTE)
        val alarm = alarms.scheduledAlarms.single()
        assertEquals(app.access.ends.value.getValue("i1") - 10 * MINUTE, alarm.triggerAtMs)
        assertTrue(alarm.windowLengthMs != 0L && alarm.isAllowWhileIdle)
    }

    @Test
    fun namesTheInstanceOnlyWhileUnlockedAndOffersToKnock() {
        app.access.granted("i1", 60 * MINUTE)
        ring()
        assertEquals(listOf("Home: access ending soon"), titles())
        val notification = notifications.allNotifications.single()
        val tap = shadowOf(notification.contentIntent).savedIntent
        assertEquals(MainActivity::class.java.name, tap.component?.className)
        val knock = shadowOf(notification.actions.single().actionIntent).savedIntent
        assertEquals(KnockActivity::class.java.name, knock.component?.className)
        assertEquals("i1", knock.getStringExtra("instance"))

        app.vault.lock()
        ring()
        assertEquals(listOf("G8Keeper: access ending soon"), titles())
    }

    @Test
    fun aNewAccessOrADeletionRemovesTheReminder() {
        app.access.granted("i1", 60 * MINUTE)
        ring()
        app.access.granted("i1", 60 * MINUTE)
        assertEquals(emptyList<String>(), titles())
        ring()
        store(instance(id = "i2", name = "Office"))
        assertEquals(emptyList<String>(), titles())
        assertTrue(alarms.scheduledAlarms.isEmpty())
    }

    @Test
    fun comesBackAfterARestartUnlessTheAccessIsOver() {
        app.access.granted("i1", 60 * MINUTE)
        app.access.granted("i2", 0)
        alarms.scheduledAlarms.toList().forEach { app.getSystemService(AlarmManager::class.java).cancel(it.operation!!) }
        assertTrue(alarms.scheduledAlarms.isEmpty())
        ReminderReceiver().onReceive(app, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertEquals(app.access.ends.value.getValue("i1") - 10 * MINUTE, alarms.scheduledAlarms.single().triggerAtMs)
    }

    @Test
    fun asksToNotifyOnceTheDurationIsSettledOnly() {
        shadowOf(app).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val choice = object : PendingChoice {
            override val decision = Decision("id", listOf("1h"), 30)

            override suspend fun choose(duration: String) = true
        }
        app.answer.complete(KnockResult.Success(choice))
        val window = Robolectric.buildActivity(KnockActivity::class.java, KnockActivity.intent(app, "i1")).setup()
        idle()
        assertNull(shadowOf(window.get()).lastRequestedPermission)
        shadowOf(Looper.getMainLooper()).idleFor(31, TimeUnit.SECONDS)
        assertEquals(
            listOf(Manifest.permission.POST_NOTIFICATIONS),
            shadowOf(window.get()).lastRequestedPermission?.requestedPermissions?.toList(),
        )
    }
}
