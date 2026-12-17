import AVFoundation
import SwiftUI
import UIKit

/// A plain QR scanner with AVFoundation (no third-party code).
struct ScannerSheet: View {
    let done: (String?) -> Void

    var body: some View {
        NavigationStack {
            ScannerView(done: done)
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(Texts.t("scan_title"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(Texts.t("cancel")) { done(nil) }
                    }
                }
        }
    }
}

struct ScannerView: UIViewControllerRepresentable {
    let done: (String?) -> Void

    func makeUIViewController(context: Context) -> ScannerController {
        let c = ScannerController()
        c.done = done
        return c
    }

    func updateUIViewController(_ controller: ScannerController, context: Context) {}
}

final class ScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var done: ((String?) -> Void)?
    private let session = AVCaptureSession()
    private var finished = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else {
            let l = UILabel()
            l.text = Texts.t("scan_no_camera")
            l.textColor = .white
            l.numberOfLines = 0
            l.textAlignment = .center
            l.frame = view.bounds.insetBy(dx: 24, dy: 24)
            l.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(l)
            return
        }
        session.addInput(input)
        let out = AVCaptureMetadataOutput()
        guard session.canAddOutput(out) else { return }
        session.addOutput(out)
        out.setMetadataObjectsDelegate(self, queue: .main)
        out.metadataObjectTypes = [.qr]
        let preview = AVCaptureVideoPreviewLayer(session: session)
        preview.videoGravity = .resizeAspectFill
        preview.frame = view.layer.bounds
        view.layer.addSublayer(preview)
        DispatchQueue.global(qos: .userInitiated).async { [session] in session.startRunning() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        view.layer.sublayers?.compactMap { $0 as? AVCaptureVideoPreviewLayer }.forEach { $0.frame = view.layer.bounds }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        session.stopRunning()
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard !finished, let o = metadataObjects.first as? AVMetadataMachineReadableCodeObject, let s = o.stringValue else { return }
        finished = true
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        done?(s)
    }
}
