# Wordle

Guess the hidden word, from 4 to 14 letters, in six tries or more. Ranked
rounds go on the leaderboard, and practice rounds work offline.

Race two to four friends over the network: everyone solves the same word on
their own device, and each sees how the others are getting on. Races are
ranked: each player's round goes on the leaderboard like any other (when the
game server cannot be reached, the host's race is played unranked instead).

Live at <https://wordle.uwuapps.org>. A PWA and its game API, both on Vercel.

## What runs where

| Part | Runs on |
| --- | --- |
| `main-site/`, the PWA and the game API (`main-site/api/`) | Vercel, root directory `main-site` |
| Database, `wordle_*` tables | The shared uwuapps Supabase project |
| Network races | Browser to browser over WebRTC. PeerJS's public broker introduces the devices. When a guest cannot reach the host directly, it retries through Cloudflare's TURN relay, with short-lived credentials from `main-site/api/turn.js` |
| Relay credentials | Cloudflare Realtime TURN, key `CF_TURN_KEY_ID` |

**Privacy.** PeerJS's broker sees both devices' IP addresses while it pairs
them, and anyone in a race sees the others' public IP addresses, as in any
direct connection. When the relay is used, Cloudflare also sees the IP
addresses and how much traffic passes, never the guesses: the data channel is
DTLS encrypted end to end. In a ranked race the word and the letters of a
guess never cross the channel at all, only colours; each player's guesses go to
the game server like a solo round's, and a solved round is added to the
leaderboard the same way. In an unranked race (the fallback) the word and
guesses stay on the players' devices and nothing is sent to the leaderboard or
the database.

## Layout

```
README.md
docs/            the specs this is built to
migrations/      SQL to run in the Supabase SQL editor
scripts/         pre-deploy checks and tests
main-site/       the site Vercel deploys, including api/
```

`docs/` holds the specs the site is built to: `uwuapps-theme.md` and
`uwuapps-retrofit-time-mode.md` (the theme system with time-based mode),
`update-bar-spec.md`, `STUN-p2p-spec.md` (pairing) and `CFTURN-p2p-spec.md`
(the relay fallback on top of the STUN one).

## How a round works

**Ranked** (online): `/api/round/new` picks the word and keeps it in
`wordle_rounds`. The browser sends each guess and gets back the marks; the
answer only comes back once the round is over. Points build up guess by
guess, a first-try solve always scores the most, and a solved round can be
added to the leaderboard under a
name.

**Practice** (offline, or when the API does not answer): the page picks a
word from the precached `wordlist.json` and plays the same rules itself.
Practice rounds count in the device's stats but never reach the leaderboard.

Both use one rules file, `main-site/js/rules.js`, which the API imports too,
so the two cannot mark a guess differently.

**Tries** are one more than the word has letters, never fewer than six:
a 12 letter word gets 13. A length keeps six tries when the word list has
no more possible answers of that length than that, so nobody can simply try
them all; with today's list no length is that short. The number is worked
out when a round starts and kept with it.

**The word list** is `main-site/wordlist.json`, read by `indexWords` in
`js/rules.js`. Words longer than 14 letters are left out. An entry with a
capital, a name or an abbreviation (`Aaron`, `ACLU`), can be guessed but is
never the answer, and neither is a word in `NEVER_ANSWERS` there (slurs). A
round's own answer is always accepted, so changing the list never strands a
round already started.

**Scoring.** Each letter of the answer pays twice: once when a guess first
shows it is in the word (green or gold), and once when a guess first shows
where it goes (green). Each payment is 10 points times that guess's
multiplier, which is the number of tries on the first guess down to 1 on the
last. Solving adds 20 points per letter times the solving guess's
multiplier. Re-guessing what is already known earns nothing, so stalling
never pays, and a first-try solve is always the top score: 1,200 for 5
letters, 6,240 for 12. A lost round scores 0. `scripts/check-rules.mjs`
checks that no other way of solving reaches a first try's score.

