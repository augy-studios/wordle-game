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
// What a snapshot may show. While a race is on, a player sees their own
// guesses, letters and marks, and everybody else's marks only: coloured
// tiles with no letters. The word, and everybody's letters, arrive once the
// race is over.

import { MAX_LENGTH, evaluate, normaliseWord, scoreRound, tally } from "./rules.js";

export const MAX_PLAYERS = 4;
export const NAME_MAX = 20;
export const MIN_LENGTH = 2;

const MARKS = new Set(["correct", "present", "absent"]);
const PHASES = new Set(["lobby", "game", "over"]);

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
    case "ping":
    case "bye":
      return { type: m.type };
    default:
      return null;
  }
}

const REASONS = new Set(["length", "not_in_list", "over"]);

// The host telling a guest its guess was not taken.
export function cleanReject(m) {
  if (!m || m.type !== "reject" || !REASONS.has(m.reason)) return null;
  return { r: int(m.r, 0, 1e6, 0), reason: m.reason };
}

function cleanRows(rows, length, tries) {
  if (!Array.isArray(rows) || rows.length > tries) return null;
  const out = [];
  for (const row of rows) {
    if (!row || !Array.isArray(row.marks) || row.marks.length !== length || !row.marks.every((x) => MARKS.has(x))) return null;
    let guess = null;
    if (row.guess !== undefined && row.guess !== null) {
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

  const seats = [];
  for (const [i, s] of m.seats.entries()) {
    const rows = cleanRows(s?.rows ?? [], m.length, m.tries);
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
  const answer = m.phase === "over" && typeof m.answer === "string" && m.answer.length === m.length && /^[a-z]+$/.test(m.answer) ? m.answer : null;
  return {
    phase: m.phase,
    r: int(m.r, 0, 1e6, 0),
    t: int(m.t, 0, 2 ** 53, 0),
    you: int(m.you, 0, seats.length - 1, 0),
    length: m.length,
    tries: m.tries,
    // Only once the race is over.
    answer,
    seats,
  };
}

/* ---- the host's boards ---- */

// One board per player, every one on the same word. `startedAt` is the host's
// clock when play began; times are measured from it.
export function createRace(secret, count, tries, startedAt = 0) {
  return {
    secret,
    length: secret.length,
    tries,
    startedAt,
    boards: Array.from({ length: count }, () => ({
      rows: [], // { guess, marks }
      solved: false,
      over: false,
      gaveUp: false,
      endedAt: null,
    })),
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
  return {
    rows: board.rows.map((r) => (reveal ? { guess: r.guess, marks: r.marks } : { marks: r.marks })),
    solved: board.solved,
    over: board.over,
    gaveUp: board.gaveUp,
    ms: board.endedAt,
    // What each finished the race with; worked out once nobody can use it.
    ...(over ? { points: board.solved ? scoreRound(board.rows, race.length, race.tries, true) : tally(board.rows, race.tries) } : {}),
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
    answer: over ? race.secret : undefined,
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
