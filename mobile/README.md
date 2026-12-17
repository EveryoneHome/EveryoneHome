# Native apps

Both apps are thin native shells around the web app served by your circle's
own server. The web app holds the keys and draws every screen. The shells add
what only an app can do.

| | Android (`mobile/android`) | iPhone (`mobile/ios`) |
| --- | --- | --- |
| Language | Kotlin, AndroidX only | Swift, SwiftUI + WKWebView |
| Background sharing | Foreground service: every 2 min / 50 m, SOS every 15 s | Significant location changes (~500 m) + region monitoring (20 nearest places) |
| Places | Evaluated on the phone | iOS regions wake the app; the fence confirms |
| Alerts and SOS | Direct connection to your server (SSE), decrypted on the phone | Telegram group with fixed texts (see docs/telegram.md); in-app when open |
| QR scan | Web camera, or an installed scanner app | Native AVFoundation scanner |
| Session | Prefs encrypted with an Android Keystore key, no cloud backup | Keychain, this device only |
| Crypto | `crypto/kotlin` compiled in | `crypto/swift` Swift package |
| New circle key after a rotation | Fetched when the server says the key changed, checked against the key chain | Fetched before a background update (at most every 10 min), checked against the key chain |

## Bridge

Messages are JSON, defined in `web/src/lib/native.ts`:

- web → native: `session`, `signout`, `places`, `people`, `sharing`, `scan`, `sos`, `requestLocation`, `open`, `haptic`
- native → web: `scanResult`, `permission`, `resume`, `platform`

Android attaches the bridge with `addWebMessageListener` for the server origin
only; iOS checks the frame's security origin and accepts only the main frame.

## Build

Android (JDK 21, Android SDK 36):

```sh
cd mobile/android
./gradlew :app:testDebugUnitTest :app:assembleDebug
# app/build/outputs/apk/debug/app-debug.apk
```

iOS (Xcode 16+, XcodeGen):

```sh
cd mobile/ios
xcodegen generate
open EveryoneHome.xcodeproj
```

CI builds both on every change (`.github/workflows/android.yml`, `ios.yml`).
Publishing to the stores is a separate, manual step that needs your Apple and
Google accounts: nothing here uploads anything.

## Store listings

Texts for the stores, in English, Italian and German, are ready but nothing is
published:

- `android/fastlane/metadata/android/<locale>/`: the layout Google Play
  (fastlane supply) and **F-Droid** read. The app uses no Google services, so
  it fits F-Droid as it is.
- `ios/fastlane/metadata/<locale>/`: App Store texts for fastlane deliver.

Screenshots still need to be taken on real devices.

What the store reviewers ask for (background location declaration, data
safety form, privacy label, review notes) is in
[docs/store-submission.md](../docs/store-submission.md). Help for phones that
stop apps in the background is in
[docs/android-battery.md](../docs/android-battery.md).