**Anti-cheat.** The answer never reaches the browser during a ranked round,
and the score is worked out on the server. On top of that, the server times
every guess: one that arrives less than half a second after the round
started, or after the previous guess, is faster than a person can play, and
flags the round. A flagged round plays on and counts in stats but cannot go
on the leaderboard. Only the browser that played a round can submit it.

**Abandoning is a loss.** Starting a new ranked round ends any other live one
for that browser: one with a guess in it becomes a loss, one without is
deleted. Giving up takes two taps.

## Network races

The people button in the top bar opens the race panel. One device hosts and
shows a code, a link (`/join?id=CODE`) and a QR code; up to three more join
with any of them. The host picks the word length and starts the race, and
everyone then guesses the same word on their own board at once, seeing the
others' progress as coloured tiles without letters. A board ends when it is
solved, runs out of tries or gives up; when every board has ended, the
standings show (solved first, by fewer guesses then who was quicker; then by
points found), and the host can play again with a new word.

**Races are ranked.** When the host starts, its device asks the server to open
a race: `POST /api/round/new` with `race: true` makes an ordinary ranked round
for the host and a `race_id`. The server picks one word per race and keeps it.
Every other player's device asks with `{ race_id }` and gets a ranked round of
its own on that same word, length and tries (`api/_lib/race.js`: four players
at most, joinable for ten minutes after the host's round started, the same
round back for a device that asks again, and a guest that loses the race for
the last seat gives it back). From there a player guesses through
`/api/round/guess`, `giveup` and `state`, and adds a solved round to the
leaderboard through `/api/leaderboard/submit`, exactly as in the solo game:
same scoring, same anti-cheat, same submit form once the round is over. A race
is never hard mode. **Nobody learns the word before their own round is over,
the host included**; the host's device never has it. Players who arrive after
the start but inside the ten minutes join ranked as well.

**What crosses the channel.** Only the lobby, the host's start (its `race_id`
and length), each player's progress, and the standings. A player's progress
(`progress`, sent to the host after every guess) is the colour pattern of each
guess, never a letter, plus solved, lost or given up; the host checks it
against the race's length and tries, works solved and lost out from the marks
itself rather than believing the claim, takes the finish time from its own
clock, and sends everyone the same snapshot on every change and 20 times a
second. A device shows its own letters, and the word once its own round is
over, from the server.

**Starting a race starts a ranked round for you**, which ends your other live
round the way any new round does: a solo round with a guess in it becomes a
loss, one without is deleted. So the race screen asks first, like Give up: the
first tap on Host a race or Join says so, and a second goes ahead (a join link
opens the first screen instead of joining straight away). Practice rounds are
untouched. Leaving a race does not end your round, but the next round you start
does, as always. End race gives up every board still going, on every device.

**The unranked fallback.** If the host cannot open a ranked race when it
starts (offline, the server answering an error, or migration 004 not applied
yet), the race is played as before and says **Unranked** on every screen and
in the standings: the host's device picks the word from the pool practice
rounds use, checks every guess and marks it with `js/rules.js`, a guest sends
the word it wants to guess, and nothing goes to the leaderboard, the ranked
stats or this device's stats. A guest cannot play a ranked race unranked,
since nobody holds its word: if its own join fails, it sees why (full, too
late, no connection) and can try again.

Pairing is per `docs/STUN-p2p-spec.md`, with the Cloudflare TURN fallback of
`docs/CFTURN-p2p-spec.md`. Same wifi, or a hotspot from one of the devices, is
the most reliable way in. Races need a connection to pair, even though the rest
of the app works offline.

## Online matches

"Find a match" in the race panel pairs a player with strangers who are also
searching, then plays an ordinary ranked race (with its usual unranked
fallback) over the same pairing as a hosted race.

