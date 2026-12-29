# 7. Fair play, security and privacy

**This game is not cheat-proof, and no game is.** This page says what the server prevents, what it does not, and what to build next.

## What the client can never decide

Health, kills, money, position, ammunition, reload times, scores, round results and what is behind a wall. The client sends
buttons and a view direction. The server runs the game and answers with the result.

| Attack | Answer | Tested |
|---|---|---|
| Moving faster, or sending commands at triple speed | Each player gets a budget of commands per second; the rest is dropped | Yes |
| Teleporting, flying, passing through walls | Impossible to express: there is no "I am here" message | By design; the collision rules are tested |
| Firing faster, endless ammunition, no spread | The weapon runs on the server | By design; the weapon rules are tested |
| Claiming hits | The server traces every shot itself, at most 203 ms back in time | Yes |
| Seeing through walls | Enemies out of sight are not sent. What you could hear arrives as an inaccurate position | Yes |
| Broken or hostile packets | Every field is checked for size and range; repeat offenders are disconnected | Yes |
| Flooding | Limits per connection, per address and in total | Yes |
| A receiver too slow to keep up, filling the server's memory | Disconnected at 512 KB waiting | No |
| Forged proxy headers to dodge the limit per address | Only the address added by your own proxy counts | Yes |
| Hostile names | Control characters are removed, length is limited, names are never treated as markup | Yes |
| Taking somebody's seat after a disconnect | Needs a 124-bit random token | By design |
| Other web pages opening connections | Optional list of allowed origins (`ALLOWED_ORIGINS`) | Yes |
| Injected scripts | A content policy allows only the game's own files | Yes, the browser suite runs under it |

## What it does not prevent

- **Aim assistance, trigger bots and recoil scripts.** They press the same buttons a person could press. A browser cannot detect them.
- **A small amount of early information.** Enemies are sent slightly before they come into view and for up to 0.45 s after
  they leave it, so that nobody pops up or vanishes. In a test that moves the watcher to a new place every 2.5 s, 6.7% of the
  hidden enemies were known in that way.
- **Several accounts, playing with friends in the other team, insults.** There are no accounts and no moderation tools yet.

## What to build next, in this order

1. Accounts, so that a ban means something.
2. Match records on the server: time from sight to shot, headshot share, tracking behind smoke. Flag for review, never ban by
   formula alone.
3. Reporting and muting, plus a person who looks at reports.
4. Trust levels: new accounts meet new accounts.
5. Only with a native client: a protection service. Prefer one that runs while the game runs, without a permanent kernel driver,
   and explain to players what it reads.

## Privacy

| Data | Where | How long |
|---|---|---|
| Display name | Server memory | While connected, plus two minutes for the reserved seat |
| Network address | Server memory, to count connections | While connected |
| Settings and progress | The player's own browser | Until they clear it |
| Server log | Room codes, modes, number of people. No names, no addresses | As long as you keep the log |

No trackers, no analytics, no outside requests, no files written by the server. As soon as you add accounts, analytics or voice you
need a privacy notice, a legal basis, a way to delete data, and a decision about children's data. Ask a lawyer before launch.
