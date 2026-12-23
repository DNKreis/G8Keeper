package io.github.dnkreis.g8keeper.reminder

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import io.github.dnkreis.g8keeper.G8KeeperApp

/** Woken by a reminder's alarm, or by a restart or an update, which may lose the alarms. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as G8KeeperApp
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> app.access.ends.value.forEach(app.reminders::set)
            else -> {
                val id = intent.identifier ?: return
                val end = app.access.ends.value[id] ?: return
                app.reminders.show(id, app.vault.data()?.instances?.find { it.id == id }?.name, end)
            }
        }
    }

    companion object {
        fun intent(context: Context, instanceId: String): Intent =
            Intent(context, ReminderReceiver::class.java).setIdentifier(instanceId)
    }
}
