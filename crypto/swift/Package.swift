// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "EveryoneHomeCrypto",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [.library(name: "EveryoneHomeCrypto", targets: ["EveryoneHomeCrypto"])],
    targets: [
        .target(name: "EveryoneHomeCrypto"),
        .testTarget(name: "EveryoneHomeCryptoTests", dependencies: ["EveryoneHomeCrypto"]),
    ]
)
