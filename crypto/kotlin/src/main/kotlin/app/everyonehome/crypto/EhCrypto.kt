package app.everyonehome.crypto

import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/** Kotlin implementation of spec/crypto.md, using only the JDK / Android platform. */
object EhCrypto {
    const val SEAL_PREFIX = "enc:v1:"
    const val WRAP_PREFIX = "wrap:v1:"
    const val RECOVERY_PREFIX = "rec:v1:"
    const val RECOVERY_ITERATIONS = 310000
    private val rng = SecureRandom()
    private val sealed = Regex("^enc:v1:([0-9]{1,9}):([A-Za-z0-9_-]{38,})$")

    fun b64u(b: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
    fun unb64u(s: String): ByteArray = Base64.getUrlDecoder().decode(s)
    fun random(n: Int) = ByteArray(n).also { rng.nextBytes(it) }
    fun newCircleKey() = random(32)
    fun aad(purpose: String, circleId: String) = "everyonehome:v1:$purpose:$circleId".toByteArray()

    private fun gcm(mode: Int, key: ByteArray, nonce: ByteArray, aad: ByteArray?): Cipher {
        require(key.size == 32) { "key must be 32 bytes" }
        return Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            if (aad != null) updateAAD(aad)
        }
    }

    fun seal(key: ByteArray, epoch: Int, purpose: String, circleId: String, plaintext: ByteArray, nonce: ByteArray = random(12)): String {
        val ct = gcm(Cipher.ENCRYPT_MODE, key, nonce, aad(purpose, circleId)).doFinal(plaintext)
        return "$SEAL_PREFIX$epoch:" + b64u(nonce + ct)
    }

    fun seal(key: ByteArray, epoch: Int, purpose: String, circleId: String, json: String) = seal(key, epoch, purpose, circleId, json.toByteArray())

    fun epochOf(value: String): Int = sealed.matchEntire(value)?.groupValues?.get(1)?.toInt() ?: throw IllegalArgumentException("not sealed")

    fun open(key: ByteArray, purpose: String, circleId: String, value: String): ByteArray {
        val m = sealed.matchEntire(value) ?: throw IllegalArgumentException("not sealed")
        val raw = unb64u(m.groupValues[2])
        return gcm(Cipher.DECRYPT_MODE, key, raw.copyOfRange(0, 12), aad(purpose, circleId)).doFinal(raw, 12, raw.size - 12)
    }

    fun openString(key: ByteArray, purpose: String, circleId: String, value: String) = String(open(key, purpose, circleId, value))

    // ---- P-256 device keys ----

