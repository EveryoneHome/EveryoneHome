import EveryoneHomeCrypto
import Foundation

/// The key chain, with the same rules as web/src/lib/keychain.ts: a new
/// circle key from the server counts only if the key before it vouches for it
/// (the new key sealed with the old one, purpose "keychain"). Epochs older
/// than every trusted key count only when their link opens to the next
/// trusted key.
enum KeyChain {
    static func accept(trusted: [Int: Data], candidates: [Int: Data], chain: [Int: String], circleId: String) -> [Int: Data] {
        var out = trusted
        let low = trusted.keys.min() ?? Int.max
        for e in candidates.keys.filter({ $0 < low }).sorted(by: >) {
            guard let key = candidates[e], let next = out[e + 1], let link = chain[e + 1],
                  let vouched = try? EhCrypto.open(key: key, purpose: "keychain", circleId: circleId, sealed: link),
                  vouched == next else { continue }
            out[e] = key
        }
        for e in candidates.keys.sorted() where out[e] == nil && e >= low {
            guard let key = candidates[e] else { continue }
            guard let prev = out[e - 1], let link = chain[e],
                  let vouched = try? EhCrypto.open(key: prev, purpose: "keychain", circleId: circleId, sealed: link),
                  vouched == key else { continue }
            out[e] = key
        }
        return out
    }

    /// After a rotation: unwrap the new circle key with this device's key and
    /// keep it if the chain vouches for it. Asks the server at most every 10
    /// minutes, so it can run before each background update.
    static func refresh(_ s: Session) async -> Session {
        guard let d = s.deviceD, let scalar = try? EhCrypto.unb64u(d), let dk = try? EhCrypto.DeviceKey(scalar: scalar) else { return s }
        let defaults = UserDefaults.standard
        let now = Date().timeIntervalSince1970
        if now - defaults.double(forKey: "eh.keysCheckedAt") < 600 { return s }
        defaults.set(now, forKey: "eh.keysCheckedAt")
        guard let res = try? await Net(session: s).getJSON("/me/keys") else { return s }
        let envelopes = res["envelopes"] as? [String: String] ?? [:]
        let chainRaw = res["chain"] as? [String: String] ?? [:]
        var candidates: [Int: Data] = [:]
        for (e, w) in envelopes {
            guard let n = Int(e), s.keys[e] == nil, let k = try? EhCrypto.unwrap(device: dk, wrapped: w, circleId: s.circleId, epoch: n) else { continue }
            candidates[n] = k
        }
        if candidates.isEmpty { return s }
        var trusted: [Int: Data] = [:]
        for (e, k) in s.keys { if let n = Int(e), let v = try? EhCrypto.unb64u(k) { trusted[n] = v } }
        var chain: [Int: String] = [:]
        for (e, v) in chainRaw { if let n = Int(e) { chain[n] = v } }
        let all = accept(trusted: trusted, candidates: candidates, chain: chain, circleId: s.circleId)
        guard all.count > trusted.count else { return s }
        let stored = SessionStore.shared.update(ifToken: s.token) { now in
            var keys = now.keys
            for (n, k) in all where keys[String(n)] == nil { keys[String(n)] = EhCrypto.b64u(k) }
            let top = keys.keys.compactMap { Int($0) }.max() ?? now.epoch
            return Session(server: now.server, token: now.token, circleId: now.circleId, memberId: now.memberId, epoch: max(now.epoch, top), keys: keys, role: now.role, deviceD: now.deviceD, devicePub: now.devicePub)
        }
        return stored ?? s
    }
}
