# main-site

What Vercel deploys, served at <https://wordle.uwuapps.org>. No build step:
these files are served as they are, and `api/` holds the serverless
functions.

| Path | What it is |
| --- | --- |
| `index.html` | The game page. Its `<head>` is the template every other page copies. |
| `404.html`, `404.css` | Not-found page. Not yet on the theme system. |
| `sw.js` | Service worker: the offline shell, and the update bar's waiting worker. |
| `manifest.json` | PWA manifest. |
| `wordlist.json` | Every word, grouped by length. Answers and valid guesses for both round types. |
| `api/` | The game API, the only place ranked rounds are judged, and `api/turn.js`, the relay credentials for network races. |
| `css/` | `theme.css` is the uwuapps theme system verbatim; `style.css` is this app, using theme tokens only; `liquid-glass.css` is the liquid glass. |
| `js/` | ES modules, with `app.js` as the entry point. Every file here must be in `PRECACHE` in `sw.js`. |
| `images/` | Manifest screenshots. |

## Liquid glass

The top bar, the chat and the dialogs are liquid glass, to
`docs/liquid-glass-spec.md` at the repo root: they bend the page behind them
in Chromium, and are frosted with lit edges elsewhere. The game card and race panels are
content, so they stay plain. `js/glass-page.js`, `js/glass-blobs.js` and `css/liquid-glass.css` are
copied from the spec unchanged; `js/glass.js` says what is glass here.
Graphics Low in Settings brings back the plain frosted glass.

## The page

The page opens on a round: a board, a keyboard and nothing to read first. A
chip says whether it is **Ranked** or **Practice**, and the length picker next
to it sets 4 to 14 letters. With no guess made, a new length starts a new
round straight away; mid-round, it applies from the next one. Hard mode shows
as a second chip.

A finished ranked round that was solved can go on the leaderboard under a
name. The top bar opens a network race, How to play, Stats, the Leaderboard,
Settings and Theme.

| Module | What it does |
| --- | --- |
| `app.js` | Boot, and the theme modal wiring. |
| `game.js` | The board, keyboard, ranked and practice rounds, resuming, giving up and the result; and the leaderboard submit that the race screen shares. |
| `rules.js` | Marking a guess, hard mode, scoring, reading the word list. Shared with `api/`. |
| `words.js` | Loads `wordlist.json` for practice rounds and checking guesses before they are sent. |
| `api.js` | Calls to `/api/`, and this browser's random `client_key`. |
| `net.js` | Pairing over PeerJS, from `docs/STUN-p2p-spec.md`, with the TURN fallback of `docs/CFTURN-p2p-spec.md`. |
| `race.js` | Network races on top of `net.js`: the lobby, hosting, joining, each player's own ranked round, the messages, and the race screen. |
| `racecore.js` | The host's side of a race with no page attached: every board, ranked progress, the standings, the snapshot, and the checks every message from another device goes through. Tested by `scripts/test-race.mjs`. |
| `qr.js` | QR encoder for the join link, from uwuPromptr, so it works offline. |
| `stats.js` | The stats window: this device's record and the ranked one from the database. |
| `leaderboard.js` | The leaderboard window, both boards. |
| `settings.js` | The settings window and the settings themselves. |
| `glass.js`, `glass-page.js`, `glass-blobs.js` | Liquid glass: what is glass here, and the lens that draws it (see Liquid glass). |
| `theme.js` | The theme system with time-based mode, from `docs/uwuapps-theme.md`, `APP_KEY` "wordle". |
| `icons.js` | Inline SVG icons. No emoji and no icon font. |
| `ui.js` | Icon hydration, modals, HTML escaping, local storage that never throws. |
| `update-bar.js` | Service worker registration and the update bar, as in `docs/update-bar-spec.md`. |

## Settings

Kept in this browser's local storage, under `wordle.settings`. The other keys
all start `wordle.` too: the theme, the round in progress, the stats, a random
client key that ties this browser to its own ranked rounds, and, for races, a
random id that keeps a seat across a reload (`wordle.raceId`), the last code
joined (`wordle.lastCode`), the code hosted (`wordle.hostCode`) and the name
used in a race (`wordle.raceName`). In session storage, per tab:
`wordle.relayCode`, `wordle.raceActive` and `wordle.raceRound` (this tab's
round in the race on screen, so a reload takes it back).

