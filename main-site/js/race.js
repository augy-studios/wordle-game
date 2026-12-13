// Network races: two to four devices race to solve the same word, each on
// their own board. One device hosts and shows a code, a link and a QR code;
// the others join with any of them. The host starts the race, everybody
// guesses at once with the others' progress in view, and the race is over
// when every board has been solved, lost or given up. Races are unranked:
// nothing here touches the leaderboard or the ranked stats.
//
// Pairing is js/net.js, per docs/STUN-p2p-spec.md: PeerJS's public broker
// introduces the devices, then they talk directly. A guest that cannot reach
// the host that way retries once through a Cloudflare TURN relay
// (docs/CFTURN-p2p-spec.md). Same wifi, or a hotspot from one of the devices,
// is still the most reliable.
//
// The host is authoritative, as the spec asks. Its device picks the word from
// the same pool practice rounds use, checks every guess (length, the word
// list) and marks it with js/rules.js. A guest only sends the word it wants
// to guess, as an `input`. The host sends every guest a full snapshot on
// every change and 20 times a second. A guest does not show a guess until a
// snapshot has it. While the race is on, a snapshot holds a player's own
// letters and everybody else's marks only, so the others show as coloured
// tiles without letters; the word and every letter come once it is over.
//
// Messages, beyond the spec's hello, state, bye and full:
//
//   { type: "input", r, guess }   guest to host: a guess in race r
//   { type: "giveup", r }         guest to host: ends this guest's own board
//   { type: "ping" }              guest to host: the heartbeat
//   { type: "reject", r, reason } host to guest: the guess was not taken
//                                 (length, not_in_list or over)
//   { type: "started" }           host to guest: the race is on, so a new
//                                 guest cannot sit down
//   { type: "reload" }            host to guest: protocol mismatch
//   { type: "closed" }            host to guest: the host stopped
//
// See js/racecore.js for the rules and for the shape of a snapshot.
//
// The solo game is not touched. Opening this hides it, js/game.js ignores the
// keys while it is hidden, and closing brings it back as it was.

import {
  CODE_LENGTH,
  Guest,
  Host,
  PROTOCOL_VERSION,
  RELAY_TIMEOUT_MS,
  generateCode,
  getRelayIceServers,
  isRelayed,
  isValidCode,
  normaliseCode,
} from "./net.js";
import {
  MAX_PLAYERS,
  buildSnapshot,
  cleanGuestMessage,
  cleanName,
  cleanReject,
  cleanSid,
  cleanSnapshot,
  createRace,
  endAll,
  giveUp,
  places,
  playGuess,
  raceOver,
  standings,
} from "./racecore.js";
import { qrToSvg } from "./qr.js";
import { getSettings } from "./settings.js";
import { hydrateIcons, store } from "./ui.js";
import { isWord, loadWords, randomWord, triesFor, wordLengths, wordsReady } from "./words.js";
import { DEFAULT_LENGTH } from "./rules.js";

const $ = (id) => document.getElementById(id);

const HOST_CODE_KEY = "wordle.hostCode";
const LAST_CODE_KEY = "wordle.lastCode";
const SID_KEY = "wordle.raceId";
const NAME_KEY = "wordle.raceName";
// sessionStorage: the code that last needed the relay (see join), so a
// reconnect in this tab goes straight to it instead of failing the direct
// path for 15 seconds first.
const RELAY_KEY = "wordle.relayCode";
// sessionStorage: what this tab was doing, so a reload carries on with it.
const ACTIVE_KEY = "wordle.raceActive";

// Relay credentials are fetched ahead while a slow direct attempt runs.
const PREFETCH_AFTER_MS = 5000;
// A guest that hears nothing this long says the link looks stale; the host
// drops a guest it has not heard from in this long.
const STALE_MS = 2000;
const SILENT_GUEST_MS = 6000;
// 20 snapshots a second.
const TICK_MS = 50;
const PING_MS = 1000;
// How long a guest waits for the host to answer a guess.
const ANSWER_WAIT_MS = 3000;

// Tile flip timing, as in js/game.js.
const FLIP_STEP_MS = 160;
const FLIP_MS = 500;

const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "+zxcvbnm-"];
const MARK_WORDS = { correct: "right place", present: "wrong place", absent: "not in the word" };
const MARK_ORDER = { absent: 1, present: 2, correct: 3 };

const session = {
  get(key) {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      // Not remembered: the next reconnect tries direct first.
    }
  },
  remove(key) {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Nothing to forget.
    }
  },
};

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

let role = null; // "host", "guest" or null
let snap = null; // the snapshot on screen, the same shape on both ends

/* ---- shared ---- */

function ownSid() {
  let id = store.get(SID_KEY);
  if (!cleanSid(id)) {
    const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    id = Array.from(crypto.getRandomValues(new Uint8Array(14)), (b) => abc[b % abc.length]).join("");
    store.set(SID_KEY, id);
  }
  return id;
}

const joinLink = (code) => `${location.origin}/join?id=${code}`;

