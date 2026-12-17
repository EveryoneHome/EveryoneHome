import SwiftUI
import EveryoneHomeCrypto

@main
struct EveryoneHomeApp: App {
    @StateObject private var model = AppModel()

    init() {
        // Region and significant-change events relaunch the app in the
        // background: start listening right away.
        if SessionStore.shared.session != nil { Location.shared.start() }
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if let url = model.url {
                    WebShell(url: url, model: model)
                        .ignoresSafeArea()
                        .background(Color("LaunchBackground"))
                } else {
                    StartView(model: model)
                }
            }
            .onOpenURL { model.open(link: $0.absoluteString) }
        }
    }
}

/// Which server the app shows. The web app at that server does the rest.
final class AppModel: ObservableObject {
    @Published var url: URL?

    init() {
        if let s = SessionStore.shared.serverURL { url = URL(string: s + "/") }
    }

    /// An invite link opens the join page; a server address opens the app.
    @discardableResult
    func open(link: String) -> Bool {
        if let inv = EhCrypto.parseInvite(link.trimmingCharacters(in: .whitespacesAndNewlines)) {
            SessionStore.shared.serverURL = inv.server
            url = URL(string: link.trimmingCharacters(in: .whitespacesAndNewlines))
            return true
        }
        return false
    }

    func open(server: String) {
        SessionStore.shared.serverURL = server
        url = URL(string: server + "/")
    }

    func signOut() {
        Location.shared.stop()
        SessionStore.shared.clear()
        url = nil
    }
}