| Setting | Default | What it does |
| --- | --- | --- |
| Leaderboard name | not set | Checked by `/api/leaderboard/name`; also saved by every successful submit. |
| Add solved rounds automatically | off | Submits every solved ranked round under the saved name. Needs a name; clearing it turns this off. |
| Hard mode | off | Green letters stay in place and gold letters must be used again. Fixed per round from when it starts; checked by the API for ranked rounds. |
| Word length | 5 | Set from the game card. |

## Stats

Two records in the stats window:

- **This device**: every round finished in this browser, practice included,
  under `wordle.stats` in local storage.
- **Ranked**: every ranked round this browser has played, worked out by
  `wordle_stats()` in the database from `wordle_rounds`. A round counts once
  it is solved or lost, or once it is a day old with a guess in it.

Both show played, win rate, current and best streak, and how many guesses
each win took.

## Network races

Two to four devices, one host and up to three guests, race to solve **the
same word** at once, each on their own board. The people button in the top bar
opens the panel: Host a race, or Join with a code. A join link is
`/join?id=CODE` (`vercel.json` rewrites `/join` to the page, and `sw.js` serves
it the cached page), which opens the panel with the code filled in and joins
at once; so does `/?id=CODE`. The solo game steps aside while the race is on
screen. Races are **ranked** (see below), and fall back to **unranked** when
the host cannot open a ranked one.

