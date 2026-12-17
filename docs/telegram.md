# Telegram alerts

EveryoneHome has no push relay. Android phones keep a direct connection to
your server. iPhones can't do that in the background, so a circle can add a
**Telegram group** that gets a short note when something happens.

## What the group receives

Only these fixed texts, in the circle's language. Never names, places or times:

| When | English | Italiano | Deutsch |
| --- | --- | --- | --- |
| An alert (arrivals, departures, a check-in) | EveryoneHome: there is an update, open the app | EveryoneHome: c'è un avviso, apri l'app | EveryoneHome: Es gibt eine Neuigkeit, öffne die App |
| SOS | EveryoneHome: SOS, open the app now | EveryoneHome: SOS, apri l'app subito | EveryoneHome: SOS, öffne sofort die App |

The server code refuses to send anything else (`internal/telegram/texts.go`,
checked by `TestNoOtherTextCanBeSent`). The bot ignores every message except
the one-time `/start <code>` that links the group, so it never answers
questions about anyone.

Admins choose which kinds go to Telegram in **Settings → Circle** (default:
alerts and SOS).

## Set it up (about 3 minutes)

1. In Telegram, open **@BotFather**, send `/newbot`, pick a name, and copy
   the token it gives you.
2. In EveryoneHome, open **Settings → Telegram**, paste the token and pick the
   language.
3. Tap **Add the bot to a group** (or scan the QR code with the phone that
   has Telegram) and choose your group, or create one with the people in your
   circle.
4. The group gets a welcome note. Tap **Send a test** to check.

## Privacy

- The bot token is saved in `<data>/secrets/telegram-<circle>.token` (mode
  0600). It is not in the database and not in backups.
- Telegram learns that your bot sent a short fixed text to your group at a
  given time. It learns nothing else.
- To stop, tap **Unlink** in Settings: the token file is deleted.

## Calm, not noisy

A burst of updates becomes one note: after an update the group hears nothing
more for 2 minutes (two people arriving together, a phone at the edge of a
place). A repeated SOS waits 30 seconds. An SOS is never held back by an
ordinary update. The app always has the details.
