// The rules of a network race, with no page and no network attached, so they
// can be tested alone (scripts/test-race.mjs). js/race.js drives them.
//
// A race is two to four boards on one hidden word. The host's device holds
// the word and scores every board with js/rules.js, the same rules a practice
// round plays by: a guest sends the word it wants to guess, and the host
// checks it and answers with marks. This file holds the host's side of that,
// the snapshot every device draws, and the checks every message from another
// device goes through before it is believed.
//
// Two kinds of race.
//
// Ranked (the usual one). The server picks one answer per race and every
// player plays their own ordinary ranked round on it, through /api/round/*.
// Nobody, the host included, learns the word before their own round is over,
// so this file never sees a word: a device sends the host its progress
// (`progress`: the colour pattern of each guess, no letters, and whether it
// is solved, lost or given up) and the host clamps it, keeps the boards and
// sends everyone the same snapshot. Letters and the answer never cross the
// channel at all; a device shows its own from the server.
//
// Unranked (a fallback, when the host could not open a ranked race). The
// host's device picks the word and checks every guess; a guest sends the word
// it wants to guess, as an `input`. While the race is on a snapshot holds a
// player's own letters and everybody else's marks only; the word and every
// letter arrive once the race is over. Nothing goes on the leaderboard.

import { cleanChat, makeRateLimit } from "./chat-core.js";
import { validPlayerId } from "./player-id.js";
import { MAX_LENGTH, bestScore, evaluate, normaliseWord, scoreRound, tally } from "./rules.js";

export const MAX_PLAYERS = 4;

// A ranked race can be joined for this long after the host's round started.
// The server keeps the same rule (api/_lib/race.js), and has the last word.
export const RACE_FRESH_MS = 10 * 60 * 1000;
export const NAME_MAX = 20;
export const MIN_LENGTH = 2;

