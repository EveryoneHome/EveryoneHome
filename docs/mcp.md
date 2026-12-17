# Ask your assistant (MCP)

`everyonehome mcp` is a small [Model Context Protocol](https://modelcontextprotocol.io)
server that runs **on your computer**. It joins your circle as a **viewer**
(it sees, never shares), decrypts locally, and lets an assistant answer
questions like "Is Giulia home yet?" or "What happened this afternoon?".

Your server still sees only ciphertext. Everyone in the circle sees the
assistant in the member list, with a 🤖, and an admin can remove it at any time.

## Set up

1. In the app, an admin opens **Circle → Invite**, chooses **Viewer**, and
   copies the link.
2. On your computer:

   ```sh
   everyonehome mcp setup -name "Assistant" 'https://home.example.org/join#t=…'
   ```

   Credentials are saved in `~/.config/everyonehome/mcp.json` (0600).
3. Add it to your assistant's MCP configuration:

   ```json
   { "mcpServers": { "everyonehome": { "command": "everyonehome", "args": ["mcp"] } } }
   ```

## Tools

| Tool | What it answers |
| --- | --- |
| `circle_status` | how everyone is: place, since when, battery, paused, help requests |
| `where_is` | one person's place, or position and distance from the nearest place |
| `recent_updates` | arrivals, departures, check-ins and help requests (last 12 h by default) |
| `places` | the circle's places |

The server tells the assistant to answer warmly and never to frame sharing as
monitoring: people chose to share with each other.
