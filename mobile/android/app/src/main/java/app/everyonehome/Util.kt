package app.everyonehome

object Util {
    /** "home.example.org" → "https://home.example.org"; null if it is not an address. */
    fun normalizeServer(raw: String): String? {
        var s = raw.trim().trimEnd('/')
        if (s.isEmpty() || s.contains(' ')) return null
        if (!s.startsWith("https://") && !s.startsWith("http://")) s = "https://$s"
        val u = runCatching { java.net.URI(s) }.getOrNull() ?: return null
        if (u.host.isNullOrEmpty()) return null
        return s
    }
}
