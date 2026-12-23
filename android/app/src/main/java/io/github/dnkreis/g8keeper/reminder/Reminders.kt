package io.github.dnkreis.g8keeper.reminder

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.text.format.DateFormat
import io.github.dnkreis.g8keeper.KnockActivity
import io.github.dnkreis.g8keeper.MainActivity
import io.github.dnkreis.g8keeper.R
import io.github.dnkreis.g8keeper.knock.ENDING_SOON_MS
import java.util.Date

private const val CHANNEL = "access"
private const val NOTIFICATION = 1

/**
 * Notification shown shortly before an access ends. Alarms and
 * notifications only hold the instance's id. Without the permission to
 * notify, Android drops the notification.
 */
class Reminders(private val context: Context, private val clock: () -> Long) {
    private val alarms = context.getSystemService(AlarmManager::class.java)
    private val notifications = context.getSystemService(NotificationManager::class.java)

    init {
        notifications.createNotificationChannel(
            NotificationChannel(CHANNEL, context.getString(R.string.reminder_channel), NotificationManager.IMPORTANCE_DEFAULT),
        )
    }

    /** The access of an instance now ends at `end`, or is forgotten (`null`): replaces the previous reminder. */
    fun set(instanceId: String, end: Long?) {
        notifications.cancel(instanceId, NOTIFICATION)
        val alarm = alarm(instanceId)
        alarms.cancel(alarm)
        val now = clock()
        if (end == null || end <= now) return
        val at = maxOf(now, end - ENDING_SOON_MS)
        // Exact: otherwise Android may be up to an hour late, after the end of the access.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
        } else {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
        }
    }

    /** `name` is `null` while the vault is locked: the reminder does without it. */
    fun show(instanceId: String, name: String?, end: Long) {
        val left = end - clock()
        if (left <= 0) return
        val time = DateFormat.getTimeFormat(context).format(Date(end))
        val knock = Notification.Action.Builder(
            Icon.createWithResource(context, R.drawable.ic_tile),
            context.getString(R.string.knock),
            window(KnockActivity.intent(context, instanceId), instanceId),
        ).build()
        val notification = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_tile)
            .setContentTitle(context.getString(R.string.reminder_title, name ?: context.getString(R.string.app_name)))
            .setContentText(context.getString(R.string.reminder_text, time))
            .setContentIntent(window(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), instanceId))
            .addAction(knock)
            .setAutoCancel(true)
            .setTimeoutAfter(left)
            .build()
        notifications.notify(instanceId, NOTIFICATION, notification)
    }

    private fun alarm(instanceId: String): PendingIntent =
        PendingIntent.getBroadcast(context, 0, ReminderReceiver.intent(context, instanceId), PendingIntent.FLAG_IMMUTABLE)

    /** The identifier keeps the instances apart: Android ignores the extras when comparing. */
    private fun window(intent: Intent, instanceId: String): PendingIntent =
        PendingIntent.getActivity(context, 0, intent.setIdentifier(instanceId), PendingIntent.FLAG_IMMUTABLE)
}
