import Foundation

/// The app's own words (the web app has the rest). Warm and plain.
enum Texts {
    static let table: [String: [String: String]] = [
        "en": [
            "start_title": "Welcome",
            "start_body": "EveryoneHome lives on a server run by someone in your circle. Paste the invite link you got, or the server address.",
            "start_label": "Invite link or server address",
            "start_continue": "Continue",
            "start_scan": "Scan an invite QR code",
            "start_bad_address": "This doesn't look like an address. Try https://home.example.org",
            "start_unreachable": "Can't reach an EveryoneHome server there. Check the address and your connection.",
            "start_privacy": "Free and open source. Everything you share is encrypted on your iPhone.",
            "scan_title": "Point at the QR code",
            "scan_no_camera": "The camera isn't available. Paste the link instead.",
            "cancel": "Cancel",
        ],
        "it": [
            "start_title": "Ciao",
            "start_body": "EveryoneHome vive su un server gestito da qualcuno della tua cerchia. Incolla il link d'invito che hai ricevuto, o l'indirizzo del server.",
            "start_label": "Link d'invito o indirizzo del server",
            "start_continue": "Continua",
            "start_scan": "Scansiona un QR d'invito",
            "start_bad_address": "Non sembra un indirizzo. Prova https://casa.esempio.it",
            "start_unreachable": "Non trovo un server EveryoneHome a quell'indirizzo. Controlla l'indirizzo e la connessione.",
            "start_privacy": "Gratis e open source. Tutto quello che condividi è cifrato sul tuo iPhone.",
            "scan_title": "Inquadra il codice QR",
            "scan_no_camera": "La fotocamera non è disponibile. Incolla il link.",
            "cancel": "Annulla",
        ],
        "de": [
            "start_title": "Willkommen",
            "start_body": "EveryoneHome läuft auf einem Server, den jemand aus deinem Kreis betreibt. Füge den Einladungslink oder die Serveradresse ein.",
            "start_label": "Einladungslink oder Serveradresse",
            "start_continue": "Weiter",
            "start_scan": "Einladungs-QR-Code scannen",
            "start_bad_address": "Das sieht nicht wie eine Adresse aus. Versuche https://zuhause.beispiel.de",
            "start_unreachable": "Dort ist kein EveryoneHome-Server erreichbar. Prüfe die Adresse und deine Verbindung.",
            "start_privacy": "Kostenlos und Open Source. Alles, was du teilst, wird auf deinem iPhone verschlüsselt.",
            "scan_title": "Richte die Kamera auf den QR-Code",
            "scan_no_camera": "Die Kamera ist nicht verfügbar. Füge den Link ein.",
            "cancel": "Abbrechen",
        ],
    ]

    static var lang: String {
        let l = Locale.preferredLanguages.first?.prefix(2).lowercased() ?? "en"
        return table[l] != nil ? l : "en"
    }

    static func t(_ key: String, _ lang: String = Texts.lang) -> String {
        table[lang]?[key] ?? table["en"]?[key] ?? key
    }
}
