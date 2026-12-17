import Foundation

/// The few calls the native side makes on its own.
struct Net {
    let session: Session

    func send(_ method: String, _ path: String, _ body: [String: Any]?) async throws {
        guard let url = URL(string: session.server + "/api/v1" + path) else { throw URLError(.badURL) }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.httpMethod = method
        req.setValue("Bearer " + session.token, forHTTPHeaderField: "Authorization")
        if let body = body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (_, res) = try await URLSession.shared.data(for: req)
        if let h = res as? HTTPURLResponse, h.statusCode >= 400 { throw URLError(.badServerResponse) }
    }

    func getJSON(_ path: String) async throws -> [String: Any] {
        guard let url = URL(string: session.server + "/api/v1" + path) else { throw URLError(.badURL) }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.setValue("Bearer " + session.token, forHTTPHeaderField: "Authorization")
        let (data, res) = try await URLSession.shared.data(for: req)
        if let h = res as? HTTPURLResponse, h.statusCode >= 400 { throw URLError(.badServerResponse) }
        return try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
    }

    func putLocation(_ sealed: String) async throws { try await send("PUT", "/me/location", ["data": sealed]) }

    func addEvent(_ kind: String, _ sealed: String) async throws { try await send("POST", "/events", ["kind": kind, "data": sealed]) }

    static func isEveryoneHome(_ base: String) async -> Bool {
        guard let url = URL(string: base + "/api/v1/info") else { return false }
        guard let (data, res) = try? await URLSession.shared.data(from: url),
              (res as? HTTPURLResponse)?.statusCode == 200,
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return o["name"] as? String == "EveryoneHome"
    }
}
