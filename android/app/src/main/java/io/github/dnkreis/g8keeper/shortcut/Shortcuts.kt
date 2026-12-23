package io.github.dnkreis.g8keeper.shortcut

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.Icon
import androidx.core.graphics.createBitmap
import androidx.core.graphics.toColorInt
import io.github.dnkreis.g8keeper.Instance
import io.github.dnkreis.g8keeper.KnockActivity
import io.github.dnkreis.g8keeper.R

/** Shown by a long press on the app's icon; launchers rarely display more. */
private const val MAX_LISTED = 4

private const val ICON_SIZE = 216

/**
 * Home screen shortcuts, one per instance. They only hold the instance's id,
 * name and colour. Android starts them on the app's behalf, which is why the
 * sequence window does not have to be open to other apps.
 */
class Shortcuts(private val context: Context) {
    private val manager = context.getSystemService(ShortcutManager::class.java)

    /** `false` if the launcher does not support it. Android then asks the user to confirm. */
    fun pin(instance: Instance): Boolean =
        manager.isRequestPinShortcutSupported && manager.requestPinShortcut(shortcut(instance), null)

    /** Follows the instances: renamed, deleted, imported again. */
    fun sync(instances: List<Instance>) {
        val limit = minOf(MAX_LISTED, manager.maxShortcutCountPerActivity)
        manager.dynamicShortcuts = instances.take(limit).mapIndexed { rank, instance -> shortcut(instance, rank) }

        val pinned = manager.pinnedShortcuts
        val (known, orphans) = pinned.map { it.id }.partition { id -> instances.any { it.id == id } }
        if (orphans.isNotEmpty()) manager.disableShortcuts(orphans, context.getString(R.string.instance_gone))
        if (known.isNotEmpty()) {
            manager.enableShortcuts(known)
            manager.updateShortcuts(instances.filter { it.id in known }.map { shortcut(it) })
        }
    }

    private fun shortcut(instance: Instance, rank: Int = 0): ShortcutInfo =
        ShortcutInfo.Builder(context, instance.id)
            .setShortLabel(instance.name)
            .setIcon(icon(instance.color))
            .setRank(rank)
            .setIntent(KnockActivity.intent(context, instance.id).setAction(Intent.ACTION_VIEW))
            .build()

    /** The app's drawing in white over the instance's colour. */
    internal fun icon(color: String): Icon {
        val bitmap = createBitmap(ICON_SIZE, ICON_SIZE)
        val canvas = Canvas(bitmap)
        canvas.drawColor(color.toColorInt())
        context.getDrawable(R.drawable.ic_launcher_foreground)?.mutate()?.apply {
            setTint(Color.WHITE)
            setBounds(0, 0, ICON_SIZE, ICON_SIZE)
            draw(canvas)
        }
        return Icon.createWithAdaptiveBitmap(bitmap)
    }
}
