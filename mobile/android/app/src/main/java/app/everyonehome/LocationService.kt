package app.everyonehome

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.everyonehome.crypto.EhCrypto
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt

/**
 * Shares this phone's location with the circle while the app is closed, and
 * keeps a direct connection to the circle's server for alerts and SOS (no
 * push service). Everything is sealed on the phone before it leaves.
 *
 * The notification is honest and calm: it says you are sharing with your
 * circle and offers a one-tap pause.
 */
class LocationService : Service(), LocationListener {
    private lateinit var store: SessionStore
    private val io = Executors.newSingleThreadExecutor()
    private val fence = Fence()
    private var streamThread: Thread? = null
    private val running = AtomicBoolean(false)
    private var lastSent: Fix? = null
    private var mode = ""

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        store = SessionStore(this)
        createChannels(this, store.lang)
        fence.places = store.places
        fence.current = store.currentPlace
        fence.since = store.placeSince
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val session = store.session
        if (session == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        when (intent?.action) {
            ACTION_PAUSE_HOUR -> setPaused(System.currentTimeMillis() / 1000 + 3600)
            ACTION_RESUME -> setPaused(0)
            ACTION_OKAY -> sayOkay(intent.getIntExtra(EXTRA_NOTE, 0))
            ACTION_RELOAD -> {
                fence.places = store.places
            }
        }
        if (!startForegroundSafely()) {
            stopSelf()
            return START_NOT_STICKY
        }
        startLocation()
        startStream()
        return START_STICKY
    }

    private fun setPaused(until: Long) {
        store.pausedUntil = until
        val s = store.session ?: return
        io.execute {
            runCatching { Net(s).send("PUT", "/me/sharing", JSONObject().put("paused_until", until)) }
                .onFailure { Log.w(TAG, "pause: ${it.message}") }
        }
        WebBridgeEvents.emit(JSONObject().put("type", "resume"))
    }

    /** "I'm okay", straight from the note that asked how you are. */
    private fun sayOkay(noteId: Int) {
        // While asking for help yourself, "I'm okay" would end that for
        // everyone: leave the note, whose tap opens the app's help screen.
        if (store.sos) return
        val s = store.session ?: return
        val key = s.key ?: return
        io.execute {
            val body = JSONObject().put("type", "okay").put("t", System.currentTimeMillis() / 1000)
            runCatching { Net(s).addEvent("alert", EhCrypto.seal(key, s.epoch, "event", s.circleId, body.toString())) }
                // The note goes away only once the answer is out, so it can be tapped again.
                .onSuccess { if (noteId != 0) NotificationManagerCompat.from(this).cancel(noteId) }
                .onFailure { Log.w(TAG, "okay: ${it.message}") }
        }
    }

    private fun notification(): Notification {
        val lang = store.lang
        val paused = store.isPaused()
        val title = when {
            store.sos -> Texts.t(lang, "sharing_sos")
            paused -> Texts.t(lang, "sharing_paused")
            else -> Texts.t(lang, "sharing")
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val action = if (paused) {
            NotificationCompat.Action(0, Texts.t(lang, "resume"), servicePending(ACTION_RESUME, 2))
        } else {
            NotificationCompat.Action(0, Texts.t(lang, "pause_hour"), servicePending(ACTION_PAUSE_HOUR, 1))
        }
        return NotificationCompat.Builder(this, CHANNEL_SHARING)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentIntent(open)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(action)
            .build()
    }

    private fun servicePending(action: String, code: Int): PendingIntent =
        PendingIntent.getService(this, code, Intent(this, LocationService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun startForegroundSafely(): Boolean = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val type = if (hasLocation()) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
            if (type == 0 && Build.VERSION.SDK_INT >= 34) {
                // Without a location permission there is nothing to do in the background.
                false
            } else {
                startForeground(NOTIFICATION_ID, notification(), type)
                true
            }
        } else {
            startForeground(NOTIFICATION_ID, notification())
            true
        }
    } catch (e: Exception) {
        Log.w(TAG, "foreground: ${e.message}")
        false
    }

    private fun hasLocation() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    @SuppressLint("MissingPermission")
    private fun startLocation() {
        if (!hasLocation()) return
        val want = if (store.sos) "sos" else "normal"
        if (want == mode) return
        mode = want
        val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        lm.removeUpdates(this)
        val providers = lm.getProviders(true)
        val calm = when {
            Build.VERSION.SDK_INT >= 31 && LocationManager.FUSED_PROVIDER in providers -> LocationManager.FUSED_PROVIDER
            LocationManager.NETWORK_PROVIDER in providers -> LocationManager.NETWORK_PROVIDER
            else -> LocationManager.GPS_PROVIDER
        }
        try {
            if (want == "sos") {
                // During an SOS: every 15 s, GPS when there is one.
                if (LocationManager.GPS_PROVIDER in providers) lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 15_000L, 0f, this, Looper.getMainLooper())
                lm.requestLocationUpdates(calm, 15_000L, 0f, this, Looper.getMainLooper())
            } else {
                // Normally: every 2 minutes at most, and only after moving 50 m. Gentle on the battery.
                lm.requestLocationUpdates(calm, 120_000L, 50f, this, Looper.getMainLooper())
                if (LocationManager.PASSIVE_PROVIDER in providers) lm.requestLocationUpdates(LocationManager.PASSIVE_PROVIDER, 60_000L, 50f, this, Looper.getMainLooper())
            }
            lm.getLastKnownLocation(calm)?.let { onLocationChanged(it) }
        } catch (e: SecurityException) {
            Log.w(TAG, "location: ${e.message}")
        }
    }

