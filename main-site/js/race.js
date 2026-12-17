// Network races: two to four devices race to solve the same word, each on
// their own board. One device hosts and shows a code, a link and a QR code;
// the others join with any of them. The host starts the race, everybody
// guesses at once with the others' progress in view, and the race is over
// when every board has been solved, lost or given up.
//
// Races are ranked. The host asks the server to open a race (POST
// /api/round/new with race: true); the server picks the word, keeps it, and
// gives every player a ranked round of their own on it (a guest's device
// asks with the race's id). Each player then guesses through the same
// /api/round/* calls as in the solo game and submits to the leaderboard the
// same way, with the same scoring and anti-cheat. Nobody learns the word
// before their own round is over, the host included; the host's device never
// has it.
//
// If the host cannot open a ranked race (offline, the server erroring, or the
// race migration not yet applied), the race is played unranked instead, as
// before: the host's device picks the word from the same pool practice rounds
// use and checks every guess, nothing goes to the leaderboard, and every
// screen says Unranked. A guest cannot play a ranked race unranked, since
// nobody on the channel holds its word: if its own join fails it sees why and
// can retry.
//
// Pairing is js/net.js, per docs/STUN-p2p-spec.md: PeerJS's public broker
// introduces the devices, then they talk directly. A guest that cannot reach
// the host that way retries once through a Cloudflare TURN relay
// (docs/CFTURN-p2p-spec.md). Same wifi, or a hotspot from one of the devices,
// is still the most reliable.
//
// The host is authoritative for the standings: it keeps every board, checks
// what each device reports about its own, and sends every guest a full
// snapshot on every change and 20 times a second. In a ranked race the
// channel carries colour patterns only, never a letter and never the word:
// the host sees each player's marks and others see them as coloured tiles.
// A device shows its own letters, and the word once its own round is over,
// from the server. In an unranked race the host holds the word, and a guest
// sends the word it wants to guess; a snapshot then holds a player's own
// letters and everybody else's marks only, and the word and every letter
// come once the race is over.
//
// Messages, beyond the spec's hello, state, bye and full:
//
//   { type: "progress", r, marks, status, points }
//                                 guest to host, ranked: this guest's guesses
//                                 as colour patterns, and how it stands
//   { type: "input", r, guess }   guest to host, unranked: a guess in race r
//   { type: "giveup", r }         guest to host, unranked: ends its board
//   { type: "ping" }              guest to host: the heartbeat
//   { type: "chat", text }        guest to host: a chat message, raw
//   { type: "chat", from, name, text, you }
//                                 host to guest: a cleaned chat message
//   { type: "chatSlow" }          host to the sender: too many messages
//   { type: "kicked" }            host to guest: removed from the game
//   { type: "reject", r, reason } host to guest, unranked: the guess was not
//                                 taken (length, not_in_list or over)
//   { type: "started" }           host to guest: the race is on and cannot be
//                                 joined
//   { type: "reload" }            host to guest: protocol mismatch
//   { type: "closed" }            host to guest: the host stopped
//
// See js/racecore.js for the rules and for the shape of a snapshot.
//
// The solo game is hidden while this is open, and js/game.js ignores the
// keys. A race starts a ranked round for this player, which ends their
// solo round on the server (a loss, if it had a guess), so the race screen
// asks before it begins, the way Give up does.

import {
  CODE_LENGTH,
  Guest,
  HOST_SILENT_MS,
  Host,
  PROTOCOL_VERSION,
  REJOIN_FOR_MS,
  RELAY_TIMEOUT_MS,
  generateCode,
  getRelayIceServers,
  isRelayed,
  isValidCode,
  normaliseCode,
  rejoinDelay,
} from "./net.js";
import {
  MAX_PLAYERS,
  RACE_FRESH_MS,
  addBoard,
  applyProgress,
  buildProgress,
  buildSnapshot,
  banGuest,
  saveBannedPids,
  restoreBannedPids,
  clearBannedPids,
  cleanChatRelay,
  cleanGuestMessage,
  cleanName,
  cleanReject,
  cleanSid,
  cleanSnapshot,
  createChatHub,
  createRace,
  createRankedRace,
  endAll,
  giveUp,
  isBanned,
  parseOnlineMatch,
  places,
  playGuess,
  raceOver,
  relayChat,
  standings,
} from "./racecore.js";
import { addChat, chatNotice, initChat, setChatActive } from "./chat.js";
import { chatEnabled } from "./chat-core.js";
import { api, clientKey } from "./api.js";
import { MatchSearch, formatWait } from "./matchmaking.js";
import { endedByRace, fromView, resumeSolo, soloAtStake, submitRound } from "./game.js";
import { openLeaderboard } from "./leaderboard.js";
import { qrToSvg } from "./qr.js";
import { getSettings } from "./settings.js";
import { recordLocal } from "./stats.js";
import { hydrateIcons, store } from "./ui.js";
import { isWord, loadWords, randomWord, triesFor, wordLengths, wordsReady } from "./words.js";
import { DEFAULT_LENGTH, tally } from "./rules.js";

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
// sessionStorage: this tab's ranked round in the race on screen, so a reload
// takes it back instead of asking for another.
const ROUND_KEY = "wordle.raceRound";

// sessionStorage: the online match this tab is in, so a reload reopens it as a
// party: { role, code, size, players, settings, at }. Forgotten when the
// player leaves, the party ends, or it is older than MATCH_KEEP_MS.
const ONLINE_KEY = "wordle.onlineMatch";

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
// How often a device repeats its progress while the host's board is behind it.
const RESEND_MS = 1000;
// A late joiner is let in a little inside the server's window, which started
// before the host's own clock did.
const LATE_JOIN_MS = RACE_FRESH_MS - 15000;

// How long a match host waits for the others, and how long a guest keeps
// trying a host that has not registered yet.
const MATCH_WAIT_MS = 30000;
const MATCH_JOIN_MS = 20000;
const MATCH_RETRY_MS = 2000;

// A round the server refuses to go on with.
const GONE = new Set(["round_not_found", "round_over", "round_expired"]);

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
// The online match being searched for: { search, timer }; and the one being
// played: { text, size, role, code, joinStart }.
let match = null;
let online = null;
// A guest back after a reload, in the same retry window as a match guest:
// { joinStart }.
let resumeJoin = null;
let snap = null; // the snapshot on screen, the same shape on both ends

