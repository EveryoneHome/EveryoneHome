import Foundation

/// A place of the circle: a circle on the map, in metres.
struct Place: Codable, Equatable {
    let id: String
    let name: String
    let lat: Double
    let lon: Double
    let r: Double
}

struct Fix: Equatable {
    let lat: Double
    let lon: Double
    var acc: Double = 0
    let t: Int
}

struct Change: Equatable {
    let type: String // "arrive" or "leave"
    let place: String
}

/// Distance in metres (haversine).
func distance(_ aLat: Double, _ aLon: Double, _ bLat: Double, _ bLon: Double) -> Double {
    let r = 6_371_000.0
    let dLat = (bLat - aLat) * .pi / 180
    let dLon = (bLon - aLon) * .pi / 180
    let h = sin(dLat / 2) * sin(dLat / 2) + cos(aLat * .pi / 180) * cos(bLat * .pi / 180) * sin(dLon / 2) * sin(dLon / 2)
    return 2 * r * asin(sqrt(h))
}

/// Places evaluated on the phone, with the same rules as web/src/lib/geo.ts
/// and the Android app: arrive when inside with a good enough fix, leave only
/// once clearly outside (radius plus 30%, at least 40 m).
final class Fence {
    var places: [Place]
    var current: String?
    var since: Int = 0

    init(places: [Place] = []) { self.places = places }

    private func placeAt(_ f: Fix) -> Place? {
        places
            .filter { distance(f.lat, f.lon, $0.lat, $0.lon) <= $0.r }
            .min { distance(f.lat, f.lon, $0.lat, $0.lon) < distance(f.lat, f.lon, $1.lat, $1.lon) }
    }

    func update(_ f: Fix) -> Change? {
        let inside = placeAt(f)
        if let cur = current {
            let p = places.first { $0.id == cur }
            if let p = p, distance(f.lat, f.lon, p.lat, p.lon) <= p.r + max(40, p.r * 0.3) { return nil }
            // Forget the old place first: if this fix is already in another
            // place, the next one says so ("left school", then "arrived").
            current = nil
            since = f.t
            if p != nil { return Change(type: "leave", place: cur) }
            // The place was removed: nothing to say about it, maybe about this one.
        }
        if let inside = inside, f.acc <= max(100, inside.r) {
            current = inside.id
            since = f.t
            return Change(type: "arrive", place: inside.id)
        }
        return nil
    }

    /// Everything one fix means: a leave, an arrival, or both (one place straight into the next).
    func changes(_ f: Fix) -> [Change] {
        guard let first = update(f) else { return [] }
        if first.type == "leave", let then = update(f) { return [first, then] }
        return [first]
    }
}

enum Util {
    /// "home.example.org" → "https://home.example.org"; nil if it is not an address.
    static func normalizeServer(_ raw: String) -> String? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while s.hasSuffix("/") { s.removeLast() }
        if s.isEmpty || s.contains(" ") { return nil }
        if !s.hasPrefix("https://") && !s.hasPrefix("http://") { s = "https://" + s }
        guard let u = URL(string: s), let host = u.host, !host.isEmpty else { return nil }
        return s
    }
}