**The race.** The host shows the code in large type, the link and a centred QR
code with its white quiet zone, a word length picker (from the lengths the
word list has) and the players who have joined; Start needs at least two.
Everyone then types guesses on their own board and keyboard, and sees each
other player as a small board of coloured tiles with no letters, and how many
guesses they have made. A board ends when it is solved, runs out of tries (one
more than the word has letters, never fewer than six, as in a normal round) or
gives up (twice, so a slip does not end it). When every board has ended the
standings show: solved boards first, by fewer guesses and then who finished
first (by the host's clock), then the rest by the points their guesses found
(`tally` in `js/rules.js`). Solved boards also show their score. The host can
**Play again** with a new word (a new race, so a new `race_id`), or go back to
the lobby for more players; the host can also end the race for everyone,
twice, which gives up every board still going, on every device. A guest that
reloads or drops mid race comes back to its own board with the same code and
the same seat, and to its own round on the server (a host that reloads returns
to its lobby on the same code, but its race is lost); a guest silent for 6
seconds is dropped, and a board whose player has gone does not hold the race up.

**Ranked.** The host's device asks `POST /api/round/new` with
`{ client_key, length, race: true }`. The server makes the host an ordinary
ranked round (never hard mode) and a `race_id`, and keeps the word. Every other
device asks `{ client_key, race_id }` and gets a ranked round of its own, in
its own `wordle_rounds` row with its own `client_key`, on the host's word,
length and tries; the reply never has the word. The rules for who may join are
in `api/_lib/race.js` and tested in `scripts/test-race.mjs`: four players at
most (the guest that loses a race for the last seat deletes its round and gets
`409 race_full`), ten minutes after the host's round started (`410 race_over`),
and a device that already has a round in the race gets the same one back, which
is how a reload carries on. Each player then plays the same way as in the solo
game, through `/api/round/guess`, `giveup` and `state`, with the same scoring
and the same anti-cheat, and submits a solved round to the leaderboard through
`/api/leaderboard/submit` with the same form once the round is over. **Nobody
learns the word before their own round is over, the host included**: the host's
device never has it. A player who joins after the start, inside the ten
minutes, joins ranked too: the host seats them and gives them a board, and
their device asks for a round as soon as it sees the race.

Starting or joining a race starts a ranked round for this player, which ends
their other live rounds like any new round: a solo round with a guess in it is
a loss, one without is deleted. So the race screen asks first, the way Give up
does: with such a round, the first tap on Host a race or Join only says so,
and the second goes ahead (a join link opens the first screen rather than
joining). `soloAtStake()` in `js/game.js` says whether there is one. A reload
in the middle of a race does not start a solo round meanwhile
(`wordle.raceActive`), since that would end the race round.

**What crosses the channel** in a ranked race: the lobby, the host's start
(`raceId`, length and tries in the snapshot), each player's progress and the
standings. A player's progress is `{ type: "progress", r, marks, status,
points }`, sent to the host after every guess and repeated once a second while
the host is behind: `marks` is the colour pattern of each guess so far, and
nothing else about it. **No letter and no word is ever sent**, in either
direction, before or after a round is over; a device shows its own letters and,
once its own round is over, the word, from the server's reply. The host checks
progress with `applyProgress` in `js/racecore.js`: right length, no more rows
than tries, rows only ever grow and a row shown never changes, nothing after an
all green row, points clamped to the best score. A claimed `solved` or `lost`
is not taken at its word: a board is solved when its last row is all green and
lost when it has used its tries, and the finish time is the host's clock. The
host then sends every device the same snapshot on every change and 20 times a
second. Others show as coloured tiles; the snapshot has no `guess` fields at
all, and a page ignores any it is sent. A player can lie about their own
progress, which only changes the standings on screen: their score and the
leaderboard are the server's.

A guest whose own join fails (offline, the race full, too late, or the server
erroring) sees why on its board, with **Try joining again**; it cannot play a
ranked race unranked, since nobody on the channel has the word.

**Unranked fallback.** If the host's `race: true` call fails for any reason
(offline, a 4xx or 5xx, or migration 004 not run, which makes the function call
fail), the host picks the word on its own device from the same answer pool as
offline practice (so names and the `NEVER_ANSWERS` slurs are never answers),
and the race is played as races were before ranking, the host authoritative per
`docs/STUN-p2p-spec.md`: a guest sends `input` (the word it wants to guess),
the host checks it (the race has started, the board is live, the word has the
right length and is in the word list, or is the answer), marks it with
`js/rules.js`, and sends each guest a full snapshot; a refused guess comes back
as `reject` with the reason. While it is on, a snapshot holds a player's own
letters and marks, and every other player's marks only; the word and everyone's
letters are sent once the race is over. During an unranked race the host's own
device has the word, so a host that looks in the console can see it, which is
why nothing in it is ranked: no leaderboard submission, no ranked stats, and
nothing in this device's stats. Every screen of it says **Unranked**: the chip
by the board, the standings and a note under them, and the host's status line
says why. The next race the host starts tries ranked again.

**Messages in both modes.** Snapshots carry the host's time, and a guest that
hears nothing for 2 seconds says the link looks stale. Guests `ping` once a
second, and the host drops one it has not heard from. Every message is checked
against an allowlist of types and clamped before it is believed
(`js/racecore.js`), unknown types are ignored, and names are only ever drawn as
text. `hello` carries the protocol version; a host on a different one answers
`reload`. A fifth player gets `full`, and one arriving after the start of an
unranked race, or after the ten minutes of a ranked one, gets `started`.

**Leaving.** A guest leaving on purpose sends `bye` and frees its seat. With
nobody left in the lobby the code is retired for a fresh one, so a code shown
to a room for one race does not keep working into the next. A channel that
closes without `bye` leaves the seat to come back to. The host leaving sends
`closed` so its guests stop trying. Opening a second host tab on the same code
gets a fresh code, once.

**Pairing** is per `docs/STUN-p2p-spec.md` and `docs/CFTURN-p2p-spec.md`.
PeerJS 1.5.4 loads from cdnjs only when somebody hosts or joins, and is never
cached by the service worker. Codes are six characters, and the screen is kept
awake while hosting or joined (wake lock). Every `new Peer` passes an explicit
ICE list through `peerOptions()`, so PeerJS's own public relay is never used.

**Direct first, relay second.** A guest first tries for 15 seconds with STUN
only, which works on the same wifi or a hotspot. If that cannot reach the
host (`unreachable`, and only that), it fetches TURN credentials from
`/api/turn` and tries once more, for 20 seconds, with Cloudflare's relay added
to the same STUN list. The screen says "Trying another route." meanwhile, and
never shows the failure in between. After 5 seconds of a slow direct attempt
the credentials are fetched ahead. A code that needed the relay is remembered
for the tab (`sessionStorage`), so a reconnect after the phone was locked goes
straight to it. If the credentials cannot be had (403, 429, 503, offline), the
guest shows the same "Could not reach the other device" message as without the
relay. A wrong code, a broker error or a dropped link never touches the relay.
The host is unchanged and stays STUN only; a relayed guest shows "Connected via
relay." once connected.

The relay carries DTLS encrypted packets: Cloudflare sees both IP addresses
and how much passes, never the guesses. Credentials live only in memory, never
in storage. No TURN URL is in the site's files; `scripts/check-turn.mjs`
fails if one appears. A snapshot of a race of four is about 1 KB, so 20 a
second is roughly 20 KB/s to each guest, in line with the relay budget in the
root README.

To test the relay on purpose, open the console on the guest and run
`(await import("/js/race.js")).join("CODE", { forceRelay: true })`, then
check the selected pair in `chrome://webrtc-internals` or `about:webrtc`: it
should have a `relay` candidate.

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
- Manual setup: a Vercel Firewall rule on `/api/match`, keyed by IP, 120
  requests per 60 seconds, action Deny.

