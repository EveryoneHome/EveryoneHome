import EveryoneHomeCrypto
import XCTest

final class VectorsTests: XCTestCase {
    var v: [String: Any] = [:]

    override func setUpWithError() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../spec/vectors.json").standardized
        v = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
    }

    func hex(_ s: Any?) -> Data {
        let s = s as! String
        var d = Data()
        var i = s.startIndex
        while i < s.endIndex { let j = s.index(i, offsetBy: 2); d.append(UInt8(s[i ..< j], radix: 16)!); i = j }
        return d
    }

    func list(_ k: String) -> [[String: Any]] { v[k] as! [[String: Any]] }

    func testSeal() throws {
        for x in list("seal") {
            let pt = Data((x["plaintext"] as! String).utf8)
            let got = try EhCrypto.seal(key: hex(x["key_hex"]), epoch: x["epoch"] as! Int, purpose: x["purpose"] as! String, circleId: x["circle_id"] as! String, plaintext: pt, nonce: hex(x["nonce_hex"]))
            XCTAssertEqual(got, x["sealed"] as! String, x["name"] as! String)
            XCTAssertEqual(try EhCrypto.open(key: hex(x["key_hex"]), purpose: x["purpose"] as! String, circleId: x["circle_id"] as! String, sealed: got), pt)
            XCTAssertEqual(try EhCrypto.epoch(of: got), x["epoch"] as! Int)
        }
    }

    func testReject() {
        for x in list("reject") {
            XCTAssertThrowsError(try EhCrypto.open(key: hex(x["key_hex"]), purpose: x["purpose"] as! String, circleId: x["circle_id"] as! String, sealed: x["sealed"] as! String), x["name"] as! String)
        }
    }

    func testWrap() throws {
        for x in list("wrap") {
            let eph = try EhCrypto.DeviceKey(scalar: hex(x["ephemeral_private_hex"]))
            XCTAssertEqual(eph.publicB64, x["ephemeral_public"] as! String)
            let got = try EhCrypto.wrap(circleKey: hex(x["circle_key_hex"]), recipientPublic: x["recipient_public"] as! String, circleId: x["circle_id"] as! String, epoch: x["epoch"] as! Int, ephemeral: eph, nonce: hex(x["nonce_hex"]))
            XCTAssertEqual(got, x["wrapped"] as! String, x["name"] as! String)
            let recip = try EhCrypto.DeviceKey(scalar: hex(x["recipient_private_hex"]))
            XCTAssertEqual(try EhCrypto.unwrap(device: recip, wrapped: got, circleId: x["circle_id"] as! String, epoch: x["epoch"] as! Int), hex(x["circle_key_hex"]))
            XCTAssertThrowsError(try EhCrypto.unwrap(device: recip, wrapped: got, circleId: x["circle_id"] as! String, epoch: (x["epoch"] as! Int) + 1))
        }
    }

    func testRecovery() throws {
        let x = list("recovery")[0]
        XCTAssertEqual(EhCrypto.normalizeRecoveryCode(x["code"] as! String), x["normalized"] as! String)
        let got = try EhCrypto.sealRecovery(code: x["code"] as! String, circleKey: hex(x["circle_key_hex"]), epoch: x["epoch"] as! Int, circleId: x["circle_id"] as! String, salt: hex(x["salt_hex"]), nonce: hex(x["nonce_hex"]))
        XCTAssertEqual(got, x["sealed"] as! String)
        let r = try EhCrypto.openRecovery(code: "abcd efgh jkmn pqrs tvw0", sealed: got, circleId: x["circle_id"] as! String)
        XCTAssertEqual(r.epoch, x["epoch"] as! Int)
        XCTAssertEqual(r.key, hex(x["circle_key_hex"]))
    }

    func testRoundTrips() throws {
        let dk = EhCrypto.DeviceKey()
        let ck = EhCrypto.newCircleKey()
        let w = try EhCrypto.wrap(circleKey: ck, recipientPublic: dk.publicB64, circleId: "c_x", epoch: 2)
        XCTAssertEqual(try EhCrypto.unwrap(device: try EhCrypto.DeviceKey(scalar: dk.scalar), wrapped: w, circleId: "c_x", epoch: 2), ck)
        let inv = EhCrypto.parseInvite("https://home.example:8443/eh/join#t=tok&e=2&k=\(EhCrypto.b64u(ck))&c=c_abc&n=\(EhCrypto.b64u(Data("Rossi".utf8)))")
        XCTAssertEqual(inv?.server, "https://home.example:8443/eh")
        XCTAssertEqual(inv?.name, "Rossi")
        XCTAssertEqual(inv?.circleId, "c_abc")
        XCTAssertNil(EhCrypto.parseInvite("https://x/join#t=a"))
        XCTAssertEqual(EhCrypto.parsePairing("everyonehome-pair:v1:p_1:PUB")?.id, "p_1")
        XCTAssertEqual(EhCrypto.newRecoveryCode().count, 24)
    }
}
