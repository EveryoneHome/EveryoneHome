import EveryoneHomeCrypto
import XCTest
@testable import EveryoneHome

final class LogicTests: XCTestCase {
    private let school = Place(id: "p_school", name: "School", lat: 45.0, lon: 9.0, r: 100)

    private func at(_ dLat: Double, _ t: Int, acc: Double = 10) -> Fix { Fix(lat: 45.0 + dLat, lon: 9.0, acc: acc, t: t) }

    func testArriveAndLeaveWithHysteresis() {
        let f = Fence(places: [school])
        XCTAssertNil(f.update(at(0.005, 1)))
        XCTAssertEqual(f.update(at(0.0, 2)), Change(type: "arrive", place: "p_school"))
        XCTAssertNil(f.update(at(0.0011, 3)))
        XCTAssertEqual(f.update(at(0.003, 4)), Change(type: "leave", place: "p_school"))
        XCTAssertNil(f.current)
    }

    func testStraightIntoTheNextPlace() {
        let gym = Place(id: "p_gym", name: "Gym", lat: 45.004, lon: 9.0, r: 100)
        let f = Fence(places: [school, gym])
        XCTAssertEqual(f.update(at(0, 1)), Change(type: "arrive", place: "p_school"))
        XCTAssertEqual(f.changes(at(0.004, 2)), [Change(type: "leave", place: "p_school"), Change(type: "arrive", place: "p_gym")])
        XCTAssertEqual(f.changes(at(0.004, 3)), [])
    }

    func testBadFixDoesNotArrive() {
        XCTAssertNil(Fence(places: [school]).update(at(0, 1, acc: 500)))
    }

    func testServerAddresses() {
        XCTAssertEqual(Util.normalizeServer(" home.example.org/ "), "https://home.example.org")
        XCTAssertEqual(Util.normalizeServer("http://192.168.1.2:8080"), "http://192.168.1.2:8080")
        XCTAssertNil(Util.normalizeServer("not an address"))
        XCTAssertNil(Util.normalizeServer(""))
    }

    func testTextsInEveryLanguage() {
        let en = Set(Texts.table["en"]!.keys)
        for l in ["it", "de"] { XCTAssertEqual(Set(Texts.table[l]!.keys), en, l) }
        let banned = ["track", "monitor", "control", "spy", "sorvegli", "tracci", "überwach", "kontroll"]
        for (l, m) in Texts.table { for (k, v) in m { XCTAssertFalse(banned.contains { v.lowercased().contains($0) }, "\(l)/\(k)") } }
    }

    func testSessionDecodesFromTheWebMessage() throws {
        let json = #"{"type":"session","server":"https://h.example","token":"tok","circleId":"c_x","memberId":"m_1","epoch":2,"keys":{"1":"AAAA","2":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"},"role":"member"}"#
        let s = try JSONDecoder().decode(Session.self, from: Data(json.utf8))
        XCTAssertEqual(s.circleId, "c_x")
        XCTAssertEqual(s.key?.count, 32)
    }

    func testKeyChainTakesOnlyChainedKeys() throws {
        let c = "c_test"
        let k1 = EhCrypto.newCircleKey(), k2 = EhCrypto.newCircleKey(), fake = EhCrypto.newCircleKey()
        let link = try EhCrypto.seal(key: k1, epoch: 1, purpose: "keychain", circleId: c, plaintext: k2)
        XCTAssertEqual(KeyChain.accept(trusted: [1: k1], candidates: [2: k2], chain: [2: link], circleId: c)[2], k2)
        XCTAssertNil(KeyChain.accept(trusted: [1: k1], candidates: [2: fake], chain: [2: link], circleId: c)[2])
        // Older keys too: only when their link opens to the key we trust.
        XCTAssertEqual(KeyChain.accept(trusted: [2: k2], candidates: [1: k1], chain: [2: link], circleId: c)[1], k1)
        XCTAssertNil(KeyChain.accept(trusted: [2: k2], candidates: [1: fake], chain: [2: link], circleId: c)[1])
    }
}