// This device's own ranked round in the race on screen. Only ranked races
// have one: { raceId, status: "joining" | "ready" | "error", round, error,
// recorded }. `round` is a round as js/game.js shows it, from the server.
let mine = null;
let resultFor = "";
// A race this device has no round in and is not to start one in (it is over).
let noRoundFor = "";
let lastResend = 0;
// Whether this race took the solo round, which then needs starting again.
let tookSolo = false;

const isLive = (r) => Boolean(r) && !r.solved && !r.lost;
const ownRound = () => (snap?.ranked && mine?.raceId === snap.raceId ? mine.round : null);

// The own seat as this device knows it. In a ranked race the letters, and
// whether the board is over, are the round's, not the snapshot's: the
// snapshot has only marks, and only what the host has heard so far.
function me() {
  const seat = snap.seats[snap.you];
  if (!snap.ranked) return seat;
  const r = ownRound();
  if (!r) return { ...seat, rows: [], solved: false, over: false, gaveUp: false };
  return { ...seat, rows: r.rows, solved: r.solved, over: !isLive(r), gaveUp: r.gave_up };
}

// Whether this device may guess now.
const playable = () => Boolean(snap) && snap.phase === "game" && !me().over && (!snap.ranked || mine?.status === "ready");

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

const REJOIN_TEXT = "Host disconnected. Reconnecting.";
let viaRelay = false;

function renderStatus(detail) {
  let text = detail.status === "error" ? detail.message : STATUS_TEXT[detail.status] ?? "";
  if (rejoinSince && detail.status !== "connected") text = REJOIN_TEXT;
  if (detail.relay && detail.status === "connecting") text = "Trying another route.";
  if (detail.relay && detail.status === "connected" && viaRelay) text = "Connected via relay.";
  say(text, detail.status === "error" || detail.status === "unreachable");
  if (detail.status === "connected" || detail.status === "waiting") wakeLock(true);
  setChatActive(role !== null && detail.status === "connected");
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

const PANELS = ["raceChoose", "raceSearch", "raceLobby", "racePlay", "raceOver"];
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
  cancelSearch();
  $("raceView").hidden = true;
  document.querySelector("main.game").hidden = false;
  document.body.classList.remove("in-race");
  // The race took the solo round; a new one is ready for coming back.
  if (tookSolo) {
    tookSolo = false;
    resumeSolo();
  }
}

function showChoose() {
  lastSig = "";
  if (match?.search) {
    showPanel("raceSearch");
    return;
  }
  showPanel("raceChoose");
  $("raceStale").hidden = true;
  $("raceSoloWarn").hidden = !soloAtStake();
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
  const own = mine && mine.raceId === s.raceId ? [mine.status, mine.error, mine.round?.rows.length, mine.round?.solved, mine.round?.lost, mine.round?.score] : null;
  const sig = JSON.stringify([s.phase, s.r, s.you, s.length, s.tries, s.answer, s.ranked, s.raceId, s.seats, role, own, role === "host" && H ? H.seats.map((x) => x.pid) : 0]);
  if (sig === lastSig) return;
  lastSig = sig;

  const host = role === "host";
  document.querySelectorAll("#raceView .host-only").forEach((el) => (el.hidden = !host));
  document.querySelectorAll("#raceView .guest-only").forEach((el) => (el.hidden = host));

  if (s.phase === "lobby") renderLobby(s);
  else if (s.phase === "over") renderOver(s);
  else renderPlay(s);
  renderResult();
}

// The mode, said wherever the race is: ranked ones can go on the leaderboard
// and unranked ones cannot.
function paintMode(el, s) {
  const unranked = s.ranked === false;
  el.hidden = s.ranked === null;
  el.textContent = unranked ? "Unranked" : "Ranked";
  el.classList.toggle("practice", unranked);
  el.title = unranked
    ? "The host picked the word, so nothing in this race can go on the leaderboard."
    : "Each player's round can go on the leaderboard.";
}