    private val params: ECParameterSpec by lazy {
        AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }.getParameterSpec(ECParameterSpec::class.java)
    }

    class DeviceKey(val privateKey: PrivateKey, val publicRaw: ByteArray) {
        val publicB64: String get() = b64u(publicRaw)
        /** The 32-byte private scalar, for storage in the platform keystore wrapper. */
        val scalar: ByteArray get() = fixed((privateKey as ECPrivateKey).s)
    }

    private fun fixed(n: BigInteger): ByteArray {
        val b = n.toByteArray()
        return when {
            b.size == 32 -> b
            b.size > 32 -> b.copyOfRange(b.size - 32, b.size)
            else -> ByteArray(32 - b.size) + b
        }
    }

    fun encodePublic(p: PublicKey): ByteArray {
        val w = (p as ECPublicKey).w
        return byteArrayOf(4) + fixed(w.affineX) + fixed(w.affineY)
    }

    fun decodePublic(raw: ByteArray): PublicKey {
        require(raw.size == 65 && raw[0] == 4.toByte()) { "bad public key" }
        val pt = ECPoint(BigInteger(1, raw.copyOfRange(1, 33)), BigInteger(1, raw.copyOfRange(33, 65)))
        return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(pt, params))
    }

    fun newDeviceKey(): DeviceKey {
        val kp = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), rng) }.generateKeyPair()
        return DeviceKey(kp.private, encodePublic(kp.public))
    }

    fun deviceKeyFromScalar(d: ByteArray, publicRaw: ByteArray): DeviceKey {
        val priv = KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, d), params))
        return DeviceKey(priv, publicRaw)
    }

    private fun hkdf(ikm: ByteArray, salt: ByteArray, info: ByteArray, len: Int): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(salt, "HmacSHA256"))
        val prk = mac.doFinal(ikm)
        mac.init(SecretKeySpec(prk, "HmacSHA256"))
        var t = ByteArray(0)
        val out = java.io.ByteArrayOutputStream()
        var i = 1
        while (out.size() < len) {
            mac.update(t); mac.update(info); mac.update(i.toByte())
            t = mac.doFinal(); out.write(t); i++
        }
        return out.toByteArray().copyOf(len)
    }

    private fun ecdh(priv: PrivateKey, pub: PublicKey): ByteArray =
        KeyAgreement.getInstance("ECDH").apply { init(priv); doPhase(pub, true) }.generateSecret()

    private fun kek(shared: ByteArray, ephPub: ByteArray, recipPub: ByteArray, circleId: String, epoch: Int) =
        hkdf(shared, ephPub + recipPub, "everyonehome:v1:wrap:$circleId:$epoch".toByteArray(), 32)

    fun wrap(circleKey: ByteArray, recipientPublic: String, circleId: String, epoch: Int, eph: DeviceKey = newDeviceKey(), nonce: ByteArray = random(12)): String {
        val recip = unb64u(recipientPublic)
        val k = kek(ecdh(eph.privateKey, decodePublic(recip)), eph.publicRaw, recip, circleId, epoch)
        val ct = gcm(Cipher.ENCRYPT_MODE, k, nonce, null).doFinal(circleKey)
        return WRAP_PREFIX + b64u(eph.publicRaw + nonce + ct)
    }

    fun unwrap(device: DeviceKey, wrapped: String, circleId: String, epoch: Int): ByteArray {
        require(wrapped.startsWith(WRAP_PREFIX)) { "not wrapped" }
        val raw = unb64u(wrapped.substring(WRAP_PREFIX.length))
        require(raw.size == 65 + 12 + 32 + 16) { "bad wrapped key" }
        val ephPub = raw.copyOfRange(0, 65)
        val k = kek(ecdh(device.privateKey, decodePublic(ephPub)), ephPub, device.publicRaw, circleId, epoch)
        return gcm(Cipher.DECRYPT_MODE, k, raw.copyOfRange(65, 77), null).doFinal(raw, 77, raw.size - 77)
    }

    // ---- recovery codes ----

    private const val CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

    fun normalizeRecoveryCode(code: String): String = buildString {
        for (c in code.uppercase()) when {
            c == 'O' -> append('0')
            c == 'I' || c == 'L' -> append('1')
            CROCKFORD.indexOf(c) >= 0 -> append(c)
        }
    }

    private fun recoveryKek(code: String, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(normalizeRecoveryCode(code).toCharArray(), salt, RECOVERY_ITERATIONS, 256)
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    }

    fun sealRecovery(code: String, circleKey: ByteArray, epoch: Int, circleId: String, salt: ByteArray = random(16), nonce: ByteArray = random(12)): String {
        val pt = ByteBuffer.allocate(36).putInt(epoch).put(circleKey).array()
        val ct = gcm(Cipher.ENCRYPT_MODE, recoveryKek(code, salt), nonce, aad("recovery", circleId)).doFinal(pt)
        return RECOVERY_PREFIX + b64u(salt + nonce + ct)
    }

    fun openRecovery(code: String, value: String, circleId: String): Pair<ByteArray, Int> {
        require(value.startsWith(RECOVERY_PREFIX)) { "not a recovery blob" }
        val raw = unb64u(value.substring(RECOVERY_PREFIX.length))
        val pt = gcm(Cipher.DECRYPT_MODE, recoveryKek(code, raw.copyOfRange(0, 16)), raw.copyOfRange(16, 28), aad("recovery", circleId)).doFinal(raw, 28, raw.size - 28)
        return pt.copyOfRange(4, 36) to ByteBuffer.wrap(pt, 0, 4).int
    }

    // ---- invite links and pairing codes ----

    data class Invite(val server: String, val token: String, val epoch: Int, val key: ByteArray, val name: String?, val circleId: String? = null)

    fun parseInvite(url: String): Invite? = runCatching {
        val u = java.net.URI(url)
        if (u.scheme != "https" && u.scheme != "http") return null
        val path = u.rawPath ?: return null
        if (!path.endsWith("/join")) return null
        val q = (u.rawFragment ?: return null).split("&").associate { val i = it.indexOf('='); if (i < 0) it to "" else it.substring(0, i) to java.net.URLDecoder.decode(it.substring(i + 1), "UTF-8") }
        val key = unb64u(q["k"] ?: return null)
        if (key.size != 32) return null
        val port = if (u.port > 0) ":${u.port}" else ""
        Invite("${u.scheme}://${u.host}$port${path.removeSuffix("/join")}", q["t"] ?: return null, (q["e"] ?: return null).toInt(), key, q["n"]?.let { String(unb64u(it)) }, q["c"])
    }.getOrNull()

    const val PAIR_PREFIX = "everyonehome-pair:v1:"

    fun parsePairing(code: String): Pair<String, String>? {
        if (!code.startsWith(PAIR_PREFIX)) return null
        val parts = code.removePrefix(PAIR_PREFIX).split(":")
        return if (parts.size == 2 && parts[0].isNotEmpty() && parts[1].isNotEmpty()) parts[0] to parts[1] else null
    }
}