function ownName() {
  const typed = cleanName($("raceName").value);
  if (typed) store.set(NAME_KEY, typed);
  // Left empty, the host numbers the player.
  return typed || cleanName(getSettings().name);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const UNREACHABLE =
  "Could not reach the other device. Try joining the same wifi, or turn on a hotspot on one and join it from the other. Check the code is still the one on screen.";

const STATUS_TEXT = {
  idle: "",
  connecting: "Connecting.",
  waiting: "Waiting for players. Joining works best on the same wifi, or on a hotspot from this device.",
  connected: "",
  dropped: "The connection dropped. Reconnecting.",
  unreachable: UNREACHABLE,
};

let viaRelay = false;

function renderStatus(detail) {
  let text = detail.status === "error" ? detail.message : STATUS_TEXT[detail.status] ?? "";
  if (detail.relay && detail.status === "connecting") text = "Trying another route.";
  if (detail.relay && detail.status === "connected" && viaRelay) text = "Connected via relay.";
  say(text, detail.status === "error" || detail.status === "unreachable");
  if (detail.status === "connected" || detail.status === "waiting") wakeLock(true);
  if (detail.status === "idle") wakeLock(false);
}

function say(text, error = false) {
  $("raceStatus").textContent = text;
  $("raceStatus").classList.toggle("error", error);
}

// Keeps the screen on while in a race: a phone that sleeps drops out.
let lock = null;
async function wakeLock(on) {
  try {
    if (on && !lock && document.visibilityState === "visible") {
      lock = await navigator.wakeLock?.request("screen");
      lock?.addEventListener?.("release", () => (lock = null));
    } else if (!on && lock) {
      await lock.release();
      lock = null;
    }
  } catch {
    lock = null;
  }
}

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

// A button that has to be pressed twice, so a slip does not end a board.
function armed(button, label, armedLabel) {
  let at = 0;
  return () => {
    if (Date.now() - at < 3000) {
      at = 0;
      button.textContent = label;
      return true;
    }
    at = Date.now();
    button.textContent = typeof armedLabel === "function" ? armedLabel() : armedLabel;
    setTimeout(() => {
      if (at && Date.now() - at >= 3000) {
        at = 0;
        button.textContent = label;
      }
    }, 3100);
    return false;
  };
}

/* ---- the screen ---- */

const PANELS = ["raceChoose", "raceLobby", "racePlay", "raceOver"];
const viewOpen = () => !$("raceView").hidden;

function showPanel(name) {
  for (const id of PANELS) $(id).hidden = id !== name;
}

export function openRace() {
  lastSig = "";
  if (!viewOpen()) {
    document.querySelector("main.game").hidden = true;
    $("raceView").hidden = false;
    document.body.classList.add("in-race");
  }
  if (role && snap) render(snap);
  else showChoose();
}

function closeRace() {
  if (role) return;
  $("raceView").hidden = true;
  document.querySelector("main.game").hidden = false;
  document.body.classList.remove("in-race");
}

function showChoose() {
  lastSig = "";
  showPanel("raceChoose");
  $("raceStale").hidden = true;
  say(navigator.onLine === false ? "Network races need a connection to pair." : "");
  if (!$("raceName").value) $("raceName").value = store.get(NAME_KEY) || getSettings().name || "";
}

let lastSig = "";
// What the own board shows now: the race, the guesses drawn, and the guess
// being typed, which is this device's alone and never in a snapshot.
let drawn = { r: -1, key: "", rows: 0 };
let typed = "";
let lockedUntil = 0;
let pending = null; // a guess sent, not yet answered: { r, n, at }
let keyTimer = null;
const minis = new Map(); // seat index -> { li, tiles, name, status }

function tags(s, i) {
  const bits = [];
  if (i === s.you) bits.push("you");
  if (i === 0) bits.push("host");
  if (!s.seats[i].connected) bits.push("away");
  return bits.length ? ` (${bits.join(", ")})` : "";
}

// Draws a snapshot, but only while the race is on screen.
function render(s) {
  snap = s;
  if (!viewOpen()) return;
  // Snapshots come 20 times a second; most are the one before.
  const sig = JSON.stringify([s.phase, s.r, s.you, s.length, s.tries, s.answer, s.seats, role]);
  if (sig === lastSig) return;
  lastSig = sig;

  const host = role === "host";
  document.querySelectorAll("#raceView .host-only").forEach((el) => (el.hidden = !host));
  document.querySelectorAll("#raceView .guest-only").forEach((el) => (el.hidden = host));

  if (s.phase === "lobby") renderLobby(s);
  else if (s.phase === "over") renderOver(s);
  else renderPlay(s);
}

function renderLobby(s) {
  showPanel("raceLobby");
  // Nothing of the last race is kept on the board.
  drawn = { r: -1, key: "", rows: 0 };
  typed = "";
  pending = null;
  $("raceLobbyPlayers").replaceChildren(
    ...s.seats.map((seat, i) => node("li", seat.connected ? "" : "away", seat.name + tags(s, i)))
  );
  $("raceCount").textContent = `${s.seats.length} of ${MAX_PLAYERS} players`;
  $("raceGuestWord").textContent = `The word will have ${s.length} letters, with ${s.tries} tries.`;
  if (document.activeElement !== $("raceLength")) $("raceLength").value = String(s.length);
  if (role === "host") {
    const ready = s.seats.filter((x) => x.connected).length >= 2 && wordsReady();
    $("raceStartBtn").disabled = !ready;
    $("raceStartNote").textContent = !wordsReady()
      ? "Loading the word list."
      : ready
        ? ""
        : "Waiting for at least one more player.";
  }
}

/* ---- the own board ---- */

const rowEl = (r) => $("raceBoard").children[r];

function describeRow({ guess, marks }) {
  return [...guess].map((ch, i) => `${ch.toUpperCase()} ${MARK_WORDS[marks[i]]}`).join(", ");
}

function buildBoard(s) {
  const board = $("raceBoard");
  board.style.setProperty("--cols", String(s.length));
  board.style.setProperty("--rows", String(s.tries));
  board.innerHTML = Array.from(
    { length: s.tries },
    (_, r) => `<div class="guess-row" role="img" data-row="${r}">${`<span class="tile"></span>`.repeat(s.length)}</div>`
  ).join("");
}

function paintRow(s, r, animate) {
  const row = s.seats[s.you].rows[r];
  const el = rowEl(r);
  if (!el || !row?.guess) return;
  [...el.children].forEach((tile, i) => {
    tile.textContent = row.guess[i].toUpperCase();
    tile.className = `tile filled ${row.marks[i]}${animate ? " flip" : ""}`;
    tile.style.setProperty("--delay", `${i * FLIP_STEP_MS}ms`);
  });
  el.setAttribute("aria-label", `Guess ${r + 1}: ${describeRow(row)}`);
}

function paintTyping(popAt = -1) {
  if (!snap || snap.phase === "lobby") return;
  const me = snap.seats[snap.you];
  const r = me.rows.length;
  for (let n = r; n < snap.tries; n++) {
    const el = rowEl(n);
    if (!el) continue;
    const live = n === r && snap.phase === "game" && !me.over;
    const letters = live ? typed : "";
    [...el.children].forEach((tile, i) => {
      const ch = letters[i] ?? "";
      tile.textContent = ch.toUpperCase();
      tile.className = `tile${ch ? " filled" : ""}${i === popAt ? " pop" : ""}`;
    });
    el.setAttribute(
      "aria-label",
      live
        ? `Guess ${n + 1}, being typed: ${letters ? letters.toUpperCase().split("").join(" ") : "empty"}`
        : `Guess ${n + 1}: empty`
    );
  }
}

function paintKeys(s) {
  const best = {};
  for (const { guess, marks } of s.seats[s.you].rows) {
    if (!guess) continue;
    [...guess].forEach((ch, i) => {
      if (!best[ch] || MARK_ORDER[marks[i]] > MARK_ORDER[best[ch]]) best[ch] = marks[i];
    });
  }
  document.querySelectorAll("#raceKeyboard .key").forEach((el) => {
    const k = el.dataset.key;
    if (k.length !== 1) return;
    el.classList.remove("correct", "present", "absent");
    if (best[k]) el.classList.add(best[k]);
    el.setAttribute("aria-label", best[k] ? `${k.toUpperCase()}, ${MARK_WORDS[best[k]]}` : k.toUpperCase());
  });
}

function buildKeyboard() {
  const kb = $("raceKeyboard");
  kb.innerHTML = KEY_ROWS.map(
    (row) =>
      `<div class="k-row">${[...row]
        .map((k) => {
          if (k === "+") return `<button type="button" class="key wide" data-key="enter">Enter</button>`;
          if (k === "-")
            return `<button type="button" class="key wide" data-key="back" aria-label="Backspace"><span data-icon="backspace"></span></button>`;
          return `<button type="button" class="key" data-key="${k}">${k.toUpperCase()}</button>`;
        })
        .join("")}</div>`
  ).join("");
  hydrateIcons(kb);

  // A tap must not leave focus on a key, or the next Enter would press it.
  kb.addEventListener("mousedown", (e) => {
    if (e.target.closest(".key")) e.preventDefault();
  });
  kb.addEventListener("click", (e) => {
    const key = e.target.closest(".key");
    if (key) press(key.dataset.key);
  });
}

function shakeRow() {
  const el = snap && rowEl(snap.seats[snap.you].rows.length);
  if (!el) return;
  el.classList.remove("shake");
  void el.offsetWidth;
  el.classList.add("shake");
}

function feedback(text, tone = "") {
  const el = $("raceFeedback");
  el.textContent = text;
  el.className = `feedback${tone ? ` ${tone}` : ""}`;
}

function reject(text) {
  feedback(text, "miss");
  shakeRow();
}

const REJECT_TEXT = {
  length: "That guess is the wrong length.",
  not_in_list: "Not in the word list.",
  over: "Your board has ended.",
};

function renderPlay(s) {
  showPanel("racePlay");
  const me = s.seats[s.you];

  // A new race, or a different size: start the board afresh.
  const key = `${s.r}:${s.length}:${s.tries}`;
  // Also when the host has come back with a race of its own: one that is
  // behind what is drawn here is not the same race.
  if (drawn.key !== key || me.rows.length < drawn.rows) {
    buildBoard(s);
    drawn = { r: s.r, key, rows: 0 };
    typed = "";
    pending = null;
    lockedUntil = 0;
    feedback("");
    paintKeys(s);
  }

  // One guess on from the last one shown: flip it, and hold the keys until
  // it has finished.
  const grew = me.rows.length > drawn.rows;
  if (grew) {
    const animate = me.rows.length === drawn.rows + 1 && !reducedMotion();
    for (let r = drawn.rows; r < me.rows.length; r++) paintRow(s, r, animate && r === me.rows.length - 1);
    drawn.rows = me.rows.length;
    typed = "";
    pending = null;
    const wait = animate ? (s.length - 1) * FLIP_STEP_MS + FLIP_MS : 0;
    lockedUntil = Date.now() + wait;
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => snap && snap.r === s.r && paintKeys(snap), wait);
    const last = me.rows[me.rows.length - 1];
    $("raceAnnounce").textContent = `Guess ${me.rows.length}: ${describeRow(last)}.`;
  }
  paintTyping();

  $("raceMeta").textContent = `${s.length} letters, ${s.tries} tries`;
  $("raceGiveUpBtn").disabled = me.over;
  if (me.over) {
    feedback(
      me.solved
        ? `Solved in ${me.rows.length}. Waiting for the others.`
        : me.gaveUp
          ? "You gave up. Waiting for the others."
          : "Out of guesses. Waiting for the others."
    );
  } else if (grew) {
    const left = s.tries - me.rows.length;
    feedback(left === 1 ? "Last guess." : "");
  }

  buildOthers(s);
}