- The player picks a match size, 2 to 4. Only players who picked the same
  size are matched. The browser polls `POST /api/match` about every two
  seconds (`js/matchmaking.js`); the queue is the table shared by every
  uwugames app (`migrations/005_uwugames_matchmaking.sql`).
- Skill first, then anyone: the server works out each search's skill once,
  and the SQL matches within a window of 0.1 that widens to anyone after 30
  seconds. Unrated players count as 0.5.
- Skill is a percentile (1 is best) among everyone who has submitted ranked
  rounds, from this browser's own `client_key`: the mean of its best three
  submitted round scores (`wordle_match_skill`,
  `migrations/006_wordle_match_skill.sql`, called by `api/_lib/skill.js`).
  Without that migration players are matched unrated.
- The longest-waiting player hosts, with their code and options; the others
  join it, retrying "nobody is hosting" for 20 seconds. The host starts the
  race when everyone matched is in, or after 30 seconds with two or more, and
  gives up with "Search again" if nobody came.
- A reload reopens the match as an ordinary party: the tab remembers the match
  for 15 minutes (`sessionStorage`). The host hosts again under the same code
  (its personal host code is untouched) and starts by hand; guests rejoin the
  same code, retrying for 20 seconds, and get their same ranked round back.
  Nothing searches again.
- Manual setup: a Vercel Firewall rule on `/api/match`, keyed by IP, 120
  requests per 60 seconds, action Deny.

## Live chat

Every network race and online match has a chat (the speech bubble button in the
race screen), in the lobby and during play.

- Peer to peer only: messages go over the race's own connection, relayed by the
  host. They are never sent to or stored on a server, and are gone when the
  game ends. `main-site/js/chat-core.js` is the file shared by every uwu game.
- Free text up to 140 characters, run through the GFTV word filter (links
  become `[link]`), plus one-tap quick reactions. The host cleans every
  message, so a modified client cannot skip the filter for anyone else.
- Host-enforced rate limit: 3 messages per 5 seconds per player; over it, only
  the sender is told to slow down.
- Mute a player (this device, this session) from their message; "Turn chat
  off" in the panel or in Settings hides chat on this device and drops
  anything sent to you (the host still relays for others).
- The host can remove a guest ("Remove" next to their name, with a confirm):
  they are told, their seat is freed, and they cannot rejoin that session.
- Kicks also use a hidden random per-browser id (`js/player-id.js`), so a reload does not get round them. The id is not the leaderboard key and never leaves the game connection: it goes only to the host in the guest's hello.

## First setup

1. Run `migrations/001_wordle_schema.sql`, `002_wordle_anticheat.sql`,
   `003_wordle_tries_by_length.sql` and `004_wordle_race.sql`, in that order,
   in the Supabase SQL editor. Run 004 before deploying the site version that
   starts ranked races; until it is applied, solo rounds are unaffected and
   races fall back to unranked.
2. On the Vercel project (root directory `main-site`), set `SUPABASE_URL`
   and `SUPABASE_SERVICE_KEY` for the shared uwuapps project, and, for the
   relay, `CF_TURN_KEY_ID` and `CF_TURN_API_TOKEN` (a key made under
   **Realtime > TURN Server** in the Cloudflare dashboard; best as team-level
   shared variables linked to each project). See `main-site/.env.example`.
   `TURN_ALLOWED_ORIGINS` and `TURN_DISABLED` are optional.
3. **The relay's rate limit, a manual step.** In the Vercel project,
   **Firewall > Configure > New rule**. If Request Path equals `/api/turn`,
   then Rate Limit, keyed by IP, 30 requests per 60 seconds, action Deny
   (429). This is the relay's cost guard; nothing in the code replaces it.
4. Point `wordle.uwuapps.org` at the project and deploy.

Until the migration and the two Supabase variables are in place, the API
answers `503 not_configured` and every round is a practice round. Nothing
breaks. Without the Cloudflare variables, `/api/turn` answers 503 and network
races stay STUN only: they work on the same wifi, or with a hotspot from one
of the devices, and often across networks, but not always.

