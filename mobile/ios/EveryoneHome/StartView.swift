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
                RoundedRectangle(cornerRadius: 16 * s).fill(Color(red: 0x2F / 255, green: 0x6B / 255, blue: 0x66 / 255))
                Path { p in
                    p.move(to: CGPoint(x: 33.37 * s, y: 15.47 * s))
                    p.addLine(to: CGPoint(x: 46.08 * s, y: 26.34 * s))
                    p.addQuadCurve(to: CGPoint(x: 47.9 * s, y: 30.3 * s), control: CGPoint(x: 47.9 * s, y: 27.9 * s))
                    p.addLine(to: CGPoint(x: 47.9 * s, y: 47 * s))
                    p.addQuadCurve(to: CGPoint(x: 45.3 * s, y: 49.6 * s), control: CGPoint(x: 47.9 * s, y: 49.6 * s))
                    p.addLine(to: CGPoint(x: 18.7 * s, y: 49.6 * s))
                    p.addQuadCurve(to: CGPoint(x: 16.1 * s, y: 47 * s), control: CGPoint(x: 16.1 * s, y: 49.6 * s))
                    p.addLine(to: CGPoint(x: 16.1 * s, y: 30.3 * s))
                    p.addQuadCurve(to: CGPoint(x: 17.92 * s, y: 26.34 * s), control: CGPoint(x: 16.1 * s, y: 27.9 * s))
                    p.addLine(to: CGPoint(x: 30.63 * s, y: 15.47 * s))
                    p.addQuadCurve(to: CGPoint(x: 33.37 * s, y: 15.47 * s), control: CGPoint(x: 32 * s, y: 14.3 * s))
                    p.closeSubpath()
                }.stroke(Color(red: 0xF7 / 255, green: 0xF3 / 255, blue: 0xEC / 255), style: StrokeStyle(lineWidth: 3 * s, lineJoin: .round))
                Path { p in
                    p.move(to: CGPoint(x: 26.8 * s, y: 37.2 * s))
                    p.addArc(center: CGPoint(x: 32 * s, y: 37.2 * s), radius: 5.2 * s, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: false)
                    p.addLine(to: CGPoint(x: 37.2 * s, y: 44.8 * s))
                    p.addQuadCurve(to: CGPoint(x: 36 * s, y: 46 * s), control: CGPoint(x: 37.2 * s, y: 46 * s))
                    p.addLine(to: CGPoint(x: 28 * s, y: 46 * s))
                    p.addQuadCurve(to: CGPoint(x: 26.8 * s, y: 44.8 * s), control: CGPoint(x: 26.8 * s, y: 46 * s))
                    p.closeSubpath()
                }.fill(Color(red: 0xE8 / 255, green: 0xB4 / 255, blue: 0x8C / 255))
            }
        }
    }
}
