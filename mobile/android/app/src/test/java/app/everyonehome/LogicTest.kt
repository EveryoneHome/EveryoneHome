package app.everyonehome

import app.everyonehome.crypto.EhCrypto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LogicTest {
    private val school = Place("p_school", "School", 45.0, 9.0, 100.0)

    // ~111 m per 0.001 degree of latitude.
    private fun at(dLat: Double, t: Long, acc: Double = 10.0) = Fix(45.0 + dLat, 9.0, acc, t)

    @Test
    fun arriveAndLeaveWithHysteresis() {
        val f = Fence(listOf(school))
        assertNull(f.update(at(0.005, 1)))
        assertEquals(Change("arrive", "p_school"), f.update(at(0.0, 2)))
        assertEquals("p_school", f.current)
        // Just outside the radius, inside the margin: still there.
        assertNull(f.update(at(0.0011, 3)))
        assertEquals(Change("leave", "p_school"), f.update(at(0.003, 4)))
        assertNull(f.current)
    }

    @Test
    fun straightIntoTheNextPlace() {
        val gym = Place("p_gym", "Gym", 45.004, 9.0, 100.0)
        val f = Fence(listOf(school, gym))
        assertEquals(Change("arrive", "p_school"), f.update(at(0.0, 1)))
        assertEquals(listOf(Change("leave", "p_school"), Change("arrive", "p_gym")), f.changes(at(0.004, 2)))
        assertEquals(emptyList<Change>(), f.changes(at(0.004, 3)))
    }

    @Test
    fun onlyChainedKeysAreAccepted() {
        val c = "c_test"
        val k1 = EhCrypto.newCircleKey()
        val k2 = EhCrypto.newCircleKey()
        val fake = EhCrypto.newCircleKey()
        val link = EhCrypto.seal(k1, 1, "keychain", c, k2)
        val ok = KeyChain.accept(mapOf(1 to k1), mapOf(2 to k2), mapOf(2 to link), c)
        assertTrue(ok[2]!!.contentEquals(k2))
        // A key the server wrapped itself: no old key vouches for it.
        val forged = KeyChain.accept(mapOf(1 to k1), mapOf(2 to fake), mapOf(2 to EhCrypto.seal(fake, 1, "keychain", c, fake)), c)
        assertNull(forged[2])
        assertNull(KeyChain.accept(mapOf(1 to k1), mapOf(2 to k2), emptyMap(), c)[2])
        // Older keys count only when their link opens to the key we trust.
        assertTrue(KeyChain.accept(mapOf(2 to k2), mapOf(1 to k1), mapOf(2 to link), c)[1]!!.contentEquals(k1))
        assertNull(KeyChain.accept(mapOf(2 to k2), mapOf(1 to fake), mapOf(2 to link), c)[1])
    }

    @Test
    fun badFixDoesNotArrive() {
        val f = Fence(listOf(school))
        assertNull(f.update(at(0.0, 1, acc = 500.0)))
    }

    @Test
    fun deletedPlaceLeavesQuietly() {
        val f = Fence(listOf(school))
        f.update(at(0.0, 1))
        f.places = emptyList()
        assertNull(f.update(at(0.0, 2)))
        assertNull(f.current)
    }

    @Test
    fun textsInEveryLanguage() {
        val en = Texts.keys("en")
        for (l in listOf("it", "de")) assertEquals(en, Texts.keys(l))
        assertEquals("Scuola: arrivo di Giulia", Texts.describe("it", "arrive", "Giulia", "Scuola", null, "m_me"))
        assertEquals("Giulia needs help", Texts.describe("en", "sos", "Giulia", null, null, "m_me"))
        assertNull(Texts.describe("en", "ping", "Giulia", null, "m_other", "m_me"))
        assertEquals("Giulia would like to know how you are", Texts.describe("en", "ping", "Giulia", null, "m_me", "m_me"))
        assertNull(Texts.describe("en", "seen", "Giulia", null, null, "m_me"))
    }

    @Test
    fun noSurveillanceWords() {
        val banned = listOf("track", "monitor", "control", "spy", "watch", "controll", "überwach", "kontroll", "sorvegli", "tracci")
        for (l in listOf("en", "it", "de")) for (k in Texts.keys(l)) {
            val s = Texts.t(l, k).lowercase()
            assertTrue("$l/$k: $s", banned.none { s.contains(it) })
        }
    }

    @Test
    fun serverAddresses() {
        assertEquals("https://home.example.org", Util.normalizeServer(" home.example.org/ "))
        assertEquals("http://10.0.2.2:8080", Util.normalizeServer("http://10.0.2.2:8080"))
        assertNull(Util.normalizeServer("not an address"))
        assertNull(Util.normalizeServer(""))
    }
}