const MARKS = new Set(["correct", "present", "absent"]);
const PHASES = new Set(["lobby", "game", "over"]);
const STATUSES = new Set(["playing", "solved", "lost", "gaveup"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/* ---- cleaning what other devices send ---- */

// Text from another device: no control characters, at most NAME_MAX of the
// rest. Always shown as text, never as markup.
export function cleanName(value, fallback = "") {
  const text = String(value ?? "")
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX)
    .trim();
  return text || fallback;
}

// The stable id a guest keeps in its storage, so a reload keeps its seat.
export function cleanSid(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(value) ? value : "";
}

const int = (v, lo, hi, fallback = lo) => (Number.isInteger(v) && v >= lo && v <= hi ? v : fallback);

// A guess as typed: plain a to z, at most the longest word there is.
export function cleanGuess(value) {
  if (typeof value !== "string" || value.length > MAX_LENGTH * 2) return "";
  const word = normaliseWord(value);
  return /^[a-z]+$/.test(word) && word.length <= MAX_LENGTH ? word : "";
}

// What the host believes a guest said, or null. Anything not on this list is
// ignored by the caller, never thrown on.
export function cleanGuestMessage(m) {
  if (!m || typeof m !== "object" || typeof m.type !== "string") return null;
  switch (m.type) {
    case "hello":
      return { type: "hello", v: int(m.v, 0, 1000, -1) };
    case "input": {
      const guess = cleanGuess(m.guess);
      return guess ? { type: "input", r: int(m.r, 0, 1e6, -1), guess } : null;
    }
    case "giveup":
      return { type: "giveup", r: int(m.r, 0, 1e6, -1) };
    case "progress": {
      const marks = cleanMarkRows(m.marks);
      if (!marks || !STATUSES.has(m.status)) return null;
      return { type: "progress", r: int(m.r, 0, 1e6, -1), marks, status: m.status, points: int(m.points, 0, 1e9, 0) };
    }
    case "chat":
      // Raw text; the host cleans it (relayChat). Bounded here so a huge
      // string is never walked.
      return typeof m.text === "string" && m.text.length <= 1000 ? { type: "chat", text: m.text } : null;
    case "ping":
    case "bye":
      return { type: m.type };
    default:
      return null;
  }
}

// The rows of marks in a `progress` message, or null: at most 64 rows of at
// most MAX_LENGTH marks, nothing else. The host checks them against the
// race's own length and tries (applyProgress).
function cleanMarkRows(rows) {
  if (!Array.isArray(rows) || rows.length > 64) return null;
  const out = [];
  for (const marks of rows) {
    if (!Array.isArray(marks) || marks.length < 1 || marks.length > MAX_LENGTH || !marks.every((x) => MARKS.has(x))) return null;
    out.push(marks.slice());
  }
  return out;
}

/* ---- reopening an online match after a reload ---- */

export const MATCH_KEEP_MS = 15 * 60 * 1000;

// The stored online match (a JSON string from sessionStorage) if it is
// readable, well formed and under 15 minutes old; otherwise null.
export function parseOnlineMatch(raw, now, isCode) {
  let m = null;
  try {
    m = JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
  const fresh = m && Number.isFinite(m.at) && now - m.at >= 0 && now - m.at < MATCH_KEEP_MS;
  return fresh && (m.role === "host" || m.role === "guest") && typeof m.code === "string" && isCode(m.code) ? m : null;
}

/* ---- chat ---- */

// The host's chat state: one rate limit per player id, and who was removed.
export function createChatHub() {
  return { limit: makeRateLimit(), banPeers: new Set(), banSids: new Set(), banPids: new Set() };
}

// A message from player `id` (the host's own id included): { text } to relay
// to everybody, { slow: true } to tell only the sender, or null to drop it.
export function relayChat(hub, id, raw) {
  const text = cleanChat(raw);
  if (text === null) return null;
  if (!hub.limit.allow(id)) return { slow: true };
  return { text };
}

// Removed players stay out for the rest of the session, by peer id, by the
// stable id they send in their join metadata, and by the hidden player id in
// their hello (the one a reload does not change). Only the host ever holds it.
export const PID_CAP = 50;
export const BANNED_PIDS_KEY = "wordle.bannedPids";

export function banGuest(hub, peer, sid, pid) {
  if (peer) hub.banPeers.add(peer);
  if (sid) hub.banSids.add(sid);
  const ok = validPlayerId(pid);
  if (ok) {
    hub.banPids.delete(ok);
    hub.banPids.add(ok);
    while (hub.banPids.size > PID_CAP) hub.banPids.delete(hub.banPids.values().next().value);
  }
}
export const isBanned = (hub, peer, sid, pid) =>
  hub.banPeers.has(peer) || (Boolean(sid) && hub.banSids.has(sid)) || (Boolean(validPlayerId(pid)) && hub.banPids.has(pid));

// The banned player ids for the code being hosted, in sessionStorage, so a
// host that reloads and reopens the same code keeps them. `storage` has get,
// set and remove. Another code starts clean.
export function saveBannedPids(storage, code, hub) {
  storage.set(BANNED_PIDS_KEY, JSON.stringify([...hub.banPids].slice(-PID_CAP)));
  storage.set(BANNED_PIDS_KEY + "Code", String(code));
}

export function restoreBannedPids(storage, code, hub) {
  if (storage.get(BANNED_PIDS_KEY + "Code") !== String(code)) return;
  try {
    const list = JSON.parse(storage.get(BANNED_PIDS_KEY));
    if (Array.isArray(list)) for (const pid of list.slice(-PID_CAP)) banGuest(hub, "", "", pid);
  } catch {
    // Unreadable: nothing restored.
  }
}

export function clearBannedPids(storage) {
  storage.remove(BANNED_PIDS_KEY);
  storage.remove(BANNED_PIDS_KEY + "Code");
}

// A relayed message as a guest believes it, or null.
export function cleanChatRelay(m) {
  if (!m || m.type !== "chat" || typeof m.text !== "string") return null;
  const text = cleanChat(m.text);
  if (text === null) return null;
  return { from: int(m.from, 0, 1e6, -1), name: cleanName(m.name, "Player"), text, own: m.you === true };
}

const REASONS = new Set(["length", "not_in_list", "over"]);

// The host telling a guest its guess was not taken.
export function cleanReject(m) {
  if (!m || m.type !== "reject" || !REASONS.has(m.reason)) return null;
  return { r: int(m.r, 0, 1e6, 0), reason: m.reason };
}

function cleanRows(rows, length, tries, ranked) {
  if (!Array.isArray(rows) || rows.length > tries) return null;
  const out = [];
  for (const row of rows) {
    if (!row || !Array.isArray(row.marks) || row.marks.length !== length || !row.marks.every((x) => MARKS.has(x))) return null;
    let guess = null;
    // A ranked race's snapshot has no letters at all; one that does is not
    // believed on that point.
    if (!ranked && row.guess !== undefined && row.guess !== null) {
      if (typeof row.guess !== "string" || row.guess.length !== length || !/^[a-z]+$/.test(row.guess)) return null;
      guess = row.guess;
    }
    out.push({ guess, marks: row.marks.slice() });
  }
  return out;
}

// A snapshot from the host, checked before anything is drawn.
export function cleanSnapshot(m) {
  if (!m || m.type !== "state" || !PHASES.has(m.phase)) return null;
  if (!Number.isInteger(m.length) || m.length < MIN_LENGTH || m.length > MAX_LENGTH) return null;
  if (!Number.isInteger(m.tries) || m.tries < 1 || m.tries > 64) return null;
  if (!Array.isArray(m.seats) || m.seats.length < 1 || m.seats.length > MAX_PLAYERS) return null;

  const ranked = m.ranked === true;
  const seats = [];
  for (const [i, s] of m.seats.entries()) {
    const rows = cleanRows(s?.rows ?? [], m.length, m.tries, ranked);
    if (!rows) return null;
    seats.push({
      index: i,
      name: cleanName(s.name, `Player ${i + 1}`),
      connected: s.connected === true,
      rows,
      solved: s.solved === true,
      over: s.over === true,
      gaveUp: s.gaveUp === true,
      ms: s.ms === null || s.ms === undefined ? null : int(s.ms, 0, 7 * 864e5, 0),
      points: s.points === undefined ? null : int(s.points, 0, 1e9, 0),
    });
  }
  const answer = !ranked && m.phase === "over" && typeof m.answer === "string" && m.answer.length === m.length && /^[a-z]+$/.test(m.answer) ? m.answer : null;
  return {
    phase: m.phase,
    r: int(m.r, 0, 1e6, 0),
    t: int(m.t, 0, 2 ** 53, 0),
    you: int(m.you, 0, seats.length - 1, 0),
    length: m.length,
    tries: m.tries,
    // true: ranked, every device plays its own round on the server. false:
    // unranked, the host holds the word. null: not decided yet (the lobby).
    ranked: m.ranked === true ? true : m.ranked === false ? false : null,
    // The race's id for joining it on the server; only a ranked race has one.
    raceId: ranked && typeof m.raceId === "string" && UUID.test(m.raceId) ? m.raceId : null,
    // Unranked only, and only once the race is over.
    answer,
    seats,
  };
}

/* ---- the host's boards ---- */

const newBoard = () => ({
  rows: [], // { guess, marks }; a ranked race's rows have marks only
  solved: false,
  over: false,
  gaveUp: false,
  endedAt: null,
  points: 0, // ranked: what the player says they found; unranked: worked out
});

// A ranked race: one board per player, each fed by that player's own
// progress. There is no word here: nobody on this device knows it.
export function createRankedRace(count, length, tries, raceId, startedAt = 0) {
  return {
    ranked: true,
    raceId,
    secret: null,
    length,
    tries,
    startedAt,
    boards: Array.from({ length: count }, newBoard),
  };
}

// A player who joined after the start, within the window.
export function addBoard(race) {
  race.boards.push(newBoard());
  return race.boards.length - 1;
}

// What a device tells the host about its own round: the colour pattern of
// each guess and how it stands. Never a letter, and never the answer: this is
// the only thing a ranked player's device sends about its guesses.
export function buildProgress({ r, rows, solved, lost, gaveUp, points }) {
  return {
    type: "progress",
    r,
    marks: rows.map((row) => row.marks.slice()),
    status: solved ? "solved" : gaveUp ? "gaveup" : lost ? "lost" : "playing",
    points,
  };
}

// Takes a cleaned `progress` message into board `i` at game time `t`, after
// the checks only the host can make, since it is the host's snapshot that
// every other device believes. A claimed state is not taken: a board is solved
// when its last row is all green, lost when it has used its tries, and given
// up only when the player said so. Rows only ever grow, and a row once shown
// never changes. The finish time is the host's clock, not the player's.
// Returns whether the board changed.
export function applyProgress(race, i, p, t) {
  const board = race?.boards[i];
  if (!board || !race.ranked || board.over) return false;
  const marks = p.marks;
  if (marks.length > race.tries || marks.length < board.rows.length) return false;
  if (!marks.every((row) => row.length === race.length)) return false;
  if (!board.rows.every((row, k) => row.marks.every((x, c) => x === marks[k][c]))) return false;
  const allGreen = (row) => row.every((x) => x === "correct");
  // Nothing is guessed after the word is found.
  if (marks.slice(0, -1).some(allGreen)) return false;

  const solved = marks.length > 0 && allGreen(marks.at(-1));
  const spent = marks.length >= race.tries;
  const gaveUp = p.status === "gaveup" && !solved && !spent;
  const over = solved || spent || gaveUp;
  const points = Math.min(p.points, bestScore(race.length, race.tries));
  const same =
    marks.length === board.rows.length && over === board.over && solved === board.solved && gaveUp === board.gaveUp && points === board.points;
  if (same) return false;

  board.rows = marks.map((row) => ({ marks: row.slice() }));
  board.solved = solved;
  board.gaveUp = gaveUp;
  board.points = points;
  if (over) {
    board.over = true;
    board.endedAt = t;
  }
  return true;
}

// One board per player, every one on the same word. `startedAt` is the host's
// clock when play began; times are measured from it.
export function createRace(secret, count, tries, startedAt = 0) {
  return {
    ranked: false,
    raceId: null,
    secret,
    length: secret.length,
    tries,
    startedAt,
    boards: Array.from({ length: count }, newBoard),
  };
}

function finish(board, t, patch) {
  Object.assign(board, { over: true, endedAt: t }, patch);
}

// Plays a guess on one board at game time `t`, if it is a fair one. The word
// list is passed in: `inList(word)` says whether a word may be guessed. The
// answer itself always may. Returns { ok: true } or { ok: false, reason }.
export function playGuess(race, i, guess, t, inList) {
  const board = race.boards[i];
  if (!board || board.over) return { ok: false, reason: "over" };
  if (guess.length !== race.length) return { ok: false, reason: "length" };
  if (guess !== race.secret && !inList(guess)) return { ok: false, reason: "not_in_list" };

  board.rows.push({ guess, marks: evaluate(guess, race.secret) });
  if (guess === race.secret) finish(board, t, { solved: true });
  else if (board.rows.length >= race.tries) finish(board, t, {});
  return { ok: true };
}

// A player ends their own board early.
export function giveUp(race, i, t) {
  const board = race.boards[i];
  if (!board || board.over) return false;
  finish(board, t, { gaveUp: true });
  return true;
}

// Whether the race is over: every board that is still being played has ended.
// `present[i]` is whether that player is still there; a board whose player
// has gone is ended with the race.
export function raceOver(race, present) {
  return !race.boards.some((b, i) => !b.over && present[i]);
}

// Ends every board still open, as given up (a player who left, or the host
// calling time).
export function endAll(race, t) {
  for (const board of race.boards) if (!board.over) finish(board, t, { gaveUp: true });
}

// A board as a player may see it. `reveal` shows the letters.
function seatView(board, race, reveal, over) {
  // A ranked race holds no letters, so there is none to show.
  const letters = reveal && !race.ranked;
  return {
    rows: board.rows.map((r) => (letters ? { guess: r.guess, marks: r.marks } : { marks: r.marks })),
    solved: board.solved,
    over: board.over,
    gaveUp: board.gaveUp,
    ms: board.endedAt,
    // What each finished the race with; worked out once nobody can use it.
    ...(over ? { points: race.ranked ? board.points : board.solved ? scoreRound(board.rows, race.length, race.tries, true) : tally(board.rows, race.tries) } : {}),
  };
}

// The snapshot sent to seat `you` (0 is the host). Everyone gets the same
// boards, with letters only on their own while the race is on; only `you`
// differs. `seats` is [{ name, connected }], in seat order; `plan` is the
// { length, tries } the next race will have, which the lobby shows.
export function buildSnapshot({ phase, r, t, seats, race, plan }, you) {
  const playing = (phase === "game" || phase === "over") && race;
  const over = phase === "over";
  return {
    type: "state",
    phase,
    r,
    t,
    you,
    length: race?.length ?? plan.length,
    tries: race?.tries ?? plan.tries,
    ranked: playing ? race.ranked : null,
    raceId: playing && race.ranked ? race.raceId : undefined,
    answer: over && !race.ranked ? race.secret : undefined,
    seats: seats.map((s, i) => ({
      name: s.name,
      connected: s.connected,
      ...(playing && race.boards[i] ? seatView(race.boards[i], race, over || i === you, over) : { rows: [] }),
    })),
  };
}

// Best first: solved before unsolved; the solved by fewer guesses, then who
// finished first; the rest by points found, then fewer guesses; ties by who
// sat down first. Works on seats of a snapshot.
export function standings(seats) {
  return seats
    .map((s, index) => ({ ...s, index, guesses: s.rows.length }))
    .sort((a, b) => {
      if (a.solved !== b.solved) return a.solved ? -1 : 1;
      if (a.solved) return a.guesses - b.guesses || (a.ms ?? 0) - (b.ms ?? 0) || a.index - b.index;
      return (b.points ?? 0) - (a.points ?? 0) || a.guesses - b.guesses || a.index - b.index;
    });
}

// The place of each entry of `sorted`, with equal results sharing one:
// [1, 2, 2, 4]. Solved boards tie on guesses and time; the rest on points and
// guesses.
export function places(sorted) {
  const same = (a, b) =>
    a.solved === b.solved &&
    (a.solved ? a.guesses === b.guesses && (a.ms ?? 0) === (b.ms ?? 0) : (a.points ?? 0) === (b.points ?? 0) && a.guesses === b.guesses);
  const out = [];
  sorted.forEach((v, i) => out.push(i > 0 && same(v, sorted[i - 1]) ? out[i - 1] : i + 1));
  return out;
}
