import CoreLocation
import EveryoneHomeCrypto
import Foundation
import UIKit

/// Shares this iPhone's location with the circle, also when the app is closed:
/// significant location changes (about 500 m, very light on the battery) and
/// region monitoring for up to 20 places, which iOS keeps watching even when
/// the app isn't running. Everything is sealed here before it leaves.
final class Location: NSObject, CLLocationManagerDelegate {
    static let shared = Location()
    private let manager = CLLocationManager()
    private let store = SessionStore.shared
    private let fence = Fence()
    private var lastSent: Fix?
    var onPermission: ((String) -> Void)?

    override init() {
        super.init()
        manager.delegate = self
        manager.pausesLocationUpdatesAutomatically = true
        manager.activityType = .other
        fence.places = store.places
        fence.current = store.currentPlace
        fence.since = store.placeSince
    }

    var permission: String {
        switch manager.authorizationStatus {
        case .authorizedAlways: return "always"
        case .authorizedWhenInUse: return "foreground"
        case .denied, .restricted: return "denied"
        default: return "unknown"
        }
    }

    /// Asked step by step: first "while using", then "always", each after the
    /// web app explained why.
    func request() {
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse: manager.requestAlwaysAuthorization()
        case .denied, .restricted:
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        default: start()
        }
    }

    func start() {
        guard store.session != nil else { return }
        let st = manager.authorizationStatus
        guard st == .authorizedAlways || st == .authorizedWhenInUse else { return }
        if st == .authorizedAlways {
            manager.allowsBackgroundLocationUpdates = true
            manager.startMonitoringSignificantLocationChanges()
        }
        if store.sos {
            // During an SOS: continuous updates, shown with the blue indicator.
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.distanceFilter = 10
            manager.showsBackgroundLocationIndicator = true
            manager.startUpdatingLocation()
        } else {
            manager.stopUpdatingLocation()
            manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
            manager.requestLocation()
        }
        syncRegions()
    }

    func stop() {
        manager.stopUpdatingLocation()
        manager.stopMonitoringSignificantLocationChanges()
        for r in manager.monitoredRegions { manager.stopMonitoring(for: r) }
    }

    func setPlaces(_ places: [Place]) {
        store.places = places
        fence.places = places
        syncRegions()
    }

    /// iOS watches at most 20 regions per app: the 20 places closest to us.
    private func syncRegions() {
        guard manager.authorizationStatus == .authorizedAlways, CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self) else { return }
        let here = manager.location
        let wanted = store.places.sorted { a, b in
            guard let h = here else { return a.id < b.id }
            return distance(h.coordinate.latitude, h.coordinate.longitude, a.lat, a.lon) < distance(h.coordinate.latitude, h.coordinate.longitude, b.lat, b.lon)
        }.prefix(20)
        let ids = Set(wanted.map { $0.id })
        for r in manager.monitoredRegions where !ids.contains(r.identifier) { manager.stopMonitoring(for: r) }
        let have = Set(manager.monitoredRegions.map { $0.identifier })
        for p in wanted where !have.contains(p.id) {
            let r = CLCircularRegion(center: CLLocationCoordinate2D(latitude: p.lat, longitude: p.lon), radius: max(100, min(p.r, manager.maximumRegionMonitoringDistance)), identifier: p.id)
            r.notifyOnEntry = true
            r.notifyOnExit = true
            manager.startMonitoring(for: r)
        }
    }

    // MARK: CLLocationManagerDelegate

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        onPermission?(permission)
        start()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last else { return }
        let fix = Fix(lat: l.coordinate.latitude, lon: l.coordinate.longitude, acc: l.horizontalAccuracy, t: Int(l.timestamp.timeIntervalSince1970))
        let prev = lastSent
        if let p = prev, !store.sos, fix.t - p.t < 60, distance(p.lat, p.lon, fix.lat, fix.lon) < 30 { return }
        lastSent = fix
        share(fix, prev: prev)
    }

    func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        // Region events wake the app; ask for a fresh fix to confirm with the fence.
        manager.requestLocation()
    }

    func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        manager.requestLocation()
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    // MARK: sharing

    private func share(_ fix: Fix, prev: Fix?) {
        guard let s0 = store.session, s0.key != nil, s0.role != "viewer", !store.isPaused() else { return }
        let changes = fence.changes(fix)
        store.currentPlace = fence.current
        store.placeSince = fence.since
        UIDevice.current.isBatteryMonitoringEnabled = true
        let level = UIDevice.current.batteryLevel
        let charging = UIDevice.current.batteryState == .charging || UIDevice.current.batteryState == .full
        let moving = prev.map { distance($0.lat, $0.lon, fix.lat, fix.lon) > 80 } ?? false
        var loc: [String: Any] = [
            "charging": charging,
            "t": fix.t,
            "mode": store.sos ? "sos" : (moving ? "moving" : "still"),
        ]
        // Without "on the map", the circle gets where you are only as a place
        // ("At School"), never coordinates.
        if store.onMap || store.sos {
            loc["lat"] = (fix.lat * 1e5).rounded() / 1e5
            loc["lon"] = (fix.lon * 1e5).rounded() / 1e5
            loc["acc"] = Int(fix.acc.rounded())
        }
        if level >= 0 { loc["bat"] = Int((level * 100).rounded()) }
        if let c = fence.current {
            loc["place"] = c
            loc["since"] = fence.since
        }
        let events: [[String: Any]] = changes.map { ch in
            var body: [String: Any] = ["type": ch.type, "place": ch.place, "t": fix.t]
            if let p = store.places.first(where: { $0.id == ch.place }) { body["placeName"] = p.name }
            return body
        }
        let task = UIApplication.shared.beginBackgroundTask(withName: "share", expirationHandler: nil)
        Task {
            defer { UIApplication.shared.endBackgroundTask(task) }
            // Pick up a new circle key after a rotation, even with the app closed.
            let s = await KeyChain.refresh(s0)
            guard let key = s.key else { return }
            let net = Net(session: s)
            if let d = try? JSONSerialization.data(withJSONObject: loc),
               let sealed = try? EhCrypto.seal(key: key, epoch: s.epoch, purpose: "location", circleId: s.circleId, plaintext: d) {
                try? await net.putLocation(sealed)
            }
            for e in events {
                if let d = try? JSONSerialization.data(withJSONObject: e),
                   let sealed = try? EhCrypto.seal(key: key, epoch: s.epoch, purpose: "event", circleId: s.circleId, plaintext: d) {
                    try? await net.addEvent("alert", sealed)
                }
            }
        }
    }
}