## API

All take and return JSON. Round endpoints need `client_key`, a random id the
browser keeps in local storage. A round is only visible to the key that
started it, and the answer is only in a reply once the round is over.

| Endpoint | Body | Returns |
| --- | --- | --- |
| `POST /api/round/new` | `client_key, length?, hard_mode?` | the round view |
| `POST /api/round/new` | `client_key, length?, race: true` | the round view and `race_id`: a race's host round (never hard mode) |
| `POST /api/round/new` | `client_key, race_id` | a round of this client's own in that race, on the host's word, length and tries, with `race_id`; never the word. `404 no_race`, `409 race_full`, `410 race_over`. The same round again if this client has one |
| `POST /api/round/guess` | `round_id, client_key, guess` | the round view, with the new row |
| `POST /api/round/state` | `round_id, client_key` | the round view |
| `POST /api/round/giveup` | `round_id, client_key` | the round view, with `answer` |
| `POST /api/leaderboard/submit` | `round_id, client_key, name` | `name, rank, best_score, total, rounds, total_rank` |
| `POST /api/leaderboard/name` | `name` | `name`, cleaned, or a `400` saying why not |
| `GET /api/leaderboard` | `?board=best` (default) or `?board=total` | `board, entries`, cached 30 s |
| `POST /api/stats` | `client_key` | `played, wins, current_streak, best_streak, distribution` |
| `POST /api/turn` | `{}` | `iceServers, ttl`: Cloudflare TURN credentials for 4 hours, for network races |

The round view:

```json
{
  "round_id": "…",
  "length": 5,
  "max_guesses": 6,
  "hard_mode": false,
  "rows": [{ "guess": "crane", "marks": ["absent", "present", "correct", "absent", "absent"] }],
  "solved": false,
  "lost": false,
  "gave_up": false,
  "score": 0,
  "expired": false,
  "created_at": "…"
}
```

Errors are `{ "error": code, "message"? }` with a matching status: `400` bad
input or a guess the rules refuse (`wrong_length`, `not_in_list`,
`hard_mode`, each with a message to show) or a bad `race`/`race_id`, `404` no
such round or race (`no_race`), `409` round over, busy, flagged or a full race
(`race_full`), `410` round or submission more than a day old, or a race
started more than ten minutes ago (`race_over`), `503` Supabase not
configured. A race call before migration 004 is applied fails as an upstream
error (`502`), which the page answers by playing the race unranked.

Once a round is over the view also has `answer`, and `leaderboard_ok`: false
on a solved round means the anti-cheat flagged it.

`/api/turn` answers only pages on this same site, plus any origin listed in
`TURN_ALLOWED_ORIGINS`, and `403` to anything else. It answers `503` when
switched off or not configured, and `502` when Cloudflare fails. It does not
need Supabase. Its rate limit, 30 an address per minute, is a Vercel Firewall
rule, set in the dashboard rather than in code: see the root README. The origin
check stops other websites, not scripts; the rate limit and the emergency stop
in the root README are the cost guard.

