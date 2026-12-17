import SwiftUI
import UIKit
import WebKit

/// Hosts the web app from the circle's own server. The web app holds the keys
/// and draws every screen; the bridge ("eh") accepts messages only from that
/// server's origin, in the main frame.
struct WebShell: UIViewRepresentable {
    let url: URL
    let model: AppModel

    func makeCoordinator() -> Coordinator { Coordinator(model: model, url: url) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.add(context.coordinator, name: "eh")
        config.allowsInlineMediaPlayback = true
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false
        web.backgroundColor = UIColor(named: "LaunchBackground")
        web.scrollView.contentInsetAdjustmentBehavior = .never
        context.coordinator.web = web
        web.load(URLRequest(url: url))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        if context.coordinator.url != url {
            context.coordinator.url = url
            web.load(URLRequest(url: url))
        }
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
        let model: AppModel
        var url: URL
        weak var web: WKWebView?
        private var observer: NSObjectProtocol?

        init(model: AppModel, url: URL) {
            self.model = model
            self.url = url
            super.init()
            observer = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                self?.send(["type": "resume"])
                self?.sendPermission()
            }
            Location.shared.onPermission = { [weak self] _ in self?.sendPermission() }
        }

        deinit {
            if let o = observer { NotificationCenter.default.removeObserver(o) }
        }

        private var origin: String? {
            guard let s = url.scheme, let h = url.host else { return nil }
            return s + "://" + h + (url.port.map { ":\($0)" } ?? "")
        }

        private func originOf(_ o: WKSecurityOrigin) -> String {
            o.protocol + "://" + o.host + (o.port > 0 && !((o.protocol == "https" && o.port == 443) || (o.protocol == "http" && o.port == 80)) ? ":\(o.port)" : "")
        }

        func send(_ m: [String: Any]) {
            guard let d = try? JSONSerialization.data(withJSONObject: m), let json = String(data: d, encoding: .utf8),
                  let quoted = try? JSONSerialization.data(withJSONObject: [json]), let arr = String(data: quoted, encoding: .utf8) else { return }
            // arr is ["…"]: a safely quoted JS string literal inside brackets.
            web?.evaluateJavaScript("window.__ehNative && window.__ehNative.receive(\(arr)[0])", completionHandler: nil)
        }

        func sendPermission() {
            // iPhones get alerts through Telegram, so notifications are not asked here.
            // Without Background App Refresh, iOS doesn't wake the app for arrivals.
            let refresh = UIApplication.shared.backgroundRefreshStatus == .available
            send(["type": "permission", "location": Location.shared.permission, "notifications": true, "battery": refresh ? "ok" : "limited"])
        }

        // MARK: bridge

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, originOf(message.frameInfo.securityOrigin) == origin,
                  let s = message.body as? String, let d = s.data(using: .utf8),
                  let m = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return }
            let store = SessionStore.shared
            switch m["type"] as? String {
            case "session":
                if var session = try? JSONDecoder().decode(Session.self, from: d) {
                    // The phone may have picked up a newer key on its own (key chain): keep it.
                    if let cur = store.session, cur.circleId == session.circleId, cur.memberId == session.memberId, cur.epoch > session.epoch {
                        session = Session(server: session.server, token: session.token, circleId: session.circleId, memberId: session.memberId, epoch: cur.epoch, keys: cur.keys.merging(session.keys) { _, new in new }, role: session.role, deviceD: session.deviceD, devicePub: session.devicePub)
                    }
                    store.session = session
                    Location.shared.start()
                }
            case "signout":
                model.signOut()
            case "places":
                let list = (m["places"] as? [[String: Any]] ?? []).compactMap { o -> Place? in
                    guard let id = o["id"] as? String, let lat = o["lat"] as? Double, let lon = o["lon"] as? Double, let r = o["r"] as? Double else { return nil }
                    return Place(id: id, name: o["name"] as? String ?? "", lat: lat, lon: lon, r: r)
                }
                Location.shared.setPlaces(list)
            case "sharing":
                let paused = m["paused"] as? Bool ?? false
                store.pausedUntil = !paused ? 0 : (store.pausedUntil != 0 ? store.pausedUntil : -1)
            case "sos":
                store.sos = m["active"] as? Bool ?? false
                UINotificationFeedbackGenerator().notificationOccurred(store.sos ? .warning : .success)
                Location.shared.start()
            case "batterySettings":
                if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
            case "scan":
                scan()
            case "requestLocation":
                Location.shared.request()
                sendPermission()
            case "open":
                if let s = m["url"] as? String, let u = URL(string: s), ["https", "http", "maps", "tel"].contains(u.scheme ?? "") {
                    UIApplication.shared.open(u)
                }
            case "haptic":
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            default:
                break
            }
        }

        private func scan() {
            guard let root = web?.window?.rootViewController else {
                send(["type": "scanResult", "text": NSNull()])
                return
            }
            var host: UIViewController?
            let sheet = ScannerSheet { [weak self] code in
                host?.dismiss(animated: true)
                self?.send(["type": "scanResult", "text": code ?? NSNull()])
            }
            let h = UIHostingController(rootView: sheet)
            host = h
            var top = root
            while let p = top.presentedViewController { top = p }
            top.present(h, animated: true)
        }

        // MARK: navigation

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let u = action.request.url else { return decisionHandler(.cancel) }
            let o = (u.scheme ?? "") + "://" + (u.host ?? "") + (u.port.map { ":\($0)" } ?? "")
            if o == origin || u.scheme == "about" || u.scheme == "blob" || u.scheme == "data" {
                decisionHandler(.allow)
            } else {
                if ["https", "http", "maps", "tel"].contains(u.scheme ?? "") { UIApplication.shared.open(u) }
                decisionHandler(.cancel)
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "dev"
            send(["type": "platform", "platform": "ios", "version": v])
            sendPermission()
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {}

        // Camera for in-page scanning, only for our server.
        @available(iOS 15.0, *)
        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(originOf(origin) == self.origin && type == .camera ? .prompt : .deny)
        }

        // window.open from the web app: open outside.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let u = navigationAction.request.url { UIApplication.shared.open(u) }
            return nil
        }
    }
}
