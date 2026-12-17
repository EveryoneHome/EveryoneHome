# Demo and simulator

## `everyonehome demo`

Runs a throwaway server with a simulated circle in Bologna: Marco drives,
Giulia walks to school, Sara cycles, Nonna Rosa stays home. Each visit to
`/demo` gets a fresh invite, so you join with the real app and see real,
end-to-end encrypted updates.

```sh
everyonehome demo                 # http://localhost:8080/demo
everyonehome demo -lang it        # Italian names (Casa, Scuola…)
everyonehome demo -speed 120      # people move 120× faster than real time
```

Everything lives in a temporary folder and disappears when you stop it.
For a public demo, set `EH_PUBLIC_URL` and `EH_TRUST_PROXY=1` behind HTTPS.
The demo hands out at most `-max-visitors` invites (300) and one per IP every
10 seconds.

## `everyonehome simulate`

Adds a simulated person to **your** circle, for testing places and alerts
without walking around:

```sh
everyonehome simulate -name "Test" -speed 60 'https://home.example.org/join#t=…'
```

They join with the invite (make one in **Circle → Invite**), read your places,
and move between them, sending encrypted locations and arrivals like a phone.
Remove them from the circle when you're done.
