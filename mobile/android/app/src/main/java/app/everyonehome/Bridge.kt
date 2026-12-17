package app.everyonehome

import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * Messages from the web app (web/src/lib/native.ts). Each one is a small JSON
 * object with a "type". Only the circle's own server origin can post here.
 */
class Bridge(private val activity: MainActivity) {
    private val store = SessionStore(activity)

    @JavascriptInterface
    fun postMessage(json: String) = handle(json)

    fun handle(json: String) {
        val m = runCatching { JSONObject(json) }.getOrNull() ?: return
        activity.runOnUiThread { dispatch(m) }
    }

    private fun dispatch(m: JSONObject) {
        when (m.optString("type")) {
            "session" -> {
                val incoming = Session.fromJson(m)
                val cur = store.session
                // The phone may have picked up a newer key on its own (key chain): keep it.
                store.session = if (cur != null && cur.circleId == incoming.circleId && cur.memberId == incoming.memberId && cur.epoch > incoming.epoch) {
                    incoming.copy(keys = cur.keys + incoming.keys, epoch = cur.epoch)
                } else {
                    incoming
                }
                LocationService.start(activity)
            }
            "signout" -> activity.signedOut()
            "places" -> {
                val a = m.optJSONArray("places") ?: return
                store.places = (0 until a.length()).mapNotNull { i ->
                    val o = a.optJSONObject(i) ?: return@mapNotNull null
                    Place(o.getString("id"), o.optString("name"), o.getDouble("lat"), o.getDouble("lon"), o.getDouble("r"))
                }
                LocationService.start(activity, LocationService.ACTION_RELOAD)
            }
            "people" -> {
                val p = m.optJSONObject("people") ?: return
                store.people = p.keys().asSequence().associateWith { p.getString(it) }
                val lang = m.optString("lang")
                if (lang in setOf("en", "it", "de") && lang != store.lang) {
                    store.lang = lang
                    LocationService.createChannels(activity, lang)
                }
            }
            "sharing" -> {
                val paused = m.optBoolean("paused")
                store.pausedUntil = if (!paused) 0 else if (store.pausedUntil != 0L) store.pausedUntil else -1
                LocationService.start(activity)
            }
            "sos" -> {
                store.sos = m.optBoolean("active")
                activity.haptic(long = store.sos)
                LocationService.start(activity)
            }
            "scan" -> activity.startScan()
            "requestLocation" -> activity.requestLocation()
            "batterySettings" -> activity.openBatterySettings()
            "open" -> activity.openExternal(m.optString("url"))
            "haptic" -> activity.haptic(long = false)
        }
    }
}
