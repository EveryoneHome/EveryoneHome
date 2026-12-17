# Demo and simulator

## `everyonehome demo`

Runs a throwaway server. Every visit to `/demo` builds a circle just for
that visitor, with its own simulated family in Bologna (Marco drives, Giulia
walks to school, Sara cycles, Nonna Rosa stays home), and sends them in with
a one-time invite. They use the real app and see real, end-to-end encrypted
updates, and nobody else sees their circle.

```sh
everyonehome demo                 # http://localhost:8080/demo
everyonehome demo -lang it        # Italian names (Casa, Scuola…)
everyonehome demo -speed 120      # people move 120× faster than real time
```

Everything lives in a temporary folder and disappears when you stop it.
For a public demo, set `EH_PUBLIC_URL` and `EH_TRUST_PROXY=1` behind HTTPS.
The demo hands out one circle per IP every 10 seconds and keeps at most
`-max-visitors` circles (100) at once. Each circle is deleted, with
everything in it, after `-visit` (2 hours).

## `everyonehome simulate`

Adds a simulated person to **your** circle, for testing places and alerts
without walking around:

```sh
everyonehome simulate -name "Test" -speed 60 'https://home.example.org/join#t=…'
```

They join with the invite (make one in **Circle → Invite**), read your places,
and move between them, sending encrypted locations and arrivals like a phone.
Remove them from the circle when you're done.
