package app.everyonehome

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.everyonehome.crypto.EhCrypto
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** What the native side needs to share a location without the web app open. */
data class Session(
    val server: String,
    val token: String,
    val circleId: String,
    val memberId: String,
    val epoch: Int,
    val keys: Map<Int, ByteArray>,
    val role: String,
    /** This device's private scalar and public key (b64u), to unwrap new circle keys. */
    val deviceD: String? = null,
    val devicePub: String? = null,
) {
    val key: ByteArray? get() = keys[epoch]

    fun toJson(): JSONObject = JSONObject()
        .put("server", server).put("token", token).put("circleId", circleId)
        .put("memberId", memberId).put("epoch", epoch).put("role", role)
        .put("keys", JSONObject().apply { keys.forEach { (e, k) -> put(e.toString(), EhCrypto.b64u(k)) } })
        .apply { deviceD?.let { put("deviceD", it) }; devicePub?.let { put("devicePub", it) } }

    companion object {
        fun fromJson(o: JSONObject): Session {
            val k = o.getJSONObject("keys")
            val keys = k.keys().asSequence().associate { it.toInt() to EhCrypto.unb64u(k.getString(it)) }
            return Session(
                o.getString("server").trimEnd('/'), o.getString("token"), o.getString("circleId"),
                o.getString("memberId"), o.getInt("epoch"), keys, o.optString("role", "member"),
                o.optString("deviceD").ifEmpty { null }, o.optString("devicePub").ifEmpty { null },
            )
        }
    }
}

/**
 * Keeps the session and the circle's places and names on the phone,
 * encrypted with a key that never leaves the Android Keystore.
 */
class SessionStore(context: Context) {
    private val prefs = context.getSharedPreferences("eh", Context.MODE_PRIVATE)

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun put(name: String, value: String?) {
        if (value == null) {
            prefs.edit().remove(name).apply()
            return
        }
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, secretKey())
        val out = c.iv + c.doFinal(value.toByteArray())
        prefs.edit().putString(name, Base64.encodeToString(out, Base64.NO_WRAP)).apply()
    }

    private fun get(name: String): String? {
        val raw = prefs.getString(name, null) ?: return null
        return runCatching {
            val b = Base64.decode(raw, Base64.NO_WRAP)
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, b.copyOfRange(0, 12)))
            String(c.doFinal(b.copyOfRange(12, b.size)))
        }.getOrNull()
    }

    var session: Session?
        get() = get("session")?.let { runCatching { Session.fromJson(JSONObject(it)) }.getOrNull() }
        set(v) = synchronized(LOCK) { put("session", v?.toJson()?.toString()) }

    /**
     * Changes the stored session only if it is still the one signed in with
     * [token]: a background key sync must not bring back a signed-out session.
     */
    fun updateIf(token: String, change: (Session) -> Session) = synchronized(LOCK) {
        val now = session ?: return@synchronized
        if (now.token == token) put("session", change(now).toJson().toString())
    }

    var places: List<Place>
        get() = get("places")?.let { s ->
            runCatching {
                val a = JSONArray(s)
                (0 until a.length()).map { i ->
                    val o = a.getJSONObject(i)
                    Place(o.getString("id"), o.optString("name"), o.getDouble("lat"), o.getDouble("lon"), o.getDouble("r"))
                }
            }.getOrNull()
        } ?: emptyList()
        set(v) = put("places", JSONArray().apply { v.forEach { put(JSONObject().put("id", it.id).put("name", it.name).put("lat", it.lat).put("lon", it.lon).put("r", it.r)) } }.toString())

    var people: Map<String, String>
        get() = get("people")?.let { s -> runCatching { JSONObject(s).let { o -> o.keys().asSequence().associateWith { o.getString(it) } } }.getOrNull() } ?: emptyMap()
        set(v) = put("people", JSONObject(v as Map<*, *>).toString())

    var lang: String
        get() = prefs.getString("lang", null) ?: java.util.Locale.getDefault().language.takeIf { it in setOf("it", "de") } ?: "en"
        set(v) = prefs.edit().putString("lang", v).apply()

    /** Unix seconds until which sharing is paused; -1 until resumed; 0 sharing. */
    var pausedUntil: Long
        get() = prefs.getLong("paused", 0)
        set(v) = prefs.edit().putLong("paused", v).apply()

    /** Show my position on the circle's map, or only arrivals (the default). */
    var onMap: Boolean
        get() = prefs.getBoolean("onMap", false)
        set(v) = prefs.edit().putBoolean("onMap", v).apply()

    var sos: Boolean
        get() = prefs.getBoolean("sos", false)
        set(v) = prefs.edit().putBoolean("sos", v).apply()

    var currentPlace: String?
        get() = prefs.getString("place", null)
        set(v) = prefs.edit().putString("place", v).apply()

    var placeSince: Long
        get() = prefs.getLong("since", 0)
        set(v) = prefs.edit().putLong("since", v).apply()

    var lastEvent: Long
        get() = prefs.getLong("lastEvent", 0)
        set(v) = prefs.edit().putLong("lastEvent", v).apply()

    var serverUrl: String?
        get() = prefs.getString("server", null)
        set(v) = prefs.edit().putString("server", v).apply()

    fun isPaused(nowSec: Long = System.currentTimeMillis() / 1000) = pausedUntil == -1L || pausedUntil > nowSec

    /**
     * Stores the session the web app sent, keeping any newer key the phone
     * picked up on its own (key chain). Same lock as [updateIf].
     */
    fun mergeFromWeb(incoming: Session) = synchronized(LOCK) {
        val cur = session
        val next = if (cur != null && cur.circleId == incoming.circleId && cur.memberId == incoming.memberId && cur.epoch > incoming.epoch) {
            incoming.copy(keys = cur.keys + incoming.keys, epoch = cur.epoch)
        } else {
            incoming
        }
        put("session", next.toJson().toString())
    }

    fun clear() = synchronized(LOCK) {
        prefs.edit().clear().commit()
        Unit
    }

    companion object {
        private const val ALIAS = "everyonehome-session"
        private val LOCK = Any()
    }
}