function statusOf(seat, tries) {
  const n = seat.rows.length;
  const base = `${n} of ${tries} guesses`;
  if (seat.solved) return `Solved in ${n}`;
  if (seat.over) return seat.gaveUp ? `Gave up, ${base}` : `Out of guesses`;
  return seat.connected ? base : `${base}, away`;
}

// The other players' boards: marks only, no letters.
function buildOthers(s) {
  const key = `${s.r}:${s.length}:${s.tries}:${s.seats.length}:${s.you}`;
  const list = $("raceOthers");
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    minis.clear();
    list.replaceChildren();
    s.seats.forEach((seat, i) => {
      if (i === s.you) return;
      const li = node("li", "race-other");
      const grid = node("div", "guesses mini-board");
      grid.style.setProperty("--cols", String(s.length));
      grid.style.setProperty("--rows", String(s.tries));
      grid.setAttribute("role", "img");
      const tiles = [];
      for (let r = 0; r < s.tries; r++) {
        const row = node("div", "guess-row");
        const rowTiles = [];
        for (let c = 0; c < s.length; c++) {
          const t = node("span", "tile");
          row.append(t);
          rowTiles.push(t);
        }
        grid.append(row);
        tiles.push(rowTiles);
      }
      const name = node("span", "race-other-name");
      const status = node("span", "race-other-score");
      li.append(grid, name, status);
      list.append(li);
      minis.set(i, { li, grid, tiles, name, status });
    });
  }
  for (const [i, m] of minis) {
    const seat = s.seats[i];
    if (!seat) continue;
    m.tiles.forEach((rowTiles, r) => {
      const row = seat.rows[r];
      rowTiles.forEach((tile, c) => {
        const cls = row ? `tile filled ${row.marks[c]}` : "tile";
        if (tile.className !== cls) tile.className = cls;
      });
    });
    m.name.textContent = seat.name + (seat.connected ? "" : " (away)");
    m.status.textContent = statusOf(seat, s.tries);
    m.li.classList.toggle("done", seat.over);
    const greens = seat.rows.reduce((n, row) => n + row.marks.filter((x) => x === "correct").length, 0);
    m.grid.setAttribute("aria-label", `${seat.name}: ${statusOf(seat, s.tries)}, ${greens} right letters in place so far`);
  }
}

