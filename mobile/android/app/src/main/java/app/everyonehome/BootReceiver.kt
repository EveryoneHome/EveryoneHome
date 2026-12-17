package app.everyonehome

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Starts sharing again after a restart or an app update, if you were sharing. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (SessionStore(context).session != null) LocationService.start(context)
    }
}