## The relay: cost and emergency stop

Cloudflare bills relayed data sent to clients: the first 1,000 GB a month is
free, then $0.05 per GB. There is no subscription. Only guests whose direct
path failed use the relay, at about 80 MB per relayed guest-hour. Watch usage
under **Realtime** in the Cloudflare dashboard. To switch the relay off,
fastest first:

1. Delete or regenerate the TURN key in the Cloudflare dashboard. Immediate.
   To turn it back on, make a new key, update `CF_TURN_KEY_ID` and
   `CF_TURN_API_TOKEN` in Vercel, and redeploy.
2. Set `TURN_DISABLED` to any value in Vercel and redeploy. Keeps the key.
   Remove it and redeploy to turn the relay back on.

Either way races fall back to STUN only. Credentials already handed out keep
working until their 4 hour TTL ends, unless the key is deleted.

## Migrations

SQL for the shared uwuapps Supabase project, in `migrations/`. Paste each file
into the SQL editor and run it once, in number order.

**Never edit a file once it has been run.** Every change is a new file with
the next number.

| File | What it does |
| --- | --- |
| `001_wordle_schema.sql` | The rounds and leaderboard tables, both leaderboard views, and the start round, submit, stats and prune functions. |
| `002_wordle_anticheat.sql` | Guess times and a flag on each round; submit needs the playing browser's `client_key` and refuses flagged rounds. |
| `003_wordle_tries_by_length.sql` | Each round keeps its number of tries; start round takes it, and stats count wins past six guesses. |
| `004_wordle_race.sql` | Ranked network races: a `race_id` on each round, and start round takes it (the five argument version is dropped so existing calls resolve to the new one). Needed for ranked races; without it a race is unranked. |
| `005_uwugames_matchmaking.sql` | The shared online match queue (same file in every uwugames repo, safe to run again). |
| `006_wordle_match_skill.sql` | `wordle_match_skill`, a player's percentile for online matches. Optional: without it players are matched unrated. |

Every table has row level security on with no policies. Only the service role
key, used by the Vercel functions, can read or write.

## Before every deploy

1. Bump `VERSION` in `main-site/sw.js`. Without it, returning visitors keep
   the previous build and never see the update bar.
2. Run the checks, from the repo root, with Node 18 or later and no installs:

```
node scripts/check-rules.mjs
node scripts/check-sw.mjs
node scripts/check-precache.mjs
node scripts/check-theme.mjs
node scripts/check-turn.mjs
node scripts/test-race.mjs
```

| Script | Fails when |
| --- | --- |
| `check-rules.mjs` | A rule in `js/rules.js` marks repeated letters or hard mode wrong, the word list is indexed wrong, or `wordlist.json` has no 5 letter answers. |
| `check-sw.mjs` | `skipWaiting()` or `clients.claim()` appear outside the service worker's message handler, or another update bar rule breaks. |
| `check-precache.mjs` | A `PRECACHE` entry is missing on disk, or a module, stylesheet or the word list is not precached. |
| `check-theme.mjs` | A page's pre-paint script drifts from the hours or key in `js/theme.js`. `404.html` is skipped until it is on the theme system. |
| `check-turn.mjs` | A `turn:` or `turns:` URL, or (with the variables set in the shell) a Cloudflare key ID or API token, appears in anything the browser can load. |
| `test-race.mjs` | A race rule breaks: the checks on every message, the host's boards, ranked progress and standings, who may join a ranked race (four players, ten minutes, the same round back, a full race), the API refusing to tell a guest the word, or a snapshot or message that shows the word or a letter early, in either mode. |

## Not done yet

- `404.html` and `404.css` are still the old template and are not on the
  theme system.
- `browserconfig.xml` names `tile.png` and `tile-wide.png`, which do not
  exist.
- Plurals (`acres`, `abets`) can come up as answers.
