import SwiftUI

/// Where is your circle's server? Paste an invite link or an address, or scan.
struct StartView: View {
    @ObservedObject var model: AppModel
    @State private var text = ""
    @State private var error: String?
    @State private var busy = false
    @State private var scanning = false

    private let teal = Color(red: 0x2F / 255, green: 0x6B / 255, blue: 0x66 / 255)

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                LogoView().frame(width: 88, height: 88).padding(.top, 48).accessibilityHidden(true)
                Text(Texts.t("start_title")).font(.largeTitle.bold())
                Text(Texts.t("start_body")).multilineTextAlignment(.center).foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 8) {
                    Text(Texts.t("start_label")).font(.subheadline)
                    TextField("https://home.example.org", text: $text)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 14).stroke(Color.secondary.opacity(0.3)))
                        .accessibilityLabel(Texts.t("start_label"))
                        .onSubmit(go)
                }
                if let e = error {
                    Text(e).foregroundStyle(Color(red: 0xB4 / 255, green: 0x49 / 255, blue: 0x2F / 255)).font(.callout)
                }
                Button(action: go) {
                    Text(Texts.t("start_continue")).font(.headline).frame(maxWidth: .infinity, minHeight: 52)
                }
                .background(teal).foregroundStyle(.white).clipShape(RoundedRectangle(cornerRadius: 14))
                .disabled(busy)
                Button { scanning = true } label: {
                    Label(Texts.t("start_scan"), systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity, minHeight: 52)
                }
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.secondary.opacity(0.3)))
                Text(Texts.t("start_privacy")).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center).padding(.top, 16)
            }
            .padding(28)
        }
        .background(Color("LaunchBackground").ignoresSafeArea())
        .sheet(isPresented: $scanning) {
            ScannerSheet { code in
                scanning = false
                if let c = code {
                    text = c
                    go()
                }
            }
        }
    }

    private func go() {
        error = nil
        if model.open(link: text) { return }
        guard let base = Util.normalizeServer(text) else {
            error = Texts.t("start_bad_address")
            return
        }
        busy = true
        Task {
            let ok = await Net.isEveryoneHome(base)
            await MainActor.run {
                busy = false
                if ok { model.open(server: base) } else { error = Texts.t("start_unreachable") }
            }
        }
    }
}

/// The logo, drawn (no image asset needed).
struct LogoView: View {
    var body: some View {
        GeometryReader { g in
            let s = g.size.width / 64
            ZStack {
                RoundedRectangle(cornerRadius: 18 * s).fill(Color(red: 0x2F / 255, green: 0x6B / 255, blue: 0x66 / 255))
                Path { p in
                    p.move(to: CGPoint(x: 14 * s, y: 33 * s))
                    p.addLine(to: CGPoint(x: 32 * s, y: 18 * s))
                    p.addLine(to: CGPoint(x: 50 * s, y: 33 * s))
                }.stroke(Color(red: 0xF7 / 255, green: 0xF3 / 255, blue: 0xEC / 255), style: StrokeStyle(lineWidth: 5 * s, lineCap: .round, lineJoin: .round))
                dot(24, 40, Color(red: 0xE8 / 255, green: 0xB4 / 255, blue: 0x8C / 255), s)
                dot(32, 36, Color(red: 0xF7 / 255, green: 0xF3 / 255, blue: 0xEC / 255), s)
                dot(40, 40, Color(red: 0xD9 / 255, green: 0xA9 / 255, blue: 0xBC / 255), s)
                Path { p in
                    p.move(to: CGPoint(x: 17 * s, y: 50 * s))
                    p.addQuadCurve(to: CGPoint(x: 47 * s, y: 50 * s), control: CGPoint(x: 32 * s, y: 43 * s))
                }.stroke(Color(red: 0xF7 / 255, green: 0xF3 / 255, blue: 0xEC / 255), style: StrokeStyle(lineWidth: 4 * s, lineCap: .round))
            }
        }
    }

    private func dot(_ x: CGFloat, _ y: CGFloat, _ c: Color, _ s: CGFloat) -> some View {
        Circle().fill(c).frame(width: 10 * s, height: 10 * s).position(x: x * s, y: y * s)
    }
}