function renderOver(s) {
  showPanel("raceOver");
  const sorted = standings(s.seats);
  const place = places(sorted);
  $("raceStandings").replaceChildren(
    ...sorted.map((v, k) => {
      const li = node("li", place[k] === 1 && v.solved ? "lead" : "");
      const seconds = v.ms === null ? "" : `, ${(v.ms / 1000).toFixed(1)} s`;
      li.append(
        node("span", "", `${place[k]}. ${v.name}${tags(s, v.index)}`),
        node(
          "span",
          "",
          v.solved
            ? `Solved in ${v.guesses}${seconds}, ${v.points ?? 0} points`
            : v.gaveUp
              ? `Gave up after ${v.guesses}`
              : `Not solved, ${v.guesses} guesses`
        )
      );
      return li;
    })
  );
  const winner = sorted[0];
  $("raceOverTitle").textContent = winner.solved ? `${winner.name} wins` : "Nobody solved it";
  $("raceAnswer").textContent = s.answer ? `The word was ${s.answer.toUpperCase()}.` : "";
  if (role === "host") $("raceRematchBtn").disabled = s.seats.filter((x) => x.connected).length < 2 || !wordsReady();
}

/* ---- playing: keys, on this device ---- */

const meNow = () => snap?.seats[snap.you];
const canType = () =>
  Boolean(snap) && snap.phase === "game" && !meNow().over && Date.now() >= lockedUntil && !pending;

function press(key) {
  if (!canType()) return;
  if (key === "enter") {
    submit();
    return;
  }
  if (key === "back") {
    if (!typed) return;
    typed = typed.slice(0, -1);
    paintTyping();
    return;
  }
  if (/^[a-z]$/.test(key) && typed.length < snap.length) {
    typed += key;
    feedback("");
    paintTyping(typed.length - 1);
  }
}