function renderLobby(s) {
  showPanel("raceLobby");
  // Nothing of the last race is kept on the board.
  drawn = { r: -1, key: "", rows: 0 };
  typed = "";
  pending = null;
  $("raceLobbyPlayers").replaceChildren(
    ...s.seats.map((seat, i) => {
      const li = node("li", seat.connected ? "" : "away", seat.name + tags(s, i));
      const pid = role === "host" && i > 0 ? H?.seats[i]?.pid : undefined;
      if (pid !== undefined) li.append(kickButton(pid, seat.name));
      return li;
    })
  );
  $("raceCount").textContent = `${s.seats.length} of ${MAX_PLAYERS} players`;
  $("raceGuestWord").textContent = `The word will have ${s.length} letters, with ${s.tries} tries.`;
  $("raceSoloNote").hidden = !soloAtStake();
  $("raceOnline").hidden = !online;
  $("raceMatchInfo").hidden = !online;
  if (online) $("raceMatchInfo").textContent = online.text;
  if (online) $("raceNewCodeBtn").hidden = true;
  if (!online && H?.resumed) {
    $("raceMatchInfo").hidden = false;
    $("raceMatchInfo").textContent = `Reopened your game. Players can rejoin with code ${H.code}.`;
  }
  if (document.activeElement !== $("raceLength")) $("raceLength").value = String(s.length);
  if (role === "host") {
    const ready = s.seats.filter((x) => x.connected).length >= 2 && wordsReady();
    $("raceStartBtn").disabled = !ready;
    $("raceStartNote").textContent = !wordsReady()
      ? "Loading the word list."
      : ready
        ? H?.lastUnranked
          ? "The last race was Unranked: the game server could not be reached. This one tries a ranked race again."
          : ""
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
  const row = me().rows[r];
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
  const r = me().rows.length;
  const canPlay = playable();
  for (let n = r; n < snap.tries; n++) {
    const el = rowEl(n);
    if (!el) continue;
    const live = n === r && canPlay;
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

function paintKeys() {
  const best = {};
  for (const { guess, marks } of me().rows) {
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
  const el = snap && rowEl(me().rows.length);
  if (!el) return;
  el.classList.remove("shake");
  void el.offsetWidth;
  el.classList.add("shake");
}

function feedback(text, tone = "") {
  const el = $("raceFeedback");
  delete el.dataset.status;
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
  const mineNow = me();
  paintMode($("raceModeChip"), s);

  // A new race, or a different size: start the board afresh.
  const key = `${s.r}:${s.length}:${s.tries}:${s.raceId}`;
  // Also when the host has come back with a race of its own: one that is
  // behind what is drawn here is not the same race.
  if (drawn.key !== key || mineNow.rows.length < drawn.rows) {
    buildBoard(s);
    drawn = { r: s.r, key, rows: 0 };
    typed = "";
    pending = null;
    lockedUntil = 0;
    feedback("");
    paintKeys();
  }

  // One guess on from the last one shown: flip it, and hold the keys until
  // it has finished.
  const grew = mineNow.rows.length > drawn.rows;
  if (grew) {
    const animate = mineNow.rows.length === drawn.rows + 1 && !reducedMotion();
    for (let r = drawn.rows; r < mineNow.rows.length; r++) paintRow(s, r, animate && r === mineNow.rows.length - 1);
    drawn.rows = mineNow.rows.length;
    typed = "";
    pending = null;
    const wait = animate ? (s.length - 1) * FLIP_STEP_MS + FLIP_MS : 0;
    lockedUntil = Date.now() + wait;
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => snap && snap.r === s.r && paintKeys(), wait);
    const last = mineNow.rows[mineNow.rows.length - 1];
    $("raceAnnounce").textContent = `Guess ${mineNow.rows.length}: ${describeRow(last)}.`;
  }
  paintTyping();

  $("raceMeta").textContent = `${s.length} letters, ${s.tries} tries`;
  $("raceGiveUpBtn").disabled = mineNow.over || !playable();
  // A finished ranked round has no more keys; its result is below.
  $("raceKeyboard").hidden = s.ranked === true && mineNow.over;
  $("raceRetryBtn").hidden = !(s.ranked && mine?.raceId === s.raceId && mine.status === "error");

  if (s.ranked && !ownRound()) {
    // The own round has not come from the server yet: joining, or failed.
    const failed = mine?.raceId === s.raceId && mine.status === "error";
    feedback(failed ? mine.error : "Joining the ranked race.", failed ? "error" : "");
    $("raceFeedback").dataset.status = "join";
  } else if (mineNow.over) {
    feedback(
      mineNow.solved
        ? `Solved in ${mineNow.rows.length}. Waiting for the others.`
        : mineNow.gaveUp
          ? "You gave up. Waiting for the others."
          : "Out of guesses. Waiting for the others."
    );
  } else if (grew) {
    const left = s.tries - mineNow.rows.length;
    feedback(left === 1 ? "Last guess." : "");
  } else if ($("raceFeedback").dataset.status === "join") {
    feedback("");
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
  const pids = role === "host" && H ? H.seats.map((x) => x.pid).join(",") : "";
  const key = `${s.r}:${s.length}:${s.tries}:${s.seats.length}:${s.you}:${pids}`;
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
      const pid = role === "host" ? H?.seats[i]?.pid : undefined;
      if (pid !== undefined) li.append(kickButton(pid, seat.name));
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
  paintMode($("raceOverMode"), s);
  $("raceOverTitle").textContent = winner.solved ? `${winner.name} wins` : "Nobody solved it";
  // Unranked: the host's. Ranked: this player's own, from the server, once
  // their own round is over; the channel never carries it.
  const word = s.ranked ? ownRound()?.answer : s.answer;
  $("raceOverNote").textContent = s.ranked === false ? "This race was unranked: the host picked the word, so none of it went on the leaderboard." : "";
  $("raceAnswer").textContent = word ? `The word was ${word.toUpperCase()}.` : "";
  if (role === "host") $("raceRematchBtn").disabled = s.seats.filter((x) => x.connected).length < 2 || !wordsReady();
}

/* ---- the own ranked round's result ---- */

const resultEls = () => ({
  btn: $("raceSubmitBtn"),
  msg: $("raceSubmitMsg"),
  form: $("raceSubmitForm"),
  done: $("raceSubmitted"),
  text: $("raceSubmittedText"),
});

// Like the solo game's: the score, why there is no leaderboard form if there
// is none, and the form to add the round under a name.
function renderResult() {
  const r = ownRound();
  const show = Boolean(r) && !isLive(r) && snap.phase !== "lobby";
  $("raceResult").hidden = !show;
  if (!show) {
    resultFor = "";
    return;
  }
  // In the play screen under the board, and in the results once it is over.
  const home = snap.phase === "over" ? $("raceOver") : $("racePlay");
  const before = snap.phase === "over" ? $("raceStandings") : $("raceKeyboard");
  if ($("raceResult").parentElement !== home) home.insertBefore($("raceResult"), before);
  if (resultFor === r.id) return;
  resultFor = r.id;

  const n = r.rows.length;
  const answer = (r.answer ?? "").toUpperCase();
  const flagged = r.solved && r.leaderboard_ok === false;
  $("raceResultTitle").textContent = r.solved
    ? `Solved in ${n} ${n === 1 ? "guess" : "guesses"}`
    : answer
      ? `It was ${answer}`
      : "Round over";
  $("raceResultScore").textContent = r.solved
    ? flagged
      ? `${r.score} points, but guesses came in faster than a person can play, so this round cannot go on the leaderboard.`
      : `${r.score} points`
    : answer
      ? "No points this round."
      : "You are offline, so the answer cannot be shown. No points this round.";

  const prefs = getSettings();
  const canSubmit = r.solved && !flagged;
  $("raceSubmitForm").classList.toggle("hidden", !canSubmit);
  $("raceSubmitted").classList.add("hidden");
  $("raceSubmitMsg").textContent = "";
  $("raceNameInput").value = prefs.name ?? "";
  $("raceSubmitBtn").disabled = false;
  if (canSubmit && prefs.auto_submit && prefs.name) submitRound(r.id, prefs.name, true, resultEls());
}

function onResultSubmit(event) {
  event.preventDefault();
  const r = ownRound();
  const name = $("raceNameInput").value.trim();
  if (!r || !r.solved) return;
  if (!name) {
    $("raceSubmitMsg").textContent = "Enter a name.";
    $("raceNameInput").focus();
    return;
  }
  submitRound(r.id, name, false, resultEls());
}

/* ---- playing: keys, on this device ---- */

const canType = () => playable() && Date.now() >= lockedUntil && !pending;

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

  if (snap.ranked) {
    submitRanked(guess);
    return;
  }
  if (role === "host") {
    hostGuess(0, guess);
    return;
  }
  // A guest asks, and waits for a snapshot that has the guess in it.
  pending = { r: snap.r, n: me().rows.length, at: Date.now() };
  guest?.send({ type: "input", r: snap.r, guess });
  setTimeout(() => {
    if (pending && Date.now() - pending.at >= ANSWER_WAIT_MS) {
      pending = null;
      feedback("The host did not answer. Try again.", "error");
    }
  }, ANSWER_WAIT_MS + 50);
}

/* ---- ranked: this device's own round, on the server ---- */

// A guess in the own ranked round, through the same API as the solo game.
async function submitRanked(guess) {
  const m = mine;
  pending = { r: snap.r, n: m.round.rows.length, at: Date.now() };
  try {
    const next = fromView(await api.guess(m.round.id, guess));
    if (mine !== m) return;
    m.round = { ...next, recorded: m.round.recorded };
  } catch (err) {
    if (mine !== m) return;
    pending = null;
    // The server's own word for a guess it refused: not in its list.
    if (err.status === 400 && err.message && err.message !== err.code) return reject(err.message);
    if (GONE.has(err.code)) return feedback("This round has ended on the server, so it cannot go on.", "error");
    return feedback(
      err.code === "offline"
        ? "No connection, so nothing was sent. Try again once you are back online."
        : err.code === "busy"
          ? err.message
          : "The game server did not answer. Try again in a moment.",
      "error"
    );
  }
  ownChanged();
}

// After the own round changed: remember it, tell the host, draw it.
function ownChanged() {
  const m = mine;
  if (!m?.round) return;
  if (!isLive(m.round) && !m.round.recorded) {
    m.round.recorded = true;
    recordLocal({ won: m.round.solved, guesses: m.round.rows.length });
  }
  sendProgress();
  lastSig = "";
  if (snap) render(snap);
}

// What this device reports of its own round: colour patterns and how it
// stands, never a letter.
function sendProgress() {
  const r = ownRound();
  if (!r || snap.phase !== "game") return;
  lastResend = Date.now();
  const message = buildProgress({
    r: snap.r,
    rows: r.rows,
    solved: r.solved,
    lost: r.lost,
    gaveUp: r.gave_up,
    points: r.solved ? r.score : tally(r.rows, r.tries),
  });
  if (role === "host") {
    const clean = cleanGuestMessage(message);
    if (clean && H?.race?.ranked && applyProgress(H.race, 0, clean, Date.now() - H.race.startedAt)) changed();
  } else {
    guest?.send(message);
  }
}

// Called with every snapshot: repeats progress the host has not caught up
// with (a reload, a drop, a late arrival), and ends a round the race has left
// behind.
function afterSnapshot(s) {
  if (!s.ranked || !s.raceId) return;
  if (mine?.raceId !== s.raceId) {
    if (s.phase !== "lobby" && noRoundFor !== s.raceId) takeRound(s);
    return;
  }
  const r = mine.status === "ready" ? mine.round : null;
  if (!r) return;
  if (s.phase === "game" && role === "guest" && Date.now() - lastResend >= RESEND_MS) {
    const seat = s.seats[s.you];
    if (seat.rows.length !== r.rows.length || (!isLive(r) && !seat.over)) sendProgress();
  }
  // The race is over (the host called time, or this device was gone): the
  // round is given up, which also shows the word.
  if (s.phase === "over" && isLive(r) && !mine.ending) endOwn();
}

async function endOwn() {
  const m = mine;
  m.ending = true;
  try {
    const next = fromView(await api.giveUp(m.round.id));
    if (mine !== m) return;
    m.round = { ...next, recorded: m.round.recorded };
    ownChanged();
  } catch {
    // Offline or already over. The round ends on the server the next time it
    // is touched, and counts as a loss there.
    if (mine === m) m.ending = false;
  }
}

function roundError(err) {
  if (err.code === "race_full") return "That race is full: four players at most.";
  if (err.code === "race_over") return "That race started too long ago to join.";
  if (err.code === "no_race") return "That race does not exist any more.";
  if (err.code === "offline") return "No connection, so this device could not join the ranked race.";
  return "The game server did not answer, so this device could not join the ranked race.";
}

// A ranked round of this device's own in the race `raceId`, from the server:
// the same one back after a reload, or a new one on the host's word, which is
// not in the reply. There is no unranked way into a ranked race.
async function joinRanked(raceId) {
  const m = (mine = { raceId, status: "joining", error: "", round: null });
  lastSig = "";
  if (snap) render(snap);
  try {
    const joined = await api.joinRaceRound(raceId);
    if (mine !== m) return;
    m.round = fromView(joined);
    m.status = "ready";
    session.set(ROUND_KEY, JSON.stringify({ raceId, id: m.round.id }));
    // The server ended the solo round to start this one.
    endedByRace();
    tookSolo = true;
  } catch (err) {
    if (mine !== m) return;
    m.status = "error";
    m.error = roundError(err);
  }
  lastSig = "";
  if (snap) render(snap);
  if (m.status === "ready") sendProgress();
}

// Back after a reload: this tab's round in the race, if it had one, else a
// new one while the race is on.
async function takeRound(s) {
  mine = { raceId: s.raceId, status: "joining", error: "", round: null };
  const m = mine;
  let saved = null;
  try {
    saved = JSON.parse(session.get(ROUND_KEY) ?? "null");
  } catch {
    // Not kept: ask for a round instead.
  }
  if (saved?.raceId === s.raceId && typeof saved.id === "string") {
    try {
      const back = fromView(await api.state(saved.id));
      if (mine !== m) return;
      m.round = back;
      m.status = "ready";
      lastSig = "";
      if (snap) render(snap);
      sendProgress();
      return;
    } catch {
      if (mine !== m) return;
    }
  }
  // Only while the race is on: a new round after it is over would end
  // whatever this player has going for nothing.
  if (s.phase === "game") await joinRanked(s.raceId);
  else if (mine === m) {
    mine = null;
    noRoundFor = s.raceId;
  }
}

// Ends the own ranked round on the server, which shows the word.
async function giveUpRanked() {
  const m = mine;
  try {
    const next = fromView(await api.giveUp(m.round.id));
    if (mine !== m) return;
    m.round = { ...next, recorded: m.round.recorded };
  } catch (err) {
    if (mine !== m) return;
    feedback(
      err.code === "offline"
        ? "No connection, so nothing was sent. Try again once you are back online."
        : "The game server did not answer. Try again in a moment.",
      "error"
    );
    return;
  }
  ownChanged();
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
    seats: [{ sid: ownSid(), name, peer: null, connected: true, heard: 0, pid: 0 }],
    nextPid: 1, // a player id per seat, for chat; never reused in a session
    chat: createChatHub(),
    phase: "lobby", // "lobby", "game", "over"
    r: 0, // which race this is, counted from 1
    race: null, // js/racecore.js
    starting: false, // a race is being opened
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
  if (role === "host") {
    const s = cleanSnapshot(snapshot(0));
    render(s);
    afterSnapshot(s);
  }
}

const seatOf = (peer) => H.seats.findIndex((s, i) => i > 0 && s.peer === peer);

function guestJoined(peer, metadata) {
  const sid = cleanSid(metadata?.sid);
  const name = cleanName(metadata?.name);
  if (isBanned(H.chat, peer, sid)) {
    hostConn.send({ type: "kicked" }, peer);
    const banned = hostConn.links.get(peer);
    setTimeout(() => banned && hostConn?.drop(banned), 300);
    return;
  }
  // Same stable id, and the same hidden id when both sides have one.
  const hid = hostConn.playerIdOf(peer);
  const i = sid ? H.seats.findIndex((s, j) => j > 0 && s.sid === sid && !(s.hid && hid && s.hid !== hid)) : -1;
  if (i > 0) {
    // Back after a reload or a drop. A link of theirs that has not yet been
    // noticed as dead goes.
    const old = H.seats[i].peer && H.seats[i].peer !== peer ? hostConn.links.get(H.seats[i].peer) : null;
    H.seats[i].peer = peer;
    H.seats[i].hid = hostConn.playerIdOf(peer) || H.seats[i].hid;
    H.seats[i].connected = true;
    H.seats[i].heard = Date.now();
    if (name) H.seats[i].name = name;
    if (old) hostConn.drop(old);
  } else if (H.phase === "lobby" && H.seats.length < MAX_PLAYERS) {
    H.seats.push({ sid, name: name || `Player ${H.seats.length + 1}`, peer, connected: true, heard: Date.now(), pid: H.nextPid++, hid: hostConn.playerIdOf(peer) });
  } else if (lateJoinOpen() && H.seats.length < MAX_PLAYERS) {
    // A ranked race can still be joined, for a while: the newcomer takes a
    // round of its own on the server and its board starts empty.
    H.seats.push({ sid, name: name || `Player ${H.seats.length + 1}`, peer, connected: true, heard: Date.now(), pid: H.nextPid++, hid: hostConn.playerIdOf(peer) });
    addBoard(H.race);
  } else {
    hostConn.send({ type: H.phase === "lobby" || lateJoinOpen() ? "full" : "started" }, peer);
    const link = hostConn.links.get(peer);
    setTimeout(() => link && hostConn.drop(link), 300);
    return;
  }
  broadcast();
}

// A ranked race that is on can take a guest who arrives late, within the
// window the server allows.
const lateJoinOpen = () => H.phase === "game" && H.race?.ranked && Date.now() - H.race.startedAt <= LATE_JOIN_MS;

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
    case "progress":
      // What a ranked player's own round looks like to them. Checked, and
      // clamped, by applyProgress; the finish time is taken here.
      if (H.phase === "game" && H.race?.ranked && m.r === H.r && applyProgress(H.race, i, m, Date.now() - H.race.startedAt)) changed();
      break;
    case "input":
      if (H.phase === "game" && m.r === H.r) hostGuess(i, m.guess);
      break;
    case "giveup":
      if (H.phase === "game" && m.r === H.r) hostGiveUp(i);
      break;
    case "chat":
      hostChat(i, m.text);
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
  if (H.phase === "lobby" && !H.online && !H.seats.some((s, i) => i > 0 && s.connected)) restartWithFreshCode();
}

// A chat message from seat `i` (0 is the host): cleaned, rate limited and
// relayed to every device, the sender's included, so all show the same text.
// The host relays whether or not its own screen shows chat. Names come from
// the host's own seat list.
function hostChat(i, raw) {
  const seat = H?.seats[i];
  if (!seat) return;
  const out = relayChat(H.chat, seat.pid, raw);
  if (!out) return;
  if (out.slow) {
    if (i === 0) chatNotice("Slow down a little.");
    else hostConn?.send({ type: "chatSlow" }, seat.peer);
    return;
  }
  H.seats.forEach((s, j) => {
    const message = { type: "chat", from: seat.pid, name: seat.name, text: out.text, you: j === i };
    if (j > 0 && s.peer) hostConn?.send(message, s.peer);
    else if (j === 0) onChatMessage(message);
  });
}

function onChatMessage(message) {
  if (!chatEnabled()) return;
  const m = cleanChatRelay(message);
  if (m) addChat(m);
}

// Removes a guest for the rest of the session: told, seat freed as if they
// had left, and refused again by peer id and by their stable id.
function kickGuest(pid) {
  if (role !== "host" || !H) return;
  const i = H.seats.findIndex((s, j) => j > 0 && s.pid === pid);
  if (i < 0) return;
  const seat = H.seats[i];
  if (!window.confirm(`Remove ${seat.name}?`)) return;
  const j = H.seats.findIndex((s, k) => k > 0 && s.pid === pid);
  if (j < 0) return;
  const peer = seat.peer;
  banGuest(H.chat, peer, seat.sid, seat.hid);
  saveBannedPids(session, H.code, H.chat);
  if (peer) {
    hostConn.send({ type: "kicked" }, peer);
    guestGone(peer);
    const link = hostConn.links.get(peer);
    setTimeout(() => link && hostConn?.drop(link), 300);
  } else {
    H.seats.splice(j, 1);
    broadcast();
  }
}

function kickButton(pid, name) {
  const b = node("button", "kick-btn", "Remove");
  b.type = "button";
  b.setAttribute("aria-label", `Remove ${name}`);
  b.addEventListener("click", () => kickGuest(pid));
  return b;
}

function hostGuess(i, guess) {
  // Only an unranked race has a word here to check against.
  if (H?.phase !== "game" || H.race?.ranked) return;
  const result = playGuess(H.race, i, guess, Date.now() - H.race.startedAt, isWord);
  if (!result.ok) {
    if (i === 0) reject(REJECT_TEXT[result.reason]);
    else hostConn?.send({ type: "reject", r: H.r, reason: result.reason }, H.seats[i].peer);
    return;
  }
  changed();
}

function hostGiveUp(i) {
  if (H?.phase === "game" && !H.race?.ranked && giveUp(H.race, i, Date.now() - H.race.startedAt)) changed();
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
  if (!H || H.starting || (H.phase !== "lobby" && H.phase !== "over")) return;
  H.seats = H.seats.filter((s) => s.connected);
  if (H.seats.length < 2) return;
  H.starting = true;
  $("raceStartBtn").disabled = true;
  $("raceRematchBtn").disabled = true;
  try {
    await startRace();
  } finally {
    if (H) H.starting = false;
    lastSig = "";
    if (H) broadcast();
  }
}

const lobbyOrOver = () => H && (H.phase === "lobby" || H.phase === "over");

async function startRace() {
  // For checking guesses before they are sent, and for an unranked race.
  const listed = await loadWords().then(() => true, () => false);
  if (!lobbyOrOver()) return;
  const length = listed && !wordLengths().includes(H.length) ? DEFAULT_LENGTH : H.length;

  // Ranked first: the server picks the word and opens the race.
  let opened = null;
  let why = null;
  try {
    opened = await api.newRaceRound(length);
    if (!opened?.race_id) throw new Error("no race id");
  } catch (err) {
    why = err;
  }
  if (!lobbyOrOver()) return;
  // Who is here may have changed while the server answered.
  H.seats = H.seats.filter((s) => s.connected);
  if (H.seats.length < 2) return;

  if (opened) {
    H.length = opened.length;
    H.r += 1;
    H.race = createRankedRace(H.seats.length, opened.length, opened.max_guesses, opened.race_id, Date.now());
    H.lastUnranked = false;
    mine = { raceId: opened.race_id, status: "ready", error: "", round: fromView(opened) };
    session.set(ROUND_KEY, JSON.stringify({ raceId: opened.race_id, id: opened.round_id }));
    // The server ended the solo round to start this one.
    endedByRace();
    tookSolo = true;
    H.phase = "game";
    say("");
    return;
  }

  // The fallback: the host's own word, played unranked.
  if (!listed) {
    say("The word list did not load, so an unranked race cannot start either. Reload to try again.", true);
    return;
  }
  const secret = randomWord(length);
  if (!secret) {
    say("The word list has no words of that length.", true);
    return;
  }
  H.length = length;
  H.r += 1;
  H.race = createRace(secret, H.seats.length, triesFor(length), Date.now());
  H.lastUnranked = true;
  mine = null;
  H.phase = "game";
  say(
    `Could not open a ranked race (${why?.code === "offline" ? "no connection" : "the game server did not answer"}), so this race is unranked. Nothing in it can go on the leaderboard.`,
    true
  );
}

function hostTick() {
  if (!H) return;
  const now = Date.now();
  // The snapshot is also the heartbeat.
  if (now - lastBroadcast >= TICK_MS) sendAll();

  if (now - lastSilentCheck >= 500) {
    lastSilentCheck = now;
    autoStartMatch(now);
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

// An online match starts by itself: once everybody who was matched is here,
// or after 30 seconds with at least two. With nobody by then, it is dropped.
function autoStartMatch(now) {
  if (!H?.online || H.phase !== "lobby" || H.starting || now - H.autoAt < 5000) return;
  const here = H.seats.filter((s) => s.connected).length;
  const waited = now - H.matchAt;
  if (here >= H.matchSize || (waited >= MATCH_WAIT_MS && here >= 2)) {
    H.autoAt = now;
    hostStartRace();
  } else if (waited >= MATCH_WAIT_MS && here < 2) {
    leave();
    searchFailed("Nobody joined your match in time.");
  }
}

async function startHosting(matchCode = null, resume = null) {
  if (hostConn || role === "guest") return;
  role = "host";
  H = freshHost(ownName() || "Host");
  if (matchCode) {
    // An online match: its own code, never the stored personal one.
    H.code = matchCode;
    H.online = true;
    H.matchSize = online?.size ?? 2;
    H.matchAt = Date.now();
    H.autoAt = 0;
  } else if (resume) {
    // Reopened after a reload: the same code and options, as an ordinary
    // party the host starts by hand. The stored personal host code is left
    // alone, and so is ACTIVE_KEY: this tab's ONLINE_KEY brings it back.
    H.code = resume.code;
    H.resumed = true;
    H.takenRetries = 0;
    const length = Number(/^(\d+) letters/.exec(resume.settings?.word ?? "")?.[1]);
    if (Number.isInteger(length) && length >= 2 && length <= 32) H.length = length;
  } else {
    const stored = store.get(HOST_CODE_KEY);
    H.code = isValidCode(stored) ? normaliseCode(stored) : generateCode();
    // After a reload the broker may still hold the code: ask for it again.
    H.storedCode = isValidCode(stored);
    H.takenRetries = 0;
    session.set(ACTIVE_KEY, JSON.stringify({ role: "host" }));
  }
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
  if (!H.online && !H.resumed) store.set(HOST_CODE_KEY, H.code);
  showCode(H.code);
  broadcast();

  const mine = new Host({ maxGuests: MAX_PLAYERS - 1 });
  hostConn = mine;
  // Refused at hello, before a seat: by peer id, stable id or hidden player id.
  mine.screen = (peer, pid, metadata) => Boolean(H) && isBanned(H.chat, peer, cleanSid(metadata?.sid), pid);
  // The same code reopened after a reload keeps its bans; any other code starts clean.
  restoreBannedPids(session, H.code, H.chat);
  if (H.chat.banPids.size) saveBannedPids(session, H.code, H.chat);
  else clearBannedPids(session);
  mine.addEventListener("status", ({ detail }) => {
    if (hostConn !== mine) return;
    if (detail.taken && H?.online) {
      renderStatus(detail);
      return;
    }
    if (detail.taken && (H?.resumed || H?.storedCode) && H.takenRetries < MATCH_JOIN_MS / MATCH_RETRY_MS) {
      // The broker may still hold this tab's old registration of the code.
      H.takenRetries += 1;
      setTimeout(() => {
        if (hostConn !== mine || !H) return;
        stopHostConn();
        connectHost();
      }, MATCH_RETRY_MS);
      return;
    }
    if (detail.taken && !retriedTaken) {
      // Another tab holds it, or the broker has not let go of it yet.
      retriedTaken = true;
      restartWithFreshCode();
      return;
    }
    if (detail.status === "waiting") {
      retriedTaken = false;
      if (H) H.storedCode = false;
    }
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

// `farewell` is a last message for the guests, such as { type: "closed" }.
function stopHostConn(farewell) {
  hostTimers.forEach(clearInterval);
  hostTimers = [];
  const conn = hostConn;
  hostConn = null;
  conn?.close(farewell);
}

// A new code, with a clean lobby: whoever held the old one is gone.
async function restartWithFreshCode() {
  if (!H) return;
  stopHostConn({ type: "closed" });
  H.storedCode = false;
  if (!H.online && !H.resumed) store.remove(HOST_CODE_KEY);
  H.epoch += 1;
  H.code = generateCode();
  if (H.resumed) {
    H.takenRetries = 0;
    rememberOnline({ code: H.code });
  }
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
  afterSnapshot(s);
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
      if (rejoinSince) scheduleRejoin();
      else failJoin(UNREACHABLE);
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
    } else if (message?.type === "chat") onChatMessage(message);
    else if (message?.type === "chatSlow") {
      if (chatEnabled()) chatNotice("Slow down a little.");
    } else if (message?.type === "kicked") {
      session.remove(ACTIVE_KEY);
      failJoin("The host removed you from the game.");
    } else if (message?.type === "full") failJoin("This race is full: four players at most.");
    else if (message?.type === "started") failJoin("That race has already started. Join when it is back in the lobby.");
    else if (message?.type === "reload") failJoin("The host is on a newer version. Reload this page to join.");
    else if (message?.type === "closed") failJoin("The host left the game.");
    else if (message?.type === "host-reload") hostGone(mine);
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
    if (snap && Date.now() - lastHeard > HOST_SILENT_MS) hostGone(guest);
  }, PING_MS);
}

// The host is gone (reloading, closed or silent): hang up the dead link and
// keep asking for the same code, 1.5s, 3s, then every 5s, for two minutes.
let rejoinSince = 0;
let rejoinStep = 0;
let rejoinTimer = null;

function stopRejoin() {
  clearTimeout(rejoinTimer);
  rejoinSince = 0;
  rejoinStep = 0;
}

function hostGone(mine) {
  if (guest !== mine || role !== "guest" || !snap) return;
  guest = null;
  mine.close();
  $("raceStale").hidden = true;
  if (!rejoinSince) rejoinSince = Date.now();
  say(REJOIN_TEXT);
  scheduleRejoin();
}

function scheduleRejoin() {
  clearTimeout(rejoinTimer);
  if (!rejoinSince || role !== "guest") return;
  if (Date.now() - rejoinSince > REJOIN_FOR_MS) {
    // Out of patience: the first screen, with the code ready to try again.
    const code = guestCode;
    failJoin("Could not reach the host. Press Join to try again.");
    $("raceJoinCode").value = code;
    return;
  }
  rejoinTimer = setTimeout(() => role === "guest" && rejoinSince && join(guestCode), rejoinDelay(rejoinStep++));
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

  // Rejoining a host that is gone: a refusal now, such as the code not being
  // registered yet, only means ask again.
  if (rejoinSince && (detail.status === "error" || detail.status === "unreachable")) {
    guest = null;
    mine.close();
    scheduleRejoin();
    return;
  }

  renderStatus(detail);
  if (detail.status === "connected") {
    rejoins = 0;
    stopRejoin();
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
  // An online match's host may not have registered with the broker yet.
  if (
    detail.status === "error" && detail.type === "peer-unavailable" && !snap &&
    Date.now() - (online?.role === "guest" ? online : resumeJoin ?? { joinStart: 0 }).joinStart < MATCH_JOIN_MS
  ) {
    setTimeout(() => guest === mine && role === "guest" && join(guestCode), MATCH_RETRY_MS);
    return;
  }
  // Never got in: back to the first screen, with the reason.
  if ((detail.status === "unreachable" || detail.status === "error") && !snap) {
    failJoin(detail.status === "error" ? detail.message : UNREACHABLE);
    return;
  }
  // Back by itself after a drop, a few times; never after unreachable,
  // since the network has not changed.
  if (detail.status === "dropped" && snap) {
    hostGone(mine);
  } else if (detail.status === "dropped" && rejoins < 5) {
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
  stopRejoin();
  attemptId++;
  clearInterval(staleTimer);
  clearTimeout(prefetchTimer);
  g?.close();
  const wasMatch = Boolean(online);
  resetLocal();
  say(text, true);
  if (wasMatch) searchFailed(text);
  else if (viewOpen()) showPanel("raceChoose");
}

/* ---- online matches ---- */

// The stored online match of this tab, or null once stale or unreadable.
export function readOnline(now = Date.now()) {
  const m = parseOnlineMatch(session.get(ONLINE_KEY), now, isValidCode);
  if (!m) {
    session.remove(ONLINE_KEY);
    return null;
  }
  return { ...m, code: normaliseCode(m.code) };
}

function rememberOnline(patch) {
  const m = readOnline();
  if (m) session.set(ONLINE_KEY, JSON.stringify({ ...m, ...patch }));
}

const matchName = () => cleanName(getSettings().name) || "";

function searchText(detail) {
  const others = detail.searching;
  return `Searching for players… ${formatWait(detail.waitedMs)}. ${others} other${others === 1 ? "" : "s"} searching.`;
}

function startSearch() {
  if (match || role) return;
  const size = Number($("raceMatchSize").value) || 2;
  const search = new MatchSearch({
    clientKey: clientKey(),
    size,
    code: generateCode(),
    name: matchName(),
    settings: { word: `${getSettings().length} letters` },
  });
  match = { search };
  search.addEventListener("status", ({ detail }) => {
    if (match?.search === search) {
      $("raceSearchText").textContent = searchText(detail);
    }
  });
  search.addEventListener("matched", ({ detail }) => {
    if (match?.search !== search) return;
    match = null;
    onMatched(detail);
  });
  search.addEventListener("error", ({ detail }) => {
    if (match?.search !== search) return;
    match = null;
    searchFailed(detail.message);
  });
  $("raceSearchTitle").textContent = "Searching for players";
  $("raceSearchText").textContent = searchText({ waitedMs: 0, searching: 0 });
  $("raceSearchAgainBtn").hidden = true;
  $("raceSearchCancelBtn").hidden = false;
  say("");
  showPanel("raceSearch");
  search.start();
}

function cancelSearch() {
  const m = match;
  match = null;
  m?.search.cancel();
}

function searchFailed(text) {
  $("raceSearchTitle").textContent = "No match";
  $("raceSearchText").textContent = text;
  $("raceSearchAgainBtn").hidden = false;
  $("raceSearchCancelBtn").hidden = false;
  say("");
  if (viewOpen()) showPanel("raceSearch");
}

function onMatched(d) {
  const names = d.players.map((p) => p.name || "Player");
  const opts = Object.values(d.settings).join(", ");
  online = {
    size: d.size,
    role: d.role,
    code: d.code,
    joinStart: Date.now(),
    text: `Match found: ${names.join(", ")}.${opts ? ` Host's options: ${opts}.` : ""}`,
  };
  session.set(
    ONLINE_KEY,
    JSON.stringify({ role: d.role, code: d.code, size: d.size, players: names, settings: d.settings, at: Date.now() })
  );
  $("raceSearchTitle").textContent = "Match found";
  $("raceSearchText").textContent = online.text;
  if (d.role === "host") {
    startHosting(d.code);
  } else {
    role = null;
    join(d.code);
  }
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
  mine = null;
  online = null;
  resumeJoin = null;
  session.remove(ONLINE_KEY);
  resultFor = "";
  noRoundFor = "";
  clearTimeout(keyTimer);
  $("raceOthers").dataset.key = "";
  $("raceResult").hidden = true;
  minis.clear();
  session.remove(ACTIVE_KEY);
  session.remove(ROUND_KEY);
  setChatActive(false);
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
    clearBannedPids(session);
    H = null;
  } else if (role === "guest") {
    stopRejoin();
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
  // A round of the solo game with a guess in it is given up, as a loss, when
  // the race starts it own. So the first tap here only asks, the way Give up
  // does, and the second goes ahead.
  const hostSure = armed($("raceHostLabel"), "Host a race", "Tap again to give up your round and host");
  const joinSure = armed($("raceJoinLabel"), "Join", "Tap again to give up your round");
  $("raceHostBtn").addEventListener("click", () => {
    if (soloAtStake() && !hostSure()) return;
    cancelSearch();
    startHosting();
  });
  $("raceJoinForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (soloAtStake() && !joinSure()) return;
    cancelSearch();
    join($("raceJoinCode").value);
  });
  $("raceRetryBtn").addEventListener("click", () => {
    if (snap?.ranked && snap.raceId && mine?.status === "error") joinRanked(snap.raceId);
  });
  $("raceSubmitForm").addEventListener("submit", onResultSubmit);
  const findSure = armed($("raceFindLabel"), "Find a match", "Tap again to give up your round and search");
  $("raceFindBtn").addEventListener("click", () => {
    if (soloAtStake() && !findSure()) return;
    startSearch();
  });
  $("raceSearchCancelBtn").addEventListener("click", () => {
    cancelSearch();
    online = null;
    showChoose();
  });
  $("raceSearchAgainBtn").addEventListener("click", () => {
    online = null;
    startSearch();
  });
  $("raceBoardBtn").addEventListener("click", () => openLeaderboard());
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
  $("raceNewCodeBtn").addEventListener("click", () => role === "host" && !H?.online && restartWithFreshCode());
  $("raceCopyBtn").addEventListener("click", async () => {
    if (!H) return;
    $("raceCopyLabel").textContent = (await copyText(joinLink(H.code))) ? "Copied" : "Copy failed";
    setTimeout(() => ($("raceCopyLabel").textContent = "Copy link"), 2000);
  });

  const giveUpArmed = armed($("raceGiveUpLabel"), "Give up", "Tap again");
  $("raceGiveUpBtn").addEventListener("click", () => {
    if (!playable() || !giveUpArmed()) return;
    if (snap.ranked) giveUpRanked();
    else if (role === "host") hostGiveUp(0);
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

  initChat({
    onSend(text) {
      if (!chatEnabled()) return;
      if (role === "host") hostChat(0, text);
      else guest?.send({ type: "chat", text });
    },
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
    else if (role === "guest" && rejoinSince) {
      clearTimeout(rejoinTimer);
      rejoinStep = 0;
      join(guestCode);
    }
  });
  // A host that reloads or closes tells its guests, who then keep asking.
  window.addEventListener("pagehide", () => {
    if (role !== "host" || !hostConn || !H) return;
    // An ordinary party with guests or a race on: reopened on this code after the reload.
    const busy = H.phase !== "lobby" || H.seats.some((x, i) => i > 0 && x.connected);
    if (busy && !H.online) {
      const word = `${H.length} letters, ${triesFor(H.length)} tries`;
      session.set(ONLINE_KEY, JSON.stringify({ role: "host", code: H.code, size: Math.max(2, H.seats.length), players: [], settings: { word }, at: Date.now() }));
    }
    hostConn.send({ type: "host-reload" });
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
    // Not straight away over a solo round with a guess in it: the first
    // screen says so, and Join asks again.
    if (isValidCode(fromLink) && !soloAtStake()) join(fromLink);
    return;
  }

  // A reload during an online match: reopened as an ordinary party on the
  // same code. Never a new search.
  const resumed = readOnline();
  if (resumed?.role === "host") {
    tookSolo = true;
    openRace();
    startHosting(null, resumed);
    return;
  }
  if (resumed?.role === "guest") {
    tookSolo = true;
    openRace();
    resumeJoin = { joinStart: Date.now() };
    join(resumed.code);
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
    tookSolo = true;
    openRace();
    startHosting();
  } else if (active?.role === "guest" && isValidCode(active.code)) {
    tookSolo = true;
    openRace();
    join(active.code);
  }
}

// For testing the relay from the console:
//   (await import("/js/race.js")).join("CODE", { forceRelay: true })
export { join };
