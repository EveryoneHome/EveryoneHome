// Longer pages: try it, compare, who it's for. A line starting with "$ " is a
// command; "> " is a tip.
export default {
  nav: { try: 'Try it', compare: 'Compare', who: 'Who it’s for' },
  tryPage: {
    meta: 'Try EveryoneHome in 2 minutes',
    title: 'Try it in 2 minutes',
    lead: 'Your own EveryoneHome, on a computer you have. One container, nothing else to set up.',
    sections: [
      ['1. Start it', ['On any machine with Docker:', '$ docker run -d --name everyonehome -p 8080:8080 -v everyonehome:/data {image}', 'It keeps everything in one small SQLite file inside the “everyonehome” volume.']],
      ['2. Get your setup link', ['The first start prints a one-time link that creates your circle:', '$ docker logs everyonehome', 'Lost it? Ask for a new one:', '$ docker exec everyonehome /everyonehome admin setup-code']],
      ['3. Put it behind HTTPS', ['Phones only share where they are with a secure (https://) address, and the keys need it too. Any reverse proxy works: Caddy, Traefik, nginx, Coolify, your NAS.', 'With Caddy, one line is enough:', '$ caddy reverse-proxy --from home.example.org --to localhost:8080', 'Then tell EveryoneHome its address, so invite links point to it:', '$ docker run … -e EH_PUBLIC_URL=https://home.example.org -e EH_TRUST_PROXY=1 …']],
      ['4. Create your circle', ['Open the setup link on your phone, name the circle, write down the recovery code (it brings the circle back if every phone is lost), and invite the first person with the QR code.']],
      ['With Coolify', ['New resource → Docker Compose → paste deploy/coolify/everyonehome.yaml from the repository, set the domain, deploy. The setup link is in the logs.']],
      ['When something isn’t right', [
        '> “This needs a secure connection”: you opened http:// or an IP address. Use the https:// address from your proxy.',
        '> No setup link in the logs: a circle already exists, or the link was used. Run the admin setup-code command above.',
        '> Invite links show localhost: set EH_PUBLIC_URL to the address people open.',
        '> Arrivals only arrive when the app is open: on the phone, allow location “all the time” for EveryoneHome.',
        '> Everyone shows the same IP in the logs: set EH_TRUST_PROXY=1 behind a proxy.',
      ]],
    ],
  },
  comparePage: {
    meta: 'EveryoneHome compared with Life360, Find My and Google Maps',
    title: 'How it compares, honestly',
    lead: 'Big location apps are polished and free to start. Here’s what differs, without the marketing. Facts about other apps can change; check their own pages too.',
    cols: ['', 'EveryoneHome', 'Life360', 'Apple Find My', 'Google Maps sharing'],
    rows: [
      ['Who can read where you are', 'Only your circle, on their devices', 'Life360 and the people you share with', 'Apple says it’s end-to-end encrypted; your contacts', 'Google and the people you share with'],
      ['Where the data lives', 'A server you run', 'Life360’s cloud', 'Apple’s cloud', 'Google’s cloud'],
      ['Price', 'Free, no paid tier', 'Free plan; paid plans for history, more places and extras', 'Free with Apple devices', 'Free'],
      ['Ads or data sharing', 'None', 'See their privacy policy', 'No ads', 'Tied to your Google account'],
      ['Phones', 'Android, iPhone, any browser', 'Android, iPhone', 'Apple devices only', 'Android, iPhone'],
      ['Arrive / leave notes', 'Yes, worked out on the phone', 'Yes', 'Yes', 'Some'],
      ['Help button', 'Yes, with live position until you’re okay', 'Yes', 'No (Emergency SOS is separate)', 'No'],
      ['Open source', 'Yes, AGPL-3.0', 'No', 'No', 'No'],
      ['You must run a server', 'Yes (one container)', 'No', 'No', 'No'],
    ],
    notes: [
      ['What they do better', 'Zero setup, crash detection and driving reports (Life360), the huge Find My network for lost devices (Apple), and the map you already use (Google). If you don’t want to run anything, they’re the easy choice.'],
      ['What EveryoneHome does better', 'Nobody but your circle can read where you are, not even whoever runs the server. It costs nothing, has no ads, works across Android, iPhone and the web, and the code is open for anyone to check.'],
      ['The trade-off', 'Someone in the circle runs a small server. On iPhone, background alerts currently come through a Telegram bot with generic messages, until a native option arrives.'],
    ],
  },
  whoPage: {
    meta: 'Who EveryoneHome is for',
    title: 'Made for people who look out for each other',
    lead: 'Not to keep an eye on anyone. To stop wondering, and to know someone would notice if you needed them.',
    stories: [
      ['Two people, two commutes', 'Giulia cycles home late after rehearsals; Tom takes the night train. They don’t text “home?” any more: the app says “Giulia arrived at Home” and both go to sleep calmer. When one of them wants a quiet evening, “Pause sharing until tonight” is one tap.'],
      ['Friends walking home', 'Four friends who leave the pub at different times share a circle. “I’m on my way home” goes out with one tap, and the arrival follows by itself. If someone holds the help button, everyone sees where they are until they say they’re okay.'],
      ['A family with grandparents', 'Nonna Rosa uses simple mode: big buttons, large text, “I’m okay”, “Call”. Her daughter sees she got back from the market without phoning three times a day. The grandchildren see Nonna’s house on the map and nothing more than they need.'],
      ['Teenagers, with respect', 'A teenager shares arrivals at school and home, and can see who looked at their position today. It’s visible both ways and they can pause it. It’s a conversation, not a leash.'],
      ['Living far apart', 'Siblings in three countries keep one circle for their parents and each other. Arrivals after a long trip, a quick “how are you?”, and nothing stored anywhere they don’t run themselves.'],
    ],
    closing: 'Every circle decides its own rules. There is no hidden mode, and everyone can see who is in the circle and who looked at them today.',
  },
};