function typing(e) {
  const t = e.target;
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

function onKey(e) {
  if (!viewOpen() || e.metaKey || e.ctrlKey || e.altKey || typing(e) || document.body.classList.contains("modal-open")) return;
  if (snap?.phase !== "game" || $("racePlay").hidden) return;
  // Enter on a focused button presses that button, unless a guess is being
  // typed: then it sends the guess.
  if (e.target.closest?.("button, a") && !e.target.closest(".key") && e.key === "Enter" && !typed) return;

  let key = null;
  if (e.key === "Enter") key = "enter";
  else if (e.key === "Backspace") key = "back";
  else if (/^[a-z]$/i.test(e.key)) key = e.key.toLowerCase();
  if (!key) return;
  e.preventDefault();
  press(key);
}

function submit() {
  const guess = typed;
  if (guess.length < snap.length) return reject(`This word has ${snap.length} letters.`);
  if (wordsReady() && !isWord(guess)) return reject(REJECT_TEXT.not_in_list);

  if (role === "host") {
    hostGuess(0, guess);
    return;
  }
  // A guest asks, and waits for a snapshot that has the guess in it.
  pending = { r: snap.r, n: meNow().rows.length, at: Date.now() };
  guest?.send({ type: "input", r: snap.r, guess });
  setTimeout(() => {
    if (pending && Date.now() - pending.at >= ANSWER_WAIT_MS) {
      pending = null;
      feedback("The host did not answer. Try again.", "error");
    }
  }, ANSWER_WAIT_MS + 50);
}

function onReject(m) {
  if (!snap || m.r !== snap.r) return;
  pending = null;
  reject(REJECT_TEXT[m.reason]);
}

/* ---- host ---- */

let hostConn = null;
let H = null; // the host's race
let retriedTaken = false;
let hostTimers = [];
let lastBroadcast = 0;
let lastSilentCheck = 0;

function freshHost(name) {
  const length = getSettings().length;
  return {
    code: null,
    seats: [{ sid: ownSid(), name, peer: null, connected: true, heard: 0 }],
    phase: "lobby", // "lobby", "game", "over"
    r: 0, // which race this is, counted from 1
    race: null, // js/racecore.js
    length,
    epoch: 0, // bumped when the code is replaced
  };
}

const plan = () => ({ length: H.length, tries: triesFor(H.length) });

function snapshot(you) {
  return buildSnapshot(
    {
      phase: H.phase,
      r: H.r,
      t: Date.now(),
      seats: H.seats.map((s) => ({ name: s.name, connected: s.connected })),
      race: H.phase === "lobby" ? null : H.race,
      plan: plan(),
    },
    you
  );
}

// Everyone gets the same boards; only `you` differs.
function sendAll() {
  lastBroadcast = Date.now();
  H.seats.forEach((s, i) => {
    if (i > 0 && s.peer) hostConn?.send(snapshot(i), s.peer);
  });
}

// After a change: the guests hear it, and so does this screen.
function broadcast() {
  if (!H) return;
  sendAll();
  if (role === "host") render(cleanSnapshot(snapshot(0)));
}

const seatOf = (peer) => H.seats.findIndex((s, i) => i > 0 && s.peer === peer);

function guestJoined(peer, metadata) {
  const sid = cleanSid(metadata?.sid);
  const name = cleanName(metadata?.name);
  const i = sid ? H.seats.findIndex((s, j) => j > 0 && s.sid === sid) : -1;
  if (i > 0) {
    // Back after a reload or a drop. A link of theirs that has not yet been
    // noticed as dead goes.
    const old = H.seats[i].peer && H.seats[i].peer !== peer ? hostConn.links.get(H.seats[i].peer) : null;
    H.seats[i].peer = peer;
    H.seats[i].connected = true;
    H.seats[i].heard = Date.now();
    if (name) H.seats[i].name = name;
    if (old) hostConn.drop(old);
  } else if (H.phase === "lobby" && H.seats.length < MAX_PLAYERS) {
    H.seats.push({ sid, name: name || `Player ${H.seats.length + 1}`, peer, connected: true, heard: Date.now() });
  } else {
    hostConn.send({ type: H.phase === "lobby" ? "full" : "started" }, peer);
    const link = hostConn.links.get(peer);
    setTimeout(() => link && hostConn.drop(link), 300);
    return;
  }
  broadcast();
}

function guestGone(peer) {
  const i = seatOf(peer);
  if (i < 0) return;
  H.seats[i].peer = null;
  H.seats[i].connected = false;
  if (H.phase === "lobby") H.seats.splice(i, 1);
  else if (H.phase === "game") checkEnd();
  broadcast();
}

function hostMessage({ message, from }) {
  const m = cleanGuestMessage(message);
  const i = seatOf(from);
  if (!m || i < 0) return;
  H.seats[i].heard = Date.now();
  switch (m.type) {
    case "hello":
      if (m.v !== PROTOCOL_VERSION) hostConn.send({ type: "reload" }, from);
      else hostConn.send(snapshot(i), from);
      break;
    case "input":
      if (H.phase === "game" && m.r === H.r) hostGuess(i, m.guess);
      break;
    case "giveup":
      if (H.phase === "game" && m.r === H.r) hostGiveUp(i);
      break;
    case "bye":
      guestLeft(from);
      break;
    default:
      // ping, which only had to be heard.
      break;
  }
}

// Leaving on purpose frees the seat. With nobody left in the lobby the code
// is retired, so a code shown to a room for one race does not keep working
// into the next.
function guestLeft(peer) {
  const link = hostConn.links.get(peer);
  guestGone(peer);
  if (link) hostConn.drop(link);
  if (H.phase === "lobby" && !H.seats.some((s, i) => i > 0 && s.connected)) restartWithFreshCode();
}

function hostGuess(i, guess) {
  if (H?.phase !== "game") return;
  const result = playGuess(H.race, i, guess, Date.now() - H.race.startedAt, isWord);
  if (!result.ok) {
    if (i === 0) reject(REJECT_TEXT[result.reason]);
    else hostConn?.send({ type: "reject", r: H.r, reason: result.reason }, H.seats[i].peer);
    return;
  }
  changed();
}

function hostGiveUp(i) {
  if (H?.phase === "game" && giveUp(H.race, i, Date.now() - H.race.startedAt)) changed();
}

// After any change to a board: maybe the race is over, and everyone hears.
function changed() {
  checkEnd();
  broadcast();
}

// The race ends when every board still being played has ended. A board whose
// player has gone is ended with it.
function checkEnd() {
  if (H.phase !== "game" || !raceOver(H.race, H.seats.map((s) => s.connected))) return;
  endAll(H.race, Date.now() - H.race.startedAt);
  H.phase = "over";
}

async function hostStartRace() {
  if (!H || (H.phase !== "lobby" && H.phase !== "over")) return;
  H.seats = H.seats.filter((s) => s.connected);
  if (H.seats.length < 2) return;
  try {
    await loadWords();
  } catch {
    say("The word list did not load, so a race cannot start. Reload to try again.", true);
    return;
  }
  if (!H || (H.phase !== "lobby" && H.phase !== "over")) return;
  const length = wordLengths().includes(H.length) ? H.length : DEFAULT_LENGTH;
  const secret = randomWord(length);
  if (!secret) {
    say("The word list has no words of that length.", true);
    return;
  }
  H.length = length;
  H.r += 1;
  H.race = createRace(secret, H.seats.length, triesFor(length), Date.now());
  H.phase = "game";
  broadcast();
}

function hostTick() {
  if (!H) return;
  const now = Date.now();
  // The snapshot is also the heartbeat.
  if (now - lastBroadcast >= TICK_MS) sendAll();

  if (now - lastSilentCheck >= 500) {
    lastSilentCheck = now;
    // Guests heard from in a while have gone, whatever PeerJS says.
    H.seats.forEach((s, i) => {
      if (i > 0 && s.peer && s.heard && now - s.heard > SILENT_GUEST_MS) {
        const link = hostConn?.links.get(s.peer);
        if (link) hostConn.drop(link);
        guestGone(s.peer);
      }
    });
  }
}

async function startHosting() {
  if (hostConn || role === "guest") return;
  role = "host";
  H = freshHost(ownName() || "Host");
  const stored = store.get(HOST_CODE_KEY);
  H.code = isValidCode(stored) ? normaliseCode(stored) : generateCode();
  session.set(ACTIVE_KEY, JSON.stringify({ role: "host" }));
  // Needed to pick words and to check guesses; pairing does not wait for it.
  loadWords().then(
    () => {
      if (!H) return;
      fillLengths();
      lastSig = "";
      broadcast();
    },
    () => say("The word list did not load, so a race cannot start. Reload to try again.", true)
  );
  fillLengths();
  await connectHost();
}

// The host picks the word length in the lobby, from the lengths the list has.
function fillLengths() {
  const select = $("raceLength");
  const available = wordLengths();
  if (H && available.length && !available.includes(H.length)) {
    H.length = available.includes(DEFAULT_LENGTH) ? DEFAULT_LENGTH : available[0];
  }
  const options = available.length ? available : [H?.length ?? DEFAULT_LENGTH];
  select.innerHTML = options.map((n) => `<option value="${n}">${n} letters, ${triesFor(n)} tries</option>`).join("");
  select.value = String(H?.length ?? DEFAULT_LENGTH);
}

async function connectHost() {
  store.set(HOST_CODE_KEY, H.code);
  showCode(H.code);
  broadcast();

  const mine = new Host({ maxGuests: MAX_PLAYERS - 1 });
  hostConn = mine;
  mine.addEventListener("status", ({ detail }) => {
    if (hostConn !== mine) return;
    if (detail.taken && !retriedTaken) {
      // Another tab holds it, or the broker has not let go of it yet.
      retriedTaken = true;
      restartWithFreshCode();
      return;
    }
    if (detail.status === "waiting") retriedTaken = false;
    renderStatus(detail);
  });
  mine.addEventListener("join", ({ detail }) => hostConn === mine && H && guestJoined(detail.id, detail.metadata));
  mine.addEventListener("leave", ({ detail }) => hostConn === mine && H && guestGone(detail.id));
  mine.addEventListener("message", ({ detail }) => hostConn === mine && H && hostMessage(detail));
  hostTimers.forEach(clearInterval);
  hostTimers = [setInterval(hostTick, TICK_MS)];

  try {
    await mine.start(H.code);
  } catch {
    if (hostConn === mine) say("Could not load pairing. Check your connection.", true);
  }
}

function stopHostConn() {
  hostTimers.forEach(clearInterval);
  hostTimers = [];
  const conn = hostConn;
  hostConn = null;
  conn?.close();
}

// A new code, with a clean lobby: whoever held the old one is gone.
async function restartWithFreshCode() {
  if (!H) return;
  stopHostConn();
  store.remove(HOST_CODE_KEY);
  H.epoch += 1;
  H.code = generateCode();
  H.seats = [H.seats[0]];
  H.phase = "lobby";
  H.race = null;
  await connectHost();
}

function showCode(code) {
  const link = joinLink(code);
  $("raceCode").textContent = `${code.slice(0, 3)} ${code.slice(3)}`;
  $("raceLink").textContent = link.replace(/^https?:\/\//, "");
  $("raceLink").href = link;
  $("raceQr").innerHTML = qrToSvg(link);
}

/* ---- guest ---- */

let guest = null;
let guestCode = "";
let lastHeard = 0;
let staleTimer = null;
let rejoins = 0;
let lastT = 0;

function onSnapshot(s) {
  if (s.t < lastT) return;
  lastT = s.t;
  render(s);
}

async function join(input, { forceRelay = false } = {}) {
  const code = normaliseCode(input);
  if (!isValidCode(code)) {
    say(`A code is ${CODE_LENGTH} characters.`, true);
    $("raceJoinCode").focus();
    return;
  }
  if (role === "host") return;
  guestCode = code;
  role = "guest";
  session.set(ACTIVE_KEY, JSON.stringify({ role: "guest", code }));
  // Checked before guessing, so a typo is caught on this device.
  loadWords().catch(() => {});
  if (!snap) say("Connecting.");
  // Skip the direct attempt if this code needed the relay last time.
  await attempt(forceRelay || session.get(RELAY_KEY) === code ? "relay" : "direct");
}

// Joining follows docs/CFTURN-p2p-spec.md: a direct, STUN only attempt first,
// and if that reports unreachable, one more attempt through the Cloudflare
// relay. The guest stays "connecting" across the switch. A relay that cannot
// be had (switched off, rate limited, offline) ends in the same unreachable
// message as the STUN only build.
let mode = "direct"; // "direct" | "relay"
let attemptId = 0;
let prefetch = null;
let prefetchTimer = null;

async function attempt(next) {
  const id = ++attemptId;
  mode = next;
  viaRelay = false;
  clearTimeout(prefetchTimer);
  const old = guest;
  guest = null;
  old?.close();

  let iceServers; // undefined: STUN only
  if (mode === "relay") {
    if (!snap) renderStatus({ status: "connecting", relay: true });
    const pendingServers = prefetch;
    prefetch = null;
    iceServers = await (pendingServers || getRelayIceServers());
    if (id !== attemptId || role !== "guest") return; // left, or superseded
    if (!iceServers) {
      // Relay unavailable: reported exactly as the STUN only build does.
      failJoin(UNREACHABLE);
      return;
    }
  }

  const mine = new Guest();
  guest = mine;
  mine.addEventListener("status", ({ detail }) => {
    if (guest === mine) onGuestStatus(mine, { ...detail, relay: mode === "relay" });
  });
  mine.addEventListener("message", ({ detail: { message } }) => {
    if (guest !== mine) return;
    lastHeard = Date.now();
    if (message?.type === "state") {
      const s = cleanSnapshot(message);
      if (s) onSnapshot(s);
    } else if (message?.type === "reject") {
      const m = cleanReject(message);
      if (m) onReject(m);
    } else if (message?.type === "full") failJoin("This race is full: four players at most.");
    else if (message?.type === "started") failJoin("That race has already started. Join when it is back in the lobby.");
    else if (message?.type === "reload") failJoin("The host is on a newer version. Reload this page to join.");
    else if (message?.type === "closed") failJoin("The host ended the race.");
    // Anything else is ignored.
  });

  try {
    await mine.connect(guestCode, { sid: ownSid(), name: ownName() }, { iceServers, timeoutMs: mode === "relay" ? RELAY_TIMEOUT_MS : undefined });
    store.set(LAST_CODE_KEY, guestCode);
  } catch {
    if (guest !== mine) return;
    failJoin("Could not load pairing. Check your connection.");
    return;
  }
  clearInterval(staleTimer);
  staleTimer = setInterval(() => {
    if (guest?.status !== "connected") return;
    // Nothing else to say: this tells the host we are here.
    guest.send({ type: "ping" });
    $("raceStale").hidden = Date.now() - lastHeard < STALE_MS;
  }, PING_MS);
}

function onGuestStatus(mine, detail) {
  if (detail.status === "connecting" && mode === "direct") {
    // Warm the relay credentials while a slow direct attempt is still running.
    clearTimeout(prefetchTimer);
    prefetchTimer = setTimeout(() => {
      if (mode === "direct" && guest === mine && mine.status === "connecting") prefetch = getRelayIceServers();
    }, PREFETCH_AFTER_MS);
  } else if (detail.status !== "connecting") {
    clearTimeout(prefetchTimer);
  }

  // The direct path failed: one retry through the relay, never more. The
  // user sees "connecting" throughout, never this unreachable.
  if (detail.status === "unreachable" && mode === "direct") {
    attempt("relay");
    return;
  }

  renderStatus(detail);
  if (detail.status === "connected") {
    rejoins = 0;
    prefetch = null;
    lastT = 0;
    lastHeard = Date.now();
    $("raceStale").hidden = true;
    if (detail.relay) session.set(RELAY_KEY, guestCode);
    else session.remove(RELAY_KEY);
    // A relay attempt keeps the STUN entries, so a direct pair can still win.
    if (detail.relay) {
      isRelayed(mine.link).then((yes) => {
        if (guest !== mine || mine.status !== "connected") return;
        viaRelay = yes;
        renderStatus({ status: "connected", relay: yes });
      });
    }
  }
  // Never got in: back to the first screen, with the reason.
  if ((detail.status === "unreachable" || detail.status === "error") && !snap) {
    failJoin(detail.status === "error" ? detail.message : UNREACHABLE);
    return;
  }
  // Back by itself after a drop, a few times; never after unreachable,
  // since the network has not changed.
  if (detail.status === "dropped" && rejoins < 5) {
    rejoins += 1;
    setTimeout(() => guest === mine && join(guestCode), 1500);
  }
}

// A join that never got in, or that the host ended, leaves the person on the
// first screen with the reason. One that had a race and lost the link keeps
// trying instead.
function failJoin(text) {
  const g = guest;
  guest = null;
  attemptId++;
  clearInterval(staleTimer);
  clearTimeout(prefetchTimer);
  g?.close();
  resetLocal();
  say(text, true);
  if (viewOpen()) showPanel("raceChoose");
}

/* ---- leaving ---- */

// Forgets the race on this device, whichever end it was.
function resetLocal() {
  role = null;
  snap = null;
  lastSig = "";
  viaRelay = false;
  lastT = 0;
  typed = "";
  pending = null;
  lockedUntil = 0;
  drawn = { r: -1, key: "", rows: 0 };
  clearTimeout(keyTimer);
  $("raceOthers").dataset.key = "";
  minis.clear();
  session.remove(ACTIVE_KEY);
  wakeLock(false);
}

function leave() {
  if (role === "host") {
    // Told first, so the guests do not sit there trying to reconnect.
    hostConn?.send({ type: "closed" });
    const conn = hostConn;
    hostTimers.forEach(clearInterval);
    hostTimers = [];
    hostConn = null;
    setTimeout(() => conn?.close(), 300);
    H = null;
  } else if (role === "guest") {
    attemptId++;
    clearTimeout(prefetchTimer);
    prefetch = null;
    guest?.leave();
    guest = null;
    clearInterval(staleTimer);
    store.remove(LAST_CODE_KEY);
    session.remove(RELAY_KEY);
  }
  resetLocal();
  if (viewOpen()) showChoose();
}

/* ---- start ---- */

export function initRace() {
  $("netBtn").addEventListener("click", openRace);
  $("raceBackBtn").addEventListener("click", closeRace);
  $("raceHostBtn").addEventListener("click", () => startHosting());
  $("raceJoinForm").addEventListener("submit", (e) => {
    e.preventDefault();
    join($("raceJoinCode").value);
  });
  $("raceJoinCode").addEventListener("input", (e) => {
    const c = normaliseCode(e.target.value);
    if (c !== e.target.value) e.target.value = c;
  });
  $("raceLength").addEventListener("change", (e) => {
    if (!H || H.phase === "game") return;
    H.length = Number(e.target.value);
    e.target.blur();
    lastSig = "";
    broadcast();
  });
  $("raceStartBtn").addEventListener("click", hostStartRace);
  $("raceRematchBtn").addEventListener("click", hostStartRace);
  $("raceLobbyBtn").addEventListener("click", () => {
    if (H?.phase !== "over") return;
    H.seats = H.seats.filter((s) => s.connected);
    H.phase = "lobby";
    H.race = null;
    broadcast();
  });
  $("raceNewCodeBtn").addEventListener("click", () => role === "host" && restartWithFreshCode());
  $("raceCopyBtn").addEventListener("click", async () => {
    if (!H) return;
    $("raceCopyLabel").textContent = (await copyText(joinLink(H.code))) ? "Copied" : "Copy failed";
    setTimeout(() => ($("raceCopyLabel").textContent = "Copy link"), 2000);
  });

  const giveUpArmed = armed($("raceGiveUpLabel"), "Give up", "Tap again");
  $("raceGiveUpBtn").addEventListener("click", () => {
    if (!snap || snap.phase !== "game" || meNow().over || !giveUpArmed()) return;
    if (role === "host") hostGiveUp(0);
    else guest?.send({ type: "giveup", r: snap.r });
  });
  const endArmed = armed($("raceEndLabel"), "End race", "Tap again to end it for everyone");
  $("raceEndBtn").addEventListener("click", () => {
    if (role !== "host" || H?.phase !== "game" || !endArmed()) return;
    endAll(H.race, Date.now() - H.race.startedAt);
    H.phase = "over";
    broadcast();
  });
  document.querySelectorAll("[data-race-leave]").forEach((btn) => {
    const label = btn.querySelector(".race-btn-label");
    const sure = armed(label, "Leave", () => (role === "host" ? "Tap again to end the race" : "Tap again to leave"));
    btn.addEventListener("click", () => {
      // Mid race, once is a slip.
      if (snap?.phase === "game" && !sure()) return;
      leave();
    });
  });

  buildKeyboard();
  document.addEventListener("keydown", onKey);
  hydrateIcons($("raceView"));

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (role) wakeLock(true);
    // Back from the background with a channel that died meanwhile. A code
    // that needed the relay goes straight to it (see join).
    if (role === "guest" && guest?.status === "dropped") join(guestCode);
  });
  // A reload loses a race in progress for the host; ask first.
  window.addEventListener("beforeunload", (e) => {
    if (role && snap?.phase === "game") e.preventDefault();
  });

  // From a join link (/join?id=CODE), or from last time.
  const fromLink = normaliseCode(new URLSearchParams(location.search).get("id"));
  $("raceJoinCode").value = fromLink || normaliseCode(store.get(LAST_CODE_KEY));
  if (location.pathname === "/join" || fromLink) {
    history.replaceState(null, "", "/");
    openRace();
    if (isValidCode(fromLink)) join(fromLink);
    return;
  }

  // A reload in the middle of a race: back to the same pairing. A host
  // comes back to its lobby on the same code (its race is gone, and the
  // guests rejoin it); a guest to the host's code and its own seat.
  let active = null;
  try {
    active = JSON.parse(session.get(ACTIVE_KEY) ?? "null");
  } catch {
    // Unreadable: start from the first screen.
  }
  if (active?.role === "host") {
    openRace();
    startHosting();
  } else if (active?.role === "guest" && isValidCode(active.code)) {
    openRace();
    join(active.code);
  }
}

// For testing the relay from the console:
//   (await import("/js/race.js")).join("CODE", { forceRelay: true })
export { join };
