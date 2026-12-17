import Foundation
import Security
import EveryoneHomeCrypto

/// What the native side needs to share a location without the web app open.
struct Session: Codable, Equatable {
    let server: String
    let token: String
    let circleId: String
    let memberId: String
    let epoch: Int
    let keys: [String: String] // epoch -> b64u circle key
    let role: String
    /// This device's private scalar and public key (b64u), to unwrap new circle keys.
    var deviceD: String? = nil
    var devicePub: String? = nil

    var key: Data? { keys[String(epoch)].flatMap { try? EhCrypto.unb64u($0) } }
}

/// Keeps the session in the Keychain (this device only, after first unlock,
/// so region events can read it in the background) and small settings in
/// UserDefaults.
final class SessionStore {
    static let shared = SessionStore()
    private let service = "app.everyonehome.session"
    private let defaults = UserDefaults.standard

    var session: Session? {
        get {
            let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecReturnData as String: true]
            var out: AnyObject?
            guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
            return try? JSONDecoder().decode(Session.self, from: d)
        }
        set {
            let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
            SecItemDelete(base as CFDictionary)
            guard let v = newValue, let d = try? JSONEncoder().encode(v) else { return }
            var add = base
            add[kSecValueData as String] = d
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    var places: [Place] {
        get { (defaults.data(forKey: "places")).flatMap { try? JSONDecoder().decode([Place].self, from: $0) } ?? [] }
        set { defaults.set(try? JSONEncoder().encode(newValue), forKey: "places") }
    }

    var serverURL: String? {
        get { defaults.string(forKey: "server") }
        set { defaults.set(newValue, forKey: "server") }
    }

    /// Unix seconds until which sharing is paused; -1 until resumed; 0 sharing.
    var pausedUntil: Int {
        get { defaults.integer(forKey: "paused") }
        set { defaults.set(newValue, forKey: "paused") }
    }

    var sos: Bool {
        get { defaults.bool(forKey: "sos") }
        set { defaults.set(newValue, forKey: "sos") }
    }

    var currentPlace: String? {
        get { defaults.string(forKey: "place") }
        set { defaults.set(newValue, forKey: "place") }
    }

    var placeSince: Int {
        get { defaults.integer(forKey: "since") }
        set { defaults.set(newValue, forKey: "since") }
    }

    func isPaused(now: Int = Int(Date().timeIntervalSince1970)) -> Bool {
        pausedUntil == -1 || pausedUntil > now
    }

    private let lock = NSLock()

    /// Changes the stored session only if it is still the one signed in with
    /// `token`: a background key refresh must not bring back a signed-out
    /// session. Returns the stored session after the change.
    @discardableResult
    func update(ifToken token: String, _ change: (Session) -> Session) -> Session? {
        lock.lock()
        defer { lock.unlock() }
        guard let now = session, now.token == token else { return nil }
        let next = change(now)
        session = next
        return next
    }

    func clear() {
        lock.lock()
        session = nil
        lock.unlock()
        for k in ["places", "server", "paused", "sos", "place", "since"] { defaults.removeObject(forKey: k) }
    }
}
