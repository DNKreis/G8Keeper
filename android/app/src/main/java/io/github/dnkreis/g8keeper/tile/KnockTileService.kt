package io.github.dnkreis.g8keeper.tile

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Context
import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.annotation.RequiresApi
import io.github.dnkreis.g8keeper.KnockActivity
import io.github.dnkreis.g8keeper.R

/**
 * Quick settings tile. It knows nothing about the instances (the vault may be
 * locked): the sequence window picks the one chosen for the tile.
 */
class KnockTileService : TileService() {
    /** A plain button: there is no on/off state to show. */
    override fun onStartListening() {
        qsTile?.apply {
            state = Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        if (isLocked) unlockAndRun(::openWindow) else openWindow()
    }

    // The version is checked; the older call is the only one before Android 14.
    @SuppressLint("StartActivityAndCollapseDeprecated")
    private fun openWindow() {
        val intent = KnockActivity.intent(this, instanceId = null)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startActivityAndCollapse(
                PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
            )
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(intent)
        }
    }

    companion object {
        /** Android asks the user to confirm. */
        @RequiresApi(Build.VERSION_CODES.TIRAMISU)
        fun requestAdd(context: Context) {
            context.getSystemService(StatusBarManager::class.java).requestAddTileService(
                ComponentName(context, KnockTileService::class.java),
                context.getString(R.string.app_name),
                Icon.createWithResource(context, R.drawable.ic_tile),
                context.mainExecutor,
            ) {}
        }
    }
}
