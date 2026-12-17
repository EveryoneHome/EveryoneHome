package app.everyonehome

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import kotlin.math.sqrt

/** A place of the circle: a circle on the map, in metres. */
data class Place(val id: String, val name: String, val lat: Double, val lon: Double, val r: Double)

/** A location fix from the phone. t is unix seconds. */
data class Fix(val lat: Double, val lon: Double, val acc: Double = 0.0, val t: Long)

/** Arrive or leave a place. */
data class Change(val type: String, val place: String)

/** Distance in metres (haversine). */
fun distance(aLat: Double, aLon: Double, bLat: Double, bLon: Double): Double {
    val r = 6371000.0
    val dLat = Math.toRadians(bLat - aLat)
    val dLon = Math.toRadians(bLon - aLon)
    val h = sin(dLat / 2) * sin(dLat / 2) + cos(Math.toRadians(aLat)) * cos(Math.toRadians(bLat)) * sin(dLon / 2) * sin(dLon / 2)
    return 2 * r * asin(sqrt(h))
}

/**
 * Geofences evaluated on the phone, the same rules as web/src/lib/geo.ts:
 * arrive when inside with a good enough fix, leave only once clearly outside
 * (radius plus 30%, at least 40 m), so a weak signal doesn't send
 * "left / arrived" twice a minute. The server never sees places in clear.
 */
class Fence(var places: List<Place> = emptyList()) {
    var current: String? = null
    var since: Long = 0

    private fun placeAt(f: Fix): Place? = places
        .filter { distance(f.lat, f.lon, it.lat, it.lon) <= it.r }
        .minByOrNull { distance(f.lat, f.lon, it.lat, it.lon) }

    fun update(f: Fix): Change? {
        val inside = placeAt(f)
        val cur = current
        if (cur != null) {
            val p = places.firstOrNull { it.id == cur }
            if (p != null && distance(f.lat, f.lon, p.lat, p.lon) <= p.r + max(40.0, p.r * 0.3)) return null
            // Forget the old place first: if this fix is already in another
            // place, the next one says so ("left school", then "arrived").
            current = null
            since = f.t
            if (p != null) return Change("leave", cur)
            // The place was removed: nothing to say about it, maybe about this one.
        }
        if (inside != null && f.acc <= max(100.0, inside.r)) {
            current = inside.id
            since = f.t
            return Change("arrive", inside.id)
        }
        return null
    }

    /** Everything one fix means: a leave, an arrival, or both (one place straight into the next). */
    fun changes(f: Fix): List<Change> {
        val first = update(f) ?: return emptyList()
        val then = if (first.type == "leave") update(f) else null
        return listOfNotNull(first, then)
    }
}
