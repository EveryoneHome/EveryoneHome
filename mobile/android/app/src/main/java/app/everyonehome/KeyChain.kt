package app.everyonehome

import app.everyonehome.crypto.EhCrypto

/**
 * The key chain, with the same rules as web/src/lib/keychain.ts: a new circle
 * key from the server counts only if the key before it vouches for it (the
 * new key sealed with the old one, purpose "keychain"). Epochs older than
 * every trusted key count only when their link opens to the next trusted key.
 */
object KeyChain {
    fun accept(trusted: Map<Int, ByteArray>, candidates: Map<Int, ByteArray>, chain: Map<Int, String>, circleId: String): Map<Int, ByteArray> {
        val out = trusted.toMutableMap()
        val low = trusted.keys.minOrNull() ?: Int.MAX_VALUE
        for (e in candidates.keys.filter { it < low }.sortedDescending()) {
            val next = out[e + 1] ?: continue
            val link = chain[e + 1] ?: continue
            val key = candidates.getValue(e)
            val vouched = runCatching { EhCrypto.open(key, "keychain", circleId, link) }.getOrNull() ?: continue
            if (vouched.contentEquals(next)) out[e] = key
        }
        for (e in candidates.keys.sorted()) {
            if (out.containsKey(e) || e < low) continue
            val key = candidates.getValue(e)
            val prev = out[e - 1] ?: continue
            val link = chain[e] ?: continue
            val vouched = runCatching { EhCrypto.open(prev, "keychain", circleId, link) }.getOrNull() ?: continue
            if (vouched.contentEquals(key)) out[e] = key
        }
        return out
    }
}