## Anti-cheat

Kept simple, and all on the server:

- The answer is never in a reply while the round is live, and the score is
  read from the round, never from a request.
- Every guess's arrival time is kept in `guess_times`. A guess that arrives
  less than `FASTEST_GUESS_MS` (500 ms, in `_lib/game.js`) after the round
  started or after the previous guess sets `flag = 'too_fast'`. People read
  and type; scripts do not. Half a second leaves room for a fast typist with
  a memorised opener, or with reduced motion on.
- A flagged round is not refused or slowed: it plays on and counts in the
  player's stats, so a script learns nothing mid-round. It only cannot be
  submitted, and the result says why.
- Submitting needs the `client_key` that played the round. Another browser's
  round reads as `404`.
- In a race, each player's round is a normal row and is judged the same way;
  the word is not sent to anyone before their own round is over. What cannot
  be stopped is a player who has finished telling the others the word by
  another route, or being told it by the host's tab. The same word in one
  race is the design, so race scores are only as honest as the room.

There is no rate limiting on the game endpoints. (`/api/turn` has one, a Vercel
Firewall rule: see above.)

| Scoring | |
| --- | --- |
| Tries | `max(6, letters + 1)`, or 6 where the word list has no more words of that length than that. Fixed when the round starts, as `max_guesses`. |
| Multiplier | Tries on the first guess, down to 1 on the last. |
| A letter first shown to be in the word (green or gold) | 10 x the guess's multiplier |
| A letter first shown in place (green) | 10 x the guess's multiplier |
| Solving | 20 x letters x the solving guess's multiplier |
| Lost or given up | 0, and cannot be submitted |

All in `js/rules.js` (`maxGuesses`, `tally`, `scoreRound`), which the API
imports. A first-try solve is always the highest score: 1,200 for 5 letters,
6,240 for 12. During a ranked round the page shows the points so far and
what each guess added.

Leaderboard names are 20 characters at most: letters in any script, digits,
spaces, hyphens and underscores, with a word filter (`api/_lib/names.js`,
shared with MRT Station Guesser). Names are compared case-insensitively, so
anyone who picks the same name shares its entry.

| File | What it is |
| --- | --- |
| `round/*.js`, `leaderboard/*.js`, `stats.js` | The endpoints. |
| `_lib/game.js` | Ranked round rules, the speed check, the round view, optimistic updates. |
| `_lib/words.js` | `wordlist.json`, loaded with `require` so Vercel bundles it. |
| `_lib/http.js` | Input checks and error replies. |
| `_lib/names.js` | Leaderboard name cleaning and the word filter. |
| `_lib/supabase.js` | Supabase REST with the service role key. |

Vercel does not route files under `_lib/`.

## Offline

The page, its modules, the word list, the icons and the Jua font are
precached, so the site loads and plays with no connection. Offline, a new
round is a practice round, and the race panel says pairing needs a connection. A ranked round left open when the connection went
can wait until you are back, or be swapped for practice, which counts it as a
loss if it had a guess in it. Nothing under `/api/` is ever cached, `/api/turn`
included, and the service worker does not touch anything but GET.

## Updates

A new service worker installs and waits. The update bar at the top of the
page offers Reload or Not now, and nothing reloads until the reader asks. See
`docs/update-bar-spec.md`.

Bump `VERSION` in `sw.js` on every change to anything in this directory.

## Environment variables (Vercel)

Documented in `.env.example`. `.vercelignore` keeps every env file out of
deployments, since anything in this directory would otherwise be served.

| Variable | Used for |
| --- | --- |
| `SUPABASE_URL` | The shared uwuapps project. |
| `SUPABASE_SERVICE_KEY` | Service role key. Server side only, never sent to a browser. |
| `CF_TURN_KEY_ID` | Cloudflare TURN key ID. Without it, network races stay STUN only. |
| `CF_TURN_API_TOKEN` | That key's API token. Server side only, never sent to a browser. |
| `TURN_ALLOWED_ORIGINS` | Optional. Extra origins allowed to use `/api/turn`, comma separated. |
| `TURN_DISABLED` | Optional. Any value switches the relay off, after a redeploy. |
