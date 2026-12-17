package app.everyonehome.crypto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFails
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class VectorsTest {
    private val v = JSONObject(File(System.getProperty("vectors")).readText())
    private fun hex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    @Test fun seal() {
        val arr = v.getJSONArray("seal")
        for (i in 0 until arr.length()) {
            val x = arr.getJSONObject(i)
            val key = hex(x.getString("key_hex"))
            val got = EhCrypto.seal(key, x.getInt("epoch"), x.getString("purpose"), x.getString("circle_id"), x.getString("plaintext").toByteArray(), hex(x.getString("nonce_hex")))
            assertEquals(x.getString("sealed"), got, x.getString("name"))
            assertEquals(x.getString("plaintext"), EhCrypto.openString(key, x.getString("purpose"), x.getString("circle_id"), got))
            assertEquals(x.getInt("epoch"), EhCrypto.epochOf(got))
        }
    }

    @Test fun reject() {
        val arr = v.getJSONArray("reject")
        for (i in 0 until arr.length()) {
            val x = arr.getJSONObject(i)
            assertFails(x.getString("name")) { EhCrypto.open(hex(x.getString("key_hex")), x.getString("purpose"), x.getString("circle_id"), x.getString("sealed")) }
        }
    }

    @Test fun wrap() {
        val arr = v.getJSONArray("wrap")
        for (i in 0 until arr.length()) {
            val x = arr.getJSONObject(i)
            val eph = EhCrypto.deviceKeyFromScalar(hex(x.getString("ephemeral_private_hex")), EhCrypto.unb64u(x.getString("ephemeral_public")))
            val got = EhCrypto.wrap(hex(x.getString("circle_key_hex")), x.getString("recipient_public"), x.getString("circle_id"), x.getInt("epoch"), eph, hex(x.getString("nonce_hex")))
            assertEquals(x.getString("wrapped"), got, x.getString("name"))
            val recip = EhCrypto.deviceKeyFromScalar(hex(x.getString("recipient_private_hex")), EhCrypto.unb64u(x.getString("recipient_public")))
            assertContentEquals(hex(x.getString("circle_key_hex")), EhCrypto.unwrap(recip, got, x.getString("circle_id"), x.getInt("epoch")))
            assertFails { EhCrypto.unwrap(recip, got, x.getString("circle_id"), x.getInt("epoch") + 1) }
        }
    }

    @Test fun recovery() {
        val x = v.getJSONArray("recovery").getJSONObject(0)
        assertEquals(x.getString("normalized"), EhCrypto.normalizeRecoveryCode(x.getString("code")))
        val got = EhCrypto.sealRecovery(x.getString("code"), hex(x.getString("circle_key_hex")), x.getInt("epoch"), x.getString("circle_id"), hex(x.getString("salt_hex")), hex(x.getString("nonce_hex")))
        assertEquals(x.getString("sealed"), got)
        val (key, epoch) = EhCrypto.openRecovery("abcd efgh jkmn pqrs tvw0", got, x.getString("circle_id"))
        assertEquals(x.getInt("epoch"), epoch)
        assertContentEquals(hex(x.getString("circle_key_hex")), key)
    }

    @Test fun roundTrips() {
        val dk = EhCrypto.newDeviceKey()
        val again = EhCrypto.deviceKeyFromScalar(dk.scalar, dk.publicRaw)
        val ck = EhCrypto.newCircleKey()
        assertContentEquals(ck, EhCrypto.unwrap(again, EhCrypto.wrap(ck, dk.publicB64, "c_x", 3), "c_x", 3))
        val inv = EhCrypto.parseInvite("https://home.example:8443/eh/join#t=tok&e=2&k=${EhCrypto.b64u(ck)}&c=c_abc&n=${EhCrypto.b64u("Rossi".toByteArray())}")
        assertNotNull(inv)
        assertEquals("https://home.example:8443/eh", inv.server)
        assertEquals("Rossi", inv.name)
        assertEquals("c_abc", inv.circleId)
        assertNull(EhCrypto.parseInvite("https://x/join#t=a"))
        assertEquals("p_1" to "PUB", EhCrypto.parsePairing("everyonehome-pair:v1:p_1:PUB"))
    }
}
