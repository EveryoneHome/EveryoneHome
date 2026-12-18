# iPhone builds on TestFlight, without a Mac

GitHub Actions builds, signs and uploads the iPhone app. Signing is managed by
Xcode in the cloud with an App Store Connect API key, so there is no
certificate or provisioning profile to copy around. Nothing runs until you press
**Run workflow**, and builds go to **internal** testers only.

## Once, in App Store Connect

1. **Create the app**: Apps → + → New App. Platform iOS, name EveryoneHome,
   bundle ID `app.everyonehome` (register it first under Certificates,
   Identifiers & Profiles → Identifiers if it isn't listed), SKU `everyonehome`.
2. **Create an API key**: Users and Access → Integrations → App Store Connect
   API → Team Keys → +. Name it "GitHub Actions", access **Admin** (cloud
   signing needs it to create the distribution certificate). Download the
   `.p8` file: Apple lets you download it only once.
3. Note the **Key ID** (next to the key) and the **Issuer ID** (top of that
   page), and your **Team ID** (developer.apple.com → Membership details).

## Once, in GitHub

Repository → Settings → Environments → New environment `testflight` (you can
require your own approval there), then add these **environment secrets**:

| Secret | Value |
| --- | --- |
| `APPLE_TEAM_ID` | the 10-character Team ID |
| `ASC_KEY_ID` | the API Key ID |
| `ASC_ISSUER_ID` | the Issuer ID (a UUID) |
| `ASC_KEY_P8` | the whole content of the `.p8` file, `-----BEGIN PRIVATE KEY-----` included (or the same, base64-encoded) |

Nobody else needs to see these, and the project never commits them.

## Each build

Actions → **iOS TestFlight** → Run workflow. About 15 minutes later the build
shows up in App Store Connect → TestFlight (Apple then needs a few minutes to
process it). The build number is the workflow's run number; the version comes
from `EH_VERSION` in `mobile/ios/project.yml`.

The first time, TestFlight asks about **export compliance**. The app uses only
the encryption built into iOS (CryptoKit) and standard algorithms (AES-GCM,
P-256, SHA-256); read Apple's questions and answer for your situation.

## External testers and the App Store

Adding external testers, and submitting for review, are steps you take in App
Store Connect yourself. The review notes and privacy answers are ready in
[store-submission.md](store-submission.md).
