package app.everyonehome

/**
 * Notification texts, the same words as the web app (web/src/i18n). Warm and
 * plain: someone arrived, someone is okay, someone needs help.
 */
object Texts {
    private val table = mapOf(
        "en" to mapOf(
            "arrive" to "{name} arrived at {place}",
            "leave" to "{name} left {place}",
            "home" to "{name} is home",
            "okay" to "{name} is okay",
            "onway" to "{name} is on the way home",
            "sos" to "{name} needs help",
            "sos_end" to "{name} is okay now",
            "ping" to "{name} would like to know how you are",
            "reply_okay" to "I’m okay",
            "sharing" to "Sharing with your circle",
            "sharing_paused" to "Sharing is paused",
            "sharing_sos" to "Asking your circle for help",
            "pause_hour" to "Pause for 1 hour",
            "resume" to "Share again",
            "channel_updates" to "Updates from your circle",
            "channel_sos" to "Help requests",
            "channel_sharing" to "Sharing your location",
        ),
        "it" to mapOf(
            "arrive" to "{place}: arrivo di {name}",
            "leave" to "{place}: uscita di {name}",
            "home" to "{name} è a casa",
            "okay" to "{name} sta bene",
            "onway" to "{name} sta tornando a casa",
            "sos" to "{name} ha bisogno di aiuto",
            "sos_end" to "{name} ora sta bene",
            "ping" to "{name} vorrebbe sapere come stai",
            "reply_okay" to "Sto bene",
            "sharing" to "Condividi con la tua cerchia",
            "sharing_paused" to "Condivisione in pausa",
            "sharing_sos" to "Stai chiedendo aiuto alla tua cerchia",
            "pause_hour" to "Pausa per 1 ora",
            "resume" to "Condividi di nuovo",
            "channel_updates" to "Novità dalla tua cerchia",
            "channel_sos" to "Richieste di aiuto",
            "channel_sharing" to "Condivisione della posizione",
        ),
        "de" to mapOf(
            "arrive" to "{place}: {name} ist angekommen",
            "leave" to "{place}: {name} ist gegangen",
            "home" to "{name} ist zu Hause",
            "okay" to "{name} geht es gut",
            "onway" to "{name} ist auf dem Heimweg",
            "sos" to "{name} braucht Hilfe",
            "sos_end" to "{name} geht es wieder gut",
            "ping" to "{name} möchte wissen, wie es dir geht",
            "reply_okay" to "Mir geht es gut",
            "sharing" to "Du teilst mit deinem Kreis",
            "sharing_paused" to "Teilen ist pausiert",
            "sharing_sos" to "Du bittest deinen Kreis um Hilfe",
            "pause_hour" to "1 Stunde pausieren",
            "resume" to "Wieder teilen",
            "channel_updates" to "Neues aus deinem Kreis",
            "channel_sos" to "Hilferufe",
            "channel_sharing" to "Standort teilen",
        ),
    )

    fun t(lang: String, key: String, vararg args: Pair<String, String>): String {
        var s = table[lang]?.get(key) ?: table.getValue("en")[key] ?: key
        for ((k, v) in args) s = s.replace("{$k}", v)
        return s
    }

    /** All languages share the same keys (checked by a unit test). */
    fun keys(lang: String): Set<String> = table[lang]?.keys ?: emptySet()

    /**
     * The text for an event body, or null when it should not notify: our own
     * events, "seen", and a "ping" meant for someone else.
     */
    fun describe(lang: String, type: String, who: String, place: String?, target: String?, me: String): String? = when (type) {
        "arrive", "leave" -> t(lang, type, "name" to who, "place" to (place ?: ""))
        "home", "okay", "onway", "sos", "sos_end" -> t(lang, type, "name" to who)
        "ping" -> if (target == me) t(lang, "ping", "name" to who) else null
        else -> null
    }
}
