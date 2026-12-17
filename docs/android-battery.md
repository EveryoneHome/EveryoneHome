# Android: keep arrivals working on every phone

EveryoneHome shares from a small foreground service (the quiet "Sharing with
your circle" notification). Stock Android lets it run. Some manufacturers stop
background apps anyway to save battery, and then arrivals arrive late or not at
all. If someone's arrivals stop, check their phone here.

The app helps with the first steps: on the **Me** tab it asks for location
"all the time", and if Android still saves battery on EveryoneHome it shows
*"Arrivals might be late on this phone"* with a button to the battery
settings. The brand-specific switches below it cannot reach. (On iPhone the
same card appears when Background App Refresh is off.)

Do these once, on the phone of the person who shares:

1. **Location**: Settings → Apps → EveryoneHome → Permissions → Location →
   **Allow all the time**.
2. **Battery**: Settings → Apps → EveryoneHome → Battery → **Unrestricted**
   (sometimes called "Don't optimise").
3. **Notifications**: keep them on, or Android may treat the service as hidden.

Then the steps for the brand:

| Brand | What to change |
|---|---|
| **Samsung** (One UI) | Settings → Battery → Background usage limits: remove EveryoneHome from *Sleeping apps* and *Deep sleeping apps*, or add it to *Never sleeping apps*. |
| **Xiaomi / Redmi / POCO** (MIUI, HyperOS) | App info → **Autostart** on; Battery saver → **No restrictions**. In recent apps, long-press EveryoneHome and tap the lock icon. |
| **Huawei / Honor** | Settings → Battery → App launch → EveryoneHome → *Manage manually*, all three switches on. |
| **OnePlus / OPPO / realme** (ColorOS, OxygenOS) | App info → Battery → **Allow background activity**; turn off *Optimise battery use* for EveryoneHome. Lock the app in recent apps. |
| **Vivo / iQOO** | Settings → Battery → Background power consumption → EveryoneHome → allow. Turn on Autostart. |
| **Google Pixel, Motorola, Nokia, Fairphone** | Usually nothing more than steps 1–3. |

[dontkillmyapp.com](https://dontkillmyapp.com) keeps up-to-date steps for more
models.

## What EveryoneHome does to be light

- No GPS while you stand still: it waits for movement (about 50 m) or two
  minutes, and uses the network position when that's enough.
- Arrivals are worked out on the phone, so there's no constant upload.
- Only during an SOS it shares every 15 seconds, until you say you're okay.