    override fun onLocationChanged(location: Location) {
        val fix = Fix(location.latitude, location.longitude, location.accuracy.toDouble(), location.time / 1000)
        val prev = lastSent
        // The passive provider can repeat fixes: skip near-duplicates within a minute.
        if (prev != null && !store.sos && fix.t - prev.t < 60 && distance(prev.lat, prev.lon, fix.lat, fix.lon) < 30) return
        lastSent = fix
        io.execute { share(fix, prev) }
    }

    @Deprecated("Deprecated in Java")
    override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) = Unit

    override fun onProviderEnabled(provider: String) = Unit

    override fun onProviderDisabled(provider: String) = Unit

    private fun battery(): Pair<Int?, Boolean> {
        val i = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return null to false
        val level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        val status = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val pct = if (level >= 0 && scale > 0) (level * 100f / scale).roundToInt() else null
        return pct to (status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL)
    }

    private fun share(fix: Fix, prev: Fix?) {
        val s = store.session ?: return
        val key = s.key ?: return
        if (s.role == "viewer" || store.isPaused()) return
        val changes = fence.changes(fix)
        store.currentPlace = fence.current
        store.placeSince = fence.since
        val (bat, charging) = battery()
        val moving = prev != null && distance(prev.lat, prev.lon, fix.lat, fix.lon) > 80
        val loc = JSONObject()
        // Without "on the map", the circle gets where you are only as a place
        // ("At School"), never coordinates.
        if (store.onMap || store.sos) loc.put("lat", round5(fix.lat)).put("lon", round5(fix.lon)).put("acc", fix.acc.roundToInt())
        loc.put("charging", charging)
            .put("t", fix.t)
            .put("mode", if (store.sos) "sos" else if (moving) "moving" else "still")
        bat?.let { loc.put("bat", it) }
        fence.current?.let { loc.put("place", it).put("since", fence.since) }
        val net = Net(s)
        runCatching { net.putLocation(EhCrypto.seal(key, s.epoch, "location", s.circleId, loc.toString())) }
            .onFailure { Log.w(TAG, "location upload: ${it.message}") }
        for (change in changes) {
            val place = store.places.firstOrNull { it.id == change.place }
            val body = JSONObject().put("type", change.type).put("place", change.place).put("t", fix.t)
            place?.let { body.put("placeName", it.name) }
            runCatching { net.addEvent("alert", EhCrypto.seal(key, s.epoch, "event", s.circleId, body.toString())) }
                .onFailure { Log.w(TAG, "event upload: ${it.message}") }
        }
    }

    private fun startStream() {
        if (running.getAndSet(true)) return
        streamThread = Thread {
            var backoff = 2_000L
            while (running.get()) {
                syncKeys()
                val s = store.session ?: break
                try {
                    Net(s).stream({ !running.get() }) { m ->
                        backoff = 2_000L
                        onMessage(s, m)
                    }
                } catch (e: Net.HttpError) {
                    if (e.status == 401) {
                        // Removed from the circle, or this device was unlinked.
                        running.set(false)
                        break
                    }
                } catch (e: Exception) {
                    Log.i(TAG, "stream: ${e.message}")
                }
                try {
                    Thread.sleep(backoff)
                } catch (_: InterruptedException) {
                    break
                }
                backoff = (backoff * 2).coerceAtMost(120_000L)
            }
        }.apply {
            name = "eh-stream"
            isDaemon = true
            start()
        }
    }

    /**
     * After a rotation: unwrap the new circle key with this device's key, and
     * keep it only if the key chain vouches for it. Works with the app closed.
     */
    private fun syncKeys() {
        val s = store.session ?: return
        val d = s.deviceD ?: return
        val pub = s.devicePub ?: return
        runCatching {
            val k = Net(s).getJson("/me/keys")
            val dk = EhCrypto.deviceKeyFromScalar(EhCrypto.unb64u(d), EhCrypto.unb64u(pub))
            val env = k.optJSONObject("envelopes") ?: JSONObject()
            val candidates = env.keys().asSequence().mapNotNull { e ->
                val n = e.toIntOrNull() ?: return@mapNotNull null
                if (s.keys.containsKey(n)) null else runCatching { n to EhCrypto.unwrap(dk, env.getString(e), s.circleId, n) }.getOrNull()
            }.toMap()
            if (candidates.isEmpty()) return
            val ch = k.optJSONObject("chain") ?: JSONObject()
            val chain = ch.keys().asSequence().mapNotNull { e -> e.toIntOrNull()?.let { it to ch.getString(e) } }.toMap()
            val keys = KeyChain.accept(s.keys, candidates, chain, s.circleId)
            if (keys.size != s.keys.size) store.updateIf(s.token) { now ->
                val all = now.keys + keys
                now.copy(keys = all, epoch = maxOf(now.epoch, all.keys.maxOrNull() ?: now.epoch))
            }
        }.onFailure { Log.i(TAG, "keys: ${it.message}") }
    }

    private fun onMessage(s: Session, m: JSONObject) {
        when (m.optString("type")) {
            "key" -> syncKeys()
            "event" -> {
                val e = m.optJSONObject("data") ?: return
                val id = e.optLong("id")
                if (id <= store.lastEvent) return
                store.lastEvent = id
                val from = e.optString("member_id")
                if (from == s.memberId) return
                showEvent(store.session ?: s, from, e.optString("kind"), e.optString("data"))
            }
            "member" -> {
                val d = m.optJSONObject("data") ?: return
                if (d.optString("id") == s.memberId) {
                    store.pausedUntil = d.optLong("paused_until", 0)
                    updateNotification()
                }
            }
        }
    }

    private fun showEvent(s: Session, from: String, kind: String, sealed: String) {
        if (kind == "seen") return
        if (MainActivity.visible) return // the app shows its own gentle toast
        val lang = store.lang
        var askedMe = false
        val text = runCatching {
            val epoch = EhCrypto.epochOf(sealed)
            val key = s.keys[epoch] ?: error("no key for epoch")
            val body = JSONObject(EhCrypto.openString(key, "event", s.circleId, sealed))
            val who = store.people[from] ?: "…"
            val place = body.optString("placeName").ifEmpty { store.places.firstOrNull { it.id == body.optString("place") }?.name }
            askedMe = body.optString("type") == "ping" && body.optString("target") == s.memberId
            Texts.describe(lang, body.optString("type"), who, place, body.optString("target").ifEmpty { null }, s.memberId) ?: return
        }.getOrElse {
            // A key we don't have yet (rotation): say only that something happened.
            if (kind == "sos") Texts.t(lang, "sos", "name" to "…") else return
        }
        val sos = kind == "sos"
        val open = PendingIntent.getActivity(this, 10, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val id = (System.currentTimeMillis() % 100000).toInt() + 100
        val b = NotificationCompat.Builder(this, if (sos) CHANNEL_SOS else CHANNEL_UPDATES)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(text)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setPriority(if (sos) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(if (sos) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_STATUS)
        if (askedMe && !store.sos) {
            val okay = PendingIntent.getService(
                this, id, Intent(this, LocationService::class.java).setAction(ACTION_OKAY).putExtra(EXTRA_NOTE, id),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            b.addAction(NotificationCompat.Action(0, Texts.t(lang, "reply_okay"), okay))
        }
        if (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            NotificationManagerCompat.from(this).notify(id, b.build())
        }
    }

    fun updateNotification() {
        if (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            NotificationManagerCompat.from(this).notify(NOTIFICATION_ID, notification())
        }
    }

    override fun onDestroy() {
        running.set(false)
        streamThread?.interrupt()
        (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(this)
        io.shutdown()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "EveryoneHome"
        const val NOTIFICATION_ID = 1
        const val CHANNEL_SHARING = "sharing"
        const val CHANNEL_UPDATES = "updates"
        const val CHANNEL_SOS = "sos"
        const val ACTION_PAUSE_HOUR = "app.everyonehome.PAUSE_HOUR"
        const val ACTION_RESUME = "app.everyonehome.RESUME"
        const val ACTION_OKAY = "app.everyonehome.OKAY"
        const val EXTRA_NOTE = "note"
        const val ACTION_RELOAD = "app.everyonehome.RELOAD"

        fun round5(x: Double) = Math.round(x * 1e5) / 1e5

        fun createChannels(c: Context, lang: String) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = c.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CHANNEL_SHARING, Texts.t(lang, "channel_sharing"), NotificationManager.IMPORTANCE_LOW))
            nm.createNotificationChannel(NotificationChannel(CHANNEL_UPDATES, Texts.t(lang, "channel_updates"), NotificationManager.IMPORTANCE_DEFAULT))
            nm.createNotificationChannel(NotificationChannel(CHANNEL_SOS, Texts.t(lang, "channel_sos"), NotificationManager.IMPORTANCE_HIGH))
        }

        fun start(c: Context, action: String? = null) {
            val i = Intent(c, LocationService::class.java)
            if (action != null) i.action = action
            runCatching { ContextCompat.startForegroundService(c, i) }
        }

        fun stop(c: Context) {
            c.stopService(Intent(c, LocationService::class.java))
        }
    }
}

/** Lets the service tell the web app (when open) that something changed. */
object WebBridgeEvents {
    @Volatile var sink: ((JSONObject) -> Unit)? = null
    fun emit(m: JSONObject) {
        sink?.invoke(m)
    }
}
