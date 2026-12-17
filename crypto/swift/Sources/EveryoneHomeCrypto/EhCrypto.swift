import CommonCrypto
import CryptoKit
import Foundation

/// Swift implementation of spec/crypto.md, with CryptoKit and CommonCrypto only.
public enum EhCrypto {
    public static let sealPrefix = "enc:v1:"
    public static let wrapPrefix = "wrap:v1:"
    public static let recoveryPrefix = "rec:v1:"
    public static let recoveryIterations: UInt32 = 310_000

    public enum Failure: Error { case format, auth }

    public static func b64u(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    public static func unb64u(_ s: String) throws -> Data {
        guard s.range(of: "^[A-Za-z0-9_-]*$", options: .regularExpression) != nil else { throw Failure.format }
        var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while t.count % 4 != 0 { t += "=" }
        guard let d = Data(base64Encoded: t) else { throw Failure.format }
        return d
    }

    public static func random(_ n: Int) -> Data {
        var d = Data(count: n)
        _ = d.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, n, $0.baseAddress!) }
        return d
    }

    public static func newCircleKey() -> Data { random(32) }

    public static func aad(_ purpose: String, _ circleId: String) -> Data { Data("everyonehome:v1:\(purpose):\(circleId)".utf8) }

    public static func seal(key: Data, epoch: Int, purpose: String, circleId: String, plaintext: Data, nonce: Data = random(12)) throws -> String {
        let box = try AES.GCM.seal(plaintext, using: SymmetricKey(data: key), nonce: AES.GCM.Nonce(data: nonce), authenticating: aad(purpose, circleId))
        return "\(sealPrefix)\(epoch):" + b64u(nonce + box.ciphertext + box.tag)
    }

    static func parts(_ sealed: String) throws -> (Int, Data) {
        guard sealed.hasPrefix(sealPrefix) else { throw Failure.format }
        let rest = sealed.dropFirst(sealPrefix.count)
        guard let i = rest.firstIndex(of: ":"), let epoch = Int(rest[..<i]) else { throw Failure.format }
        let raw = try unb64u(String(rest[rest.index(after: i)...]))
        guard raw.count >= 28 else { throw Failure.format }
        return (epoch, raw)
    }

    public static func epoch(of sealed: String) throws -> Int { try parts(sealed).0 }

    public static func open(key: Data, purpose: String, circleId: String, sealed: String) throws -> Data {
        let (_, raw) = try parts(sealed)
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: raw.prefix(12)), ciphertext: raw.dropFirst(12).dropLast(16), tag: raw.suffix(16))
        do { return try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: aad(purpose, circleId)) } catch { throw Failure.auth }
    }

    // MARK: device keys

    public struct DeviceKey {
        public let privateKey: P256.KeyAgreement.PrivateKey
        public init(_ k: P256.KeyAgreement.PrivateKey = .init()) { privateKey = k }
        public init(scalar: Data) throws { privateKey = try .init(rawRepresentation: scalar) }
        public var publicRaw: Data { privateKey.publicKey.x963Representation }
        public var publicB64: String { b64u(publicRaw) }
        public var scalar: Data { privateKey.rawRepresentation }
    }

    static func kek(_ shared: SharedSecret, eph: Data, recip: Data, circleId: String, epoch: Int) -> SymmetricKey {
        shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: eph + recip, sharedInfo: Data("everyonehome:v1:wrap:\(circleId):\(epoch)".utf8), outputByteCount: 32)
    }

    public static func wrap(circleKey: Data, recipientPublic: String, circleId: String, epoch: Int, ephemeral: DeviceKey = DeviceKey(), nonce: Data = random(12)) throws -> String {
        let recip = try unb64u(recipientPublic)
        let pub = try P256.KeyAgreement.PublicKey(x963Representation: recip)
        let shared = try ephemeral.privateKey.sharedSecretFromKeyAgreement(with: pub)
        let box = try AES.GCM.seal(circleKey, using: kek(shared, eph: ephemeral.publicRaw, recip: recip, circleId: circleId, epoch: epoch), nonce: AES.GCM.Nonce(data: nonce))
        return wrapPrefix + b64u(ephemeral.publicRaw + nonce + box.ciphertext + box.tag)
    }

    public static func unwrap(device: DeviceKey, wrapped: String, circleId: String, epoch: Int) throws -> Data {
        guard wrapped.hasPrefix(wrapPrefix) else { throw Failure.format }
        let raw = try unb64u(String(wrapped.dropFirst(wrapPrefix.count)))
        guard raw.count == 65 + 12 + 32 + 16 else { throw Failure.format }
        let eph = raw.prefix(65)
        let shared = try device.privateKey.sharedSecretFromKeyAgreement(with: P256.KeyAgreement.PublicKey(x963Representation: eph))
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: raw.subdata(in: 65 ..< 77)), ciphertext: raw.subdata(in: 77 ..< 109), tag: raw.suffix(16))
        do { return try AES.GCM.open(box, using: kek(shared, eph: Data(eph), recip: device.publicRaw, circleId: circleId, epoch: epoch)) } catch { throw Failure.auth }
    }

    // MARK: recovery codes

    static let crockford = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")

    public static func newRecoveryCode() -> String {
        var s = ""
        for (i, b) in random(20).enumerated() {
            if i > 0 && i % 4 == 0 { s += "-" }
            s.append(crockford[Int(b) % 32])
        }
        return s
    }

    public static func normalizeRecoveryCode(_ code: String) -> String {
        var s = ""
        for c in code.uppercased() {
            if c == "O" { s += "0" } else if c == "I" || c == "L" { s += "1" } else if crockford.contains(c) { s.append(c) }
        }
        return s
    }

    static func pbkdf2(_ code: String, salt: Data) -> Data {
        let pw = Array(normalizeRecoveryCode(code).utf8)
        var out = Data(count: 32)
        _ = out.withUnsafeMutableBytes { o in
            salt.withUnsafeBytes { s in
                CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), pw.map { Int8(bitPattern: $0) }, pw.count,
                                     s.bindMemory(to: UInt8.self).baseAddress, salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                                     recoveryIterations, o.bindMemory(to: UInt8.self).baseAddress, 32)
            }
        }
        return out
    }

    public static func sealRecovery(code: String, circleKey: Data, epoch: Int, circleId: String, salt: Data = random(16), nonce: Data = random(12)) throws -> String {
        var pt = Data()
        withUnsafeBytes(of: UInt32(epoch).bigEndian) { pt.append(contentsOf: $0) }
        pt.append(circleKey)
        let box = try AES.GCM.seal(pt, using: SymmetricKey(data: pbkdf2(code, salt: salt)), nonce: AES.GCM.Nonce(data: nonce), authenticating: aad("recovery", circleId))
        return recoveryPrefix + b64u(salt + nonce + box.ciphertext + box.tag)
    }

    public static func openRecovery(code: String, sealed: String, circleId: String) throws -> (key: Data, epoch: Int) {
        guard sealed.hasPrefix(recoveryPrefix) else { throw Failure.format }
        let raw = try unb64u(String(sealed.dropFirst(recoveryPrefix.count)))
        guard raw.count == 16 + 12 + 36 + 16 else { throw Failure.format }
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: raw.subdata(in: 16 ..< 28)), ciphertext: raw.subdata(in: 28 ..< 64), tag: raw.suffix(16))
        let pt: Data
        do { pt = try AES.GCM.open(box, using: SymmetricKey(data: pbkdf2(code, salt: raw.prefix(16))), authenticating: aad("recovery", circleId)) } catch { throw Failure.auth }
        let epoch = pt.prefix(4).reduce(0) { $0 << 8 | Int($1) }
        return (pt.suffix(32), epoch)
    }

    // MARK: invite links and pairing codes

    public struct Invite: Equatable {
        public let server: String, token: String, epoch: Int, key: Data, name: String?, circleId: String?
    }

    public static func parseInvite(_ url: String) -> Invite? {
        guard let u = URLComponents(string: url), let scheme = u.scheme, scheme == "https" || scheme == "http",
              let host = u.host, u.path.hasSuffix("/join"), let frag = u.fragment else { return nil }
        var q: [String: String] = [:]
        for part in frag.split(separator: "&") {
            let kv = part.split(separator: "=", maxSplits: 1).map(String.init)
            if kv.count == 2 { q[kv[0]] = kv[1].removingPercentEncoding ?? kv[1] }
        }
        guard let t = q["t"], let e = q["e"].flatMap(Int.init), let k = q["k"], let key = try? unb64u(k), key.count == 32 else { return nil }
        let port = u.port.map { ":\($0)" } ?? ""
        let base = String(u.path.dropLast("/join".count))
        let name = q["n"].flatMap { try? unb64u($0) }.flatMap { String(data: $0, encoding: .utf8) }
        return Invite(server: "\(scheme)://\(host)\(port)\(base)", token: t, epoch: e, key: key, name: name, circleId: q["c"])
    }

    public static let pairPrefix = "everyonehome-pair:v1:"

    public static func parsePairing(_ code: String) -> (id: String, publicKey: String)? {
        guard code.hasPrefix(pairPrefix) else { return nil }
        let p = code.dropFirst(pairPrefix.count).split(separator: ":").map(String.init)
        return p.count == 2 ? (p[0], p[1]) : nil
    }
}
