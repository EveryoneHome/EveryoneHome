package telegram

// The bot can only ever send one of these texts. They carry no names, no
// places and no times: the group learns that something happened, and opens
// the app to see what. send() refuses anything that is not in this table,
// and texts_test.go checks that no other text can leave the server.

// Message kinds the bot knows.
const (
	MsgAlert  = "alert"
	MsgSOS    = "sos"
	MsgTest   = "test"
	MsgLinked = "linked"
)

var texts = map[string]map[string]string{
	"en": {
		MsgAlert:  "EveryoneHome: there is an update, open the app",
		MsgSOS:    "EveryoneHome: SOS, open the app now",
		MsgTest:   "EveryoneHome: test message, all good",
		MsgLinked: "EveryoneHome: this group will get a short note when there is an update. No names or places are ever sent here.",
	},
	"it": {
		MsgAlert:  "EveryoneHome: c'è un avviso, apri l'app",
		MsgSOS:    "EveryoneHome: SOS, apri l'app subito",
		MsgTest:   "EveryoneHome: messaggio di prova, tutto a posto",
		MsgLinked: "EveryoneHome: questo gruppo riceverà un breve avviso quando c'è una novità. Qui non arrivano mai nomi o luoghi.",
	},
	"de": {
		MsgAlert:  "EveryoneHome: Es gibt eine Neuigkeit, öffne die App",
		MsgSOS:    "EveryoneHome: SOS, öffne sofort die App",
		MsgTest:   "EveryoneHome: Testnachricht, alles gut",
		MsgLinked: "EveryoneHome: Diese Gruppe bekommt einen kurzen Hinweis, wenn es etwas Neues gibt. Namen oder Orte werden hier nie gesendet.",
	},
}

// Text returns the fixed text for a message kind in a language (English if
// the language is unknown). ok is false for unknown kinds.
func Text(lang, kind string) (string, bool) {
	m, found := texts[lang]
	if !found {
		m = texts["en"]
	}
	s, ok := m[kind]
	return s, ok
}

func allowed(text string) bool {
	for _, m := range texts {
		for _, s := range m {
			if s == text {
				return true
			}
		}
	}
	return false
}

// Languages lists the supported languages.
func Languages() []string { return []string{"en", "it", "de"} }
