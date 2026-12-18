# Submitting to the stores

Nothing is published yet. This is what the stores will ask for, ready to copy.
Listing texts in three languages are in `mobile/android/fastlane/metadata/`
and `mobile/ios/fastlane/metadata/`.

## Google Play

**Background location declaration** (Play Console → App content → Location
permissions):

> EveryoneHome lets a small circle of people who chose to join (family,
> partners, friends) know when each of them arrives at or leaves the places
> they set up together, such as home or school, also when the app is closed.
> Positions are end-to-end encrypted on the device and sent only to the
> circle's own server. Sharing is visible at all times through a persistent
> notification, can be paused with one tap, and every member sees who can see
> them and who looked.

**Video** (required, under 30 seconds): open the app, show the "Let this phone
share where you are" screen, grant *Allow all the time*, close the app, walk
into a place, show the arrival note on a second phone, then pause sharing.

**Data safety form**: location, name, optional phone number. Collected: *yes*.
Shared with third parties: *no*. Encrypted in transit: *yes*. Users can delete
data: *yes* (leave the circle). The developer doesn't receive any of it: the
data goes to a server the user's circle runs.

**Foreground service type** `location`: the service shows "Sharing with your
circle" while it runs.

## F-Droid

The Android app uses AndroidX only (no Google Play services, no Firebase, no
trackers), so it fits F-Droid. Open a merge request to
`fdroiddata` with the app id `app.everyonehome` once the first tag exists; the
metadata in `mobile/android/fastlane/` is read automatically. Anti-feature to
declare: none.

## App Store

**TestFlight first**: [testflight.md](testflight.md) builds and uploads from GitHub Actions, no Mac needed.

**Review notes**:

> EveryoneHome needs a server. For review, use this demo server: (add the URL
> of a public `everyonehome demo`), open /demo on a computer and scan the QR
> code with the app. A simulated family appears and moves on the map.

**Location "Always"**: the purpose strings are in `mobile/ios/project.yml`.
Apple asks to show the value before asking for *Always*; the app does that on
its own screen first.

**Privacy nutrition label**: Location (precise), Name, Phone number
(optional), all *Linked to the user* but **not collected by the developer**:
they go to a server the user's circle runs, end-to-end encrypted. No tracking.

**Critical alerts** (optional, later): to let an SOS sound through *Do Not
Disturb*, request the entitlement at
developer.apple.com/contact/request/notifications-critical-alerts-entitlement.

## Before either store

- A public demo server with HTTPS (`everyonehome demo`, see
  [demo.md](demo.md)).
- Real screenshots on devices (6.7" iPhone and a 1080p Android phone).
- The signing secrets in the repository (see [mobile/README.md](../mobile/README.md)).
