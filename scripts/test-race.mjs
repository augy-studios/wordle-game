#!/usr/bin/env node
// Tests network races with no page, no network and no database:
//
//   node scripts/test-race.mjs
//
// 1. main-site/js/racecore.js: the checks every message goes through, the
//    host's boards, ranked progress, and, above all, what a snapshot and a
//    message may show: no word and no letters early, in either mode.
// 2. main-site/api/_lib/race.js and api/round/new.js against an in-memory
//    stand in for Supabase: opening and joining a ranked race, four players
//    at most, ten minutes to join, and that a guest never hears the answer.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

process.env.SUPABASE_URL = "https://db.test";
process.env.SUPABASE_SERVICE_KEY = "test-key";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "main-site");
const JS = join(SITE, "js");
const core = await import(pathToFileURL(join(JS, "racecore.js")).href);
const rules = await import(pathToFileURL(join(JS, "rules.js")).href);
const {
  MAX_PLAYERS, RACE_FRESH_MS, addBoard, applyProgress, buildProgress, createRankedRace,
  buildSnapshot, cleanGuess, cleanGuestMessage, cleanName, cleanReject, cleanSid, cleanSnapshot,
  createRace, endAll, giveUp, places, playGuess, raceOver, standings,
} = core;

let failed = 0;
let count = 0;
function check(name, ok, detail = "") {
  count++;
  if (!ok) {
    failed++;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}
const eq = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} != ${JSON.stringify(b)}`);

const LIST = new Set(["crane", "slate", "audio", "world", "words", "adieu", "crate"]);
const inList = (w) => LIST.has(w);

/* ---- messages from a guest ---- */

eq("hello", cleanGuestMessage({ type: "hello", v: 1 }), { type: "hello", v: 1 });
eq("hello without v", cleanGuestMessage({ type: "hello" }), { type: "hello", v: -1 });
eq("input", cleanGuestMessage({ type: "input", r: 3, guess: "Crane" }), { type: "input", r: 3, guess: "crane" });
eq("input bad round", cleanGuestMessage({ type: "input", r: -2, guess: "crane" }), { type: "input", r: -1, guess: "crane" });
check("input needs a guess", cleanGuestMessage({ type: "input", r: 1 }) === null);
check("input with digits", cleanGuestMessage({ type: "input", r: 1, guess: "cr4ne" }) === null);
check("input with spaces", cleanGuestMessage({ type: "input", r: 1, guess: "cr ne" }) === null);
check("input too long", cleanGuestMessage({ type: "input", r: 1, guess: "a".repeat(15) }) === null);
check("input huge", cleanGuestMessage({ type: "input", r: 1, guess: "a".repeat(1e6) }) === null);
check("input not a string", cleanGuestMessage({ type: "input", r: 1, guess: ["crane"] }) === null);
check("input accents", cleanGuestMessage({ type: "input", r: 1, guess: "crané" }) === null);
eq("giveup", cleanGuestMessage({ type: "giveup", r: 2 }), { type: "giveup", r: 2 });
eq("ping", cleanGuestMessage({ type: "ping", junk: 1 }), { type: "ping" });
eq("bye", cleanGuestMessage({ type: "bye" }), { type: "bye" });
for (const bad of [null, undefined, 5, "hello", [], {}, { type: 3 }, { type: "nope" }, { type: "state" }, { type: "reject" }]) {
  check(`ignored ${JSON.stringify(bad)}`, cleanGuestMessage(bad) === null);
}
// A prototype key is not a type.
check("__proto__ type", cleanGuestMessage(JSON.parse('{"type":"__proto__"}')) === null);

eq("name", cleanName("  Ann\u0000  Lee "), "Ann Lee");
eq("name too long", cleanName("x".repeat(40)).length, 20);
eq("name fallback", cleanName("\u0007\u0008", "Player 2"), "Player 2");
eq("name not a string", cleanName({ a: 1 }, "x"), "[object Object]".slice(0, 20));
eq("sid", cleanSid("abcdEFGH1234"), "abcdEFGH1234");
eq("sid bad", cleanSid("short"), "");
eq("sid injection", cleanSid("<script>alert(1)</script>"), "");
eq("guess", cleanGuess("  HELLO "), "hello");
eq("guess empty", cleanGuess(""), "");

eq("reject", cleanReject({ type: "reject", r: 2, reason: "length" }), { r: 2, reason: "length" });
check("reject reason", cleanReject({ type: "reject", r: 2, reason: "<b>" }) === null);

/* ---- the host's boards ---- */

const race = createRace("crane", 3, 6, 1000);
eq("race size", [race.length, race.tries, race.boards.length], [5, 6, 3]);

eq("wrong length", playGuess(race, 1, "cran", 10, inList), { ok: false, reason: "length" });
eq("not in list", playGuess(race, 1, "zzzzz", 10, inList), { ok: false, reason: "not_in_list" });
eq("rejected guesses cost nothing", race.boards[1].rows.length, 0);
eq("no such seat", playGuess(race, 9, "crane", 10, inList), { ok: false, reason: "over" });

eq("a guess", playGuess(race, 1, "slate", 20, inList), { ok: true });
eq("marks", race.boards[1].rows[0].marks, rules.evaluate("slate", "crane"));
check("not over yet", !race.boards[1].over);

// The answer itself may always be guessed, even if the list lacks it.
const odd = createRace("zzzzz", 2, 6, 0);
eq("answer outside the list", playGuess(odd, 0, "zzzzz", 5, inList), { ok: true });
check("and it solves", odd.boards[0].solved && odd.boards[0].over);

eq("solving", playGuess(race, 1, "crane", 30, inList), { ok: true });
check("solved", race.boards[1].solved && race.boards[1].over);
eq("solved at", race.boards[1].endedAt, 30);
eq("no guess after solving", playGuess(race, 1, "slate", 40, inList), { ok: false, reason: "over" });
eq("rows stay", race.boards[1].rows.length, 2);

// Running out of tries.
const lose = createRace("crane", 2, 3, 0);
playGuess(lose, 0, "slate", 1, inList);
playGuess(lose, 0, "audio", 2, inList);
check("two of three is not over", !lose.boards[0].over);
playGuess(lose, 0, "world", 3, inList);
check("three of three is lost", lose.boards[0].over && !lose.boards[0].solved && !lose.boards[0].gaveUp);
eq("no guess after losing", playGuess(lose, 0, "words", 4, inList), { ok: false, reason: "over" });

// Giving up.
check("give up", giveUp(race, 2, 50) && race.boards[2].over && race.boards[2].gaveUp);
check("give up twice", giveUp(race, 2, 60) === false);
check("give up after solving", giveUp(race, 1, 60) === false);
check("give up unknown seat", giveUp(race, 7, 60) === false);

// The race is over when nobody still playing remains.
const r2 = createRace("crane", 3, 6, 0);
check("all playing", !raceOver(r2, [true, true, true]));
giveUp(r2, 0, 1);
giveUp(r2, 1, 1);
check("one left", !raceOver(r2, [true, true, true]));
check("the last one has gone", raceOver(r2, [true, true, false]));
endAll(r2, 9);
check("endAll", r2.boards.every((b) => b.over) && r2.boards[2].gaveUp && r2.boards[2].endedAt === 9);
eq("endAll keeps earlier ends", r2.boards[0].endedAt, 1);

/* ---- what a snapshot shows ---- */

const seats = [
  { name: "Host", connected: true },
  { name: "Ann", connected: true },
  { name: "Bo", connected: false },
];
const plan = { length: 5, tries: 6 };
const live = createRace("crane", 3, 6, 0);
playGuess(live, 0, "slate", 5, inList);
playGuess(live, 1, "audio", 6, inList);
playGuess(live, 1, "world", 7, inList);

const lobby = buildSnapshot({ phase: "lobby", r: 0, t: 1, seats, race: null, plan }, 1);
eq("lobby size", [lobby.length, lobby.tries], [5, 6]);
check("lobby has no rows", lobby.seats.every((s) => s.rows.length === 0));
check("lobby has no answer", !("secret" in lobby) && lobby.answer === undefined);

const base = { phase: "game", r: 1, t: 123, seats, race: live, plan };
const forHost = buildSnapshot(base, 0);
const forAnn = buildSnapshot(base, 1);
const text = JSON.stringify(forAnn);
check("no answer on the wire", !text.includes("crane") && forAnn.answer === undefined);
check("no answer in the host's own", !JSON.stringify(forHost).includes("crane"));
eq("your letters", forAnn.seats[1].rows.map((r) => r.guess), ["audio", "world"]);
check("others' letters are not sent", forAnn.seats[0].rows.every((r) => !("guess" in r)));
check("others' marks are", forAnn.seats[0].rows[0].marks.length === 5);
check("another's letters are not in the text", !JSON.stringify(forAnn.seats[0]).includes("slate"));
check("host sees only marks of guests", forHost.seats[1].rows.every((r) => !("guess" in r)) && forHost.seats[0].rows[0].guess === "slate");
check("no points while playing", forAnn.seats.every((s) => !("points" in s)));
eq("you", [forHost.you, forAnn.you], [0, 1]);
eq("connected flag", forAnn.seats.map((s) => s.connected), [true, true, false]);

// Over: the answer and every letter.
endAll(live, 99);
const done = buildSnapshot({ ...base, phase: "over" }, 1);
eq("answer at the end", done.answer, "crane");
check("letters at the end", done.seats[0].rows[0].guess === "slate");
check("points at the end", done.seats.every((s) => Number.isInteger(s.points)));

// What the page does with it.
const clean = cleanSnapshot(JSON.parse(JSON.stringify(forAnn)));
check("a real snapshot is accepted", clean !== null);
eq("cleaned shape", [clean.phase, clean.r, clean.you, clean.length, clean.tries, clean.seats.length], ["game", 1, 1, 5, 6, 3]);
check("cleaned keeps own letters", clean.seats[1].rows[1].guess === "world");
check("cleaned keeps others hidden", clean.seats[0].rows[0].guess === null);
eq("cleaned answer", cleanSnapshot(JSON.parse(JSON.stringify(done))).answer, "crane");
check("no answer unless over", cleanSnapshot({ ...JSON.parse(JSON.stringify(forAnn)), answer: "crane" }).answer === null);
check("lobby is accepted", cleanSnapshot(JSON.parse(JSON.stringify(lobby))) !== null);

/* ---- hostile snapshots ---- */

const good = () => JSON.parse(JSON.stringify(forAnn));
const mut = (fn) => {
  const m = good();
  fn(m);
  return cleanSnapshot(m);
};
check("not a state", cleanSnapshot({ ...good(), type: "x" }) === null);
check("null", cleanSnapshot(null) === null);
check("bad phase", mut((m) => (m.phase = "nope")) === null);
check("length 0", mut((m) => (m.length = 0)) === null);
check("length 99", mut((m) => (m.length = 99)) === null);
check("length string", mut((m) => (m.length = "5")) === null);
check("tries 0", mut((m) => (m.tries = 0)) === null);
check("tries 500", mut((m) => (m.tries = 500)) === null);
check("no seats", mut((m) => (m.seats = [])) === null);
check("five seats", mut((m) => (m.seats = [1, 2, 3, 4, 5].map(() => ({ rows: [] })))) === null);
check("seats not array", mut((m) => (m.seats = "x")) === null);
check("rows over tries", mut((m) => (m.seats[0].rows = Array.from({ length: 7 }, () => ({ marks: Array(5).fill("absent") })))) === null);
check("short marks", mut((m) => (m.seats[0].rows[0].marks = ["absent"])) === null);
check("unknown mark", mut((m) => (m.seats[0].rows[0].marks[0] = "<img>")) === null);
check("letters of the wrong length", mut((m) => (m.seats[1].rows[0].guess = "abc")) === null);
check("markup in letters", mut((m) => (m.seats[1].rows[0].guess = "<b>ab>")) === null);
check("rows not array", mut((m) => (m.seats[0].rows = {})) === null);
check("name is clamped", mut((m) => (m.seats[0].name = "y".repeat(500))).seats[0].name.length === 20);
check("name controls", mut((m) => (m.seats[0].name = "a\u0000b")).seats[0].name === "ab");
check("you out of range", mut((m) => (m.you = 9)).you === 0);
check("round out of range", mut((m) => (m.r = -4)).r === 0);

/* ---- standings ---- */

const seatsOver = (rows) => rows.map((r, index) => ({ index, rows: Array(r.guesses).fill({}), ...r }));
const board = seatsOver([
  { name: "A", solved: false, guesses: 6, points: 80, ms: 100 },
  { name: "B", solved: true, guesses: 4, points: 500, ms: 9000 },
  { name: "C", solved: true, guesses: 3, points: 700, ms: 20000 },
  { name: "D", solved: true, guesses: 3, points: 700, ms: 15000 },
]);
const order = standings(board).map((s) => s.name);
eq("standings", order, ["D", "C", "B", "A"]);
eq("places", places(standings(board)), [1, 2, 3, 4]);

const tie = seatsOver([
  { name: "A", solved: false, guesses: 2, points: 50, ms: 1 },
  { name: "B", solved: false, guesses: 2, points: 50, ms: 1 },
  { name: "C", solved: false, guesses: 1, points: 10, ms: 1 },
]);
eq("unsolved by points", standings(tie).map((s) => s.name), ["A", "B", "C"]);
eq("unsolved ties share a place", places(standings(tie)), [1, 1, 3]);
eq("solved beats unsolved", standings(seatsOver([
  { name: "A", solved: false, guesses: 6, points: 9999 },
  { name: "B", solved: true, guesses: 6, points: 1, ms: 5 },
])).map((s) => s.name), ["B", "A"]);

/* ---- a ranked race: progress, never letters ---- */

const MARK_ROW = (s) => [...s].map((c) => ({ g: "correct", y: "present", x: "absent" })[c]);
const prog = (rows, extra = {}) => ({ type: "progress", r: 1, marks: rows.map(MARK_ROW), status: "playing", points: 40, ...extra });

eq("progress message", cleanGuestMessage(prog(["xyxgx"])), prog(["xyxgx"]));
eq("progress bad round", cleanGuestMessage({ ...prog(["xxxxx"]), r: -3 }).r, -1);
eq("progress points clamped to an int", cleanGuestMessage({ ...prog(["xxxxx"]), points: 1.5 }).points, 0);
check("progress needs marks", cleanGuestMessage({ type: "progress", r: 1, status: "playing" }) === null);
check("progress with letters is no marks", cleanGuestMessage({ ...prog(["xxxxx"]), marks: [["c", "r", "a", "n", "e"]] }) === null);
check("progress with a word", cleanGuestMessage({ ...prog(["xxxxx"]), marks: ["crane"] }) === null);
check("progress status unknown", cleanGuestMessage({ ...prog(["xxxxx"]), status: "won" }) === null);
check("progress too many rows", cleanGuestMessage({ ...prog(["xxxxx"]), marks: Array.from({ length: 65 }, () => MARK_ROW("xxxxx")) }) === null);
check("progress a row too wide", cleanGuestMessage({ ...prog(["xxxxx"]), marks: [Array(15).fill("absent")] }) === null);
check("progress extra fields are dropped", !("guess" in cleanGuestMessage({ ...prog(["xxxxx"]), guess: "crane", answer: "crane" })));

const ranked = () => createRankedRace(3, 5, 6, randomUUID(), 1000);
const rr = ranked();
check("no word on a ranked race", rr.secret === null && rr.ranked === true && rr.boards.length === 3);
check("progress is taken", applyProgress(rr, 1, cleanGuestMessage(prog(["xyxgx"])), 5000) && rr.boards[1].rows.length === 1);
check("a row has marks and no letters", rr.boards[1].rows.every((x) => !("guess" in x) && x.marks.length === 5));
check("the same again changes nothing", !applyProgress(rr, 1, cleanGuestMessage(prog(["xyxgx"])), 6000));
check("rows never shrink", !applyProgress(rr, 1, cleanGuestMessage(prog([])), 6000) && rr.boards[1].rows.length === 1);
check("a row shown never changes", !applyProgress(rr, 1, cleanGuestMessage(prog(["xxxxx", "yyyyy"])), 6000) && rr.boards[1].rows.length === 1);
check("a wrong width is refused", !applyProgress(rr, 1, cleanGuestMessage(prog(["xyxgx", "xxxx"])), 6000));
check("more rows than tries is refused", !applyProgress(rr, 1, cleanGuestMessage(prog(Array(7).fill("xyxgx"))), 6000));
check("no such seat", !applyProgress(rr, 9, cleanGuestMessage(prog(["xyxgx"])), 6000));
check("progress is not for an unranked race", !applyProgress(createRace("crane", 2, 6, 0), 0, cleanGuestMessage(prog(["xyxgx"])), 6000));
check("still playing", !rr.boards[1].over && !rr.boards[1].solved);

// A claimed status is not believed; the marks decide.
const claimsWin = ranked();
check("claiming solved with no green row", applyProgress(claimsWin, 0, cleanGuestMessage(prog(["xyxgx"], { status: "solved" })), 1) && !claimsWin.boards[0].solved && !claimsWin.boards[0].over);
check("claiming lost early", applyProgress(claimsWin, 0, cleanGuestMessage(prog(["xyxgx", "xxxxx"], { status: "lost" })), 2) && !claimsWin.boards[0].over);
check("an all green last row is solved, at the host's time", applyProgress(claimsWin, 0, cleanGuestMessage(prog(["xyxgx", "xxxxx", "ggggg"], { status: "playing", points: 400 })), 7000));
check("solved and over", claimsWin.boards[0].solved && claimsWin.boards[0].over && claimsWin.boards[0].endedAt === 7000 && !claimsWin.boards[0].gaveUp);
check("nothing after solving", !applyProgress(claimsWin, 0, cleanGuestMessage(prog(["xyxgx", "xxxxx", "ggggg", "xxxxx"])), 9000));
check("a green row before the last is refused", !applyProgress(ranked(), 0, cleanGuestMessage(prog(["ggggg", "xxxxx"])), 1));
eq("points are kept", claimsWin.boards[0].points, 400);
const rich = ranked();
applyProgress(rich, 0, cleanGuestMessage(prog(["xxxxx"], { points: 999999 })), 1);
eq("points are clamped to the best score", rich.boards[0].points, rules.bestScore(5, 6));

const spent = ranked();
check("six rows is lost", applyProgress(spent, 2, cleanGuestMessage(prog(Array(6).fill("xyxxx"), { status: "lost" })), 3000) && spent.boards[2].over && !spent.boards[2].solved && !spent.boards[2].gaveUp);
const quit = ranked();
check("giving up", applyProgress(quit, 0, cleanGuestMessage(prog(["xyxxx"], { status: "gaveup" })), 4000) && quit.boards[0].over && quit.boards[0].gaveUp);
check("giving up on the last row is lost", (() => {
  const t = ranked();
  applyProgress(t, 0, cleanGuestMessage(prog(Array(6).fill("xyxxx"), { status: "gaveup" })), 1);
  return t.boards[0].over && !t.boards[0].gaveUp;
})());
check("raceOver with ranked boards", !raceOver(rr, [true, true, true]) && raceOver(spent, [false, false, true]));
check("a late joiner gets a board", addBoard(rr) === 3 && rr.boards.length === 4 && !rr.boards[3].over);
{
  const done = ranked();
  done.boards.forEach((b, i) => applyProgress(done, i, cleanGuestMessage(prog(["ggggg"])), 10 + i));
  check("a ranked race ends when every board has", raceOver(done, [true, true, true]));
}

// What this device sends about its own round: marks, never letters.
const ownRows = [
  { guess: "slate", marks: rules.evaluate("slate", "crane") },
  { guess: "crane", marks: rules.evaluate("crane", "crane") },
];
const sent = buildProgress({ r: 4, rows: ownRows, solved: true, lost: false, gaveUp: false, points: 120 });
const sentText = JSON.stringify(sent);
check("progress carries no letters", !sentText.includes("slate") && !sentText.includes("crane") && !("guess" in sent) && !("answer" in sent));
eq("progress status", sent.status, "solved");
eq("progress is accepted back", cleanGuestMessage(sent) !== null, true);
eq("progress while playing", buildProgress({ r: 1, rows: [], solved: false, lost: false, gaveUp: false, points: 0 }).status, "playing");
eq("progress when given up", buildProgress({ r: 1, rows: ownRows.slice(0, 1), solved: false, lost: true, gaveUp: true, points: 0 }).status, "gaveup");
eq("progress when lost", buildProgress({ r: 1, rows: ownRows.slice(0, 1), solved: false, lost: true, gaveUp: false, points: 0 }).status, "lost");

// Snapshots of a ranked race: marks only, for everyone, the player included.
const raceId = randomUUID();
const live2 = createRankedRace(3, 5, 6, raceId, 0);
applyProgress(live2, 0, cleanGuestMessage(prog(["xyxgx", "ggxgg"])), 5);
applyProgress(live2, 1, cleanGuestMessage(prog(["xxxxx"])), 6);
for (const you of [0, 1, 2]) {
  const m = buildSnapshot({ phase: "game", r: 1, t: 9, seats, race: live2, plan }, you);
  const t2 = JSON.stringify(m);
  check(`ranked snapshot ${you} has no letters`, !t2.includes('"guess"') && m.answer === undefined && !("secret" in m));
  check(`ranked snapshot ${you} says what it is`, m.ranked === true && m.raceId === raceId);
  check(`ranked snapshot ${you} has no points yet`, m.seats.every((x) => !("points" in x)));
}
const rankedDone = buildSnapshot({ phase: "over", r: 1, t: 9, seats, race: live2, plan }, 1);
check("a ranked race over still has no letters or word", !JSON.stringify(rankedDone).includes('"guess"') && rankedDone.answer === undefined);
check("ranked points at the end", rankedDone.seats.every((x) => Number.isInteger(x.points)));
const cleanRanked = cleanSnapshot(JSON.parse(JSON.stringify(rankedDone)));
check("a ranked snapshot is accepted", cleanRanked && cleanRanked.ranked === true && cleanRanked.raceId === raceId && cleanRanked.answer === null);
check("another's marks are drawn", cleanRanked.seats[0].rows[1].marks.length === 5 && cleanRanked.seats[0].rows[0].guess === null);
{
  // A host that sends letters or a word in a ranked race is not believed on them.
  const bad = JSON.parse(JSON.stringify(rankedDone));
  bad.seats[0].rows[0].guess = "crane";
  bad.answer = "crane";
  const c = cleanSnapshot(bad);
  check("letters in a ranked snapshot are dropped", c.seats[0].rows[0].guess === null && c.answer === null);
  check("a bad race id is dropped", cleanSnapshot({ ...JSON.parse(JSON.stringify(rankedDone)), raceId: "../x" }).raceId === null);
  check("a lobby is neither", cleanSnapshot(JSON.parse(JSON.stringify(lobby))).ranked === null);
}

// Unranked, as before: the word and letters arrive once the race is over, and
// the snapshot says it is unranked.
check("an unranked snapshot says so", forAnn.ranked === false && forAnn.raceId === undefined);
check("and the page reads it", cleanSnapshot(JSON.parse(JSON.stringify(forAnn))).ranked === false);
check("an unranked race has no race id", cleanSnapshot({ ...JSON.parse(JSON.stringify(forAnn)), raceId: raceId }).raceId === null);
check("unranked: nothing early on the wire", !JSON.stringify(forAnn).includes("crane") && !JSON.stringify(forHost).includes("crane"));
eq("the lobby is undecided", [lobby.ranked, cleanSnapshot(JSON.parse(JSON.stringify(lobby))).ranked], [null, null]);
check("the window matches the server's", RACE_FRESH_MS === 10 * 60 * 1000 && MAX_PLAYERS === 4);

/* ---- the server side of a ranked race ---- */

const { planJoin, holdsSeat, RACE_MAX_PLAYERS, RACE_FRESH_MS: SERVER_FRESH_MS } = await import(pathToFileURL(join(SITE, "api", "_lib", "race.js")).href);
check("client and server agree on the size and window", RACE_MAX_PLAYERS === MAX_PLAYERS && SERVER_FRESH_MS === RACE_FRESH_MS);

const NOW = Date.parse("2026-12-13T12:00:00Z");
const row = (n, ago = 1000, extra = {}) => ({
  id: `id-${n}`,
  client_key: `key-${n}`,
  answer: "crane",
  length: 5,
  max_guesses: 6,
  created_at: new Date(NOW - ago).toISOString(),
  ...extra,
});
const refused = (fn) => {
  try {
    fn();
    return null;
  } catch (err) {
    return [err.status, err.code];
  }
};

eq("a race that does not exist", refused(() => planJoin([], "key-9", NOW)), [404, "no_race"]);
eq("a guest gets the host's answer, length and tries", planJoin([row(0)], "key-9", NOW), { answer: "crane", length: 5, max_guesses: 6 });
eq("the same client gets its round back", planJoin([row(0), row(1)], "key-1", NOW).existing.id, "id-1");
eq("the host asking again too", planJoin([row(0), row(1)], "key-0", NOW).existing.id, "id-0");
eq("three guests make four", planJoin([row(0), row(1), row(2)], "key-9", NOW).answer, "crane");
eq("a fifth is turned away", refused(() => planJoin([row(0), row(1), row(2), row(3)], "key-9", NOW)), [409, "race_full"]);
eq("a player in a full race is not", planJoin([row(0), row(1), row(2), row(3)], "key-3", NOW).existing.id, "id-3");
eq("ten minutes, to the second", planJoin([row(0, RACE_FRESH_MS)], "key-9", NOW).answer, "crane");
eq("past ten minutes", refused(() => planJoin([row(0, RACE_FRESH_MS + 1)], "key-9", NOW)), [410, "race_over"]);
eq("a reload after ten minutes still gets its round", planJoin([row(0, RACE_FRESH_MS + 5000), row(1)], "key-1", NOW).existing.id, "id-1");
eq("the window runs from the host's round", planJoin([row(0, 60000), row(1, 20 * 60000)], "key-9", NOW).answer, "crane");
check("seats: the first four hold them", holdsSeat([row(0), row(1), row(2), row(3), row(4)], "id-3") && !holdsSeat([row(0), row(1), row(2), row(3), row(4)], "id-4"));
check("seats: a race of two", holdsSeat([row(0), row(1)], "id-1"));
check("seats: not in the race", !holdsSeat([row(0)], "id-7"));

// An in-memory stand in for Supabase: the one table, the one function.
const db = [];
const startCalls = [];
let migrated = true;
let afterStart = null;
let clock = Date.now();

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const path = u.pathname.replace("/rest/v1/", "");
  const q = (name) => u.searchParams.get(name)?.replace(/^(eq|is)\./, "");
  const reply = (data, status = 200) => new Response(data === null ? "" : JSON.stringify(data), { status });
  const method = init.method ?? "GET";

  if (path === "rpc/wordle_prune") return reply(null);
  if (path === "rpc/wordle_start_round") {
    const a = JSON.parse(init.body);
    startCalls.push(a);
    // Before migration 004 the function has no p_race_id.
    if (!migrated && "p_race_id" in a) return reply({ message: "Could not find the function" }, 404);
    // As the SQL does: other live rounds end, or go if they had no guess.
    for (let i = db.length - 1; i >= 0; i--) {
      const r = db[i];
      if (r.client_key !== a.p_client_key || r.solved || r.lost) continue;
      if (r.guesses.length) Object.assign(r, { lost: true, gave_up: true, score: 0, version: r.version + 1 });
      else db.splice(i, 1);
    }
    const made = {
      id: randomUUID(), client_key: a.p_client_key, answer: a.p_answer, length: a.p_length, hard_mode: a.p_hard_mode,
      guesses: [], solved: false, lost: false, gave_up: false, score: 0, submitted: false,
      created_at: new Date((clock += 10)).toISOString(), finished_at: null, version: 0, guess_times: [], flag: null,
      max_guesses: a.p_max_guesses, race_id: a.p_race_id ?? null,
    };
    db.push(made);
    afterStart?.(made);
    return reply([made]);
  }
  assert(path === "wordle_rounds", `unexpected request ${path}`);
  if (!migrated && u.searchParams.has("race_id")) return reply({ message: "column wordle_rounds.race_id does not exist" }, 400);

  if (method === "DELETE") {
    const at = db.findIndex((r) => r.id === q("id"));
    if (at >= 0) db.splice(at, 1);
    return reply(null);
  }
  if (method === "PATCH") {
    const hit = db.filter((r) => r.id === q("id") && String(r.version) === q("version"));
    hit.forEach((r) => Object.assign(r, JSON.parse(init.body)));
    return reply(hit);
  }
  let hit = db.filter((r) => (q("race_id") ? r.race_id === q("race_id") : true) && (q("id") ? r.id === q("id") : true) && (q("client_key") ? r.client_key === q("client_key") : true));
  hit = hit.slice().sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : 1));
  return reply(hit.slice(0, Number(q("limit")) || 100));
};

import assert from "node:assert/strict";
const newRound = (await import(pathToFileURL(join(SITE, "api", "round", "new.js")).href)).default;
const guessRound = (await import(pathToFileURL(join(SITE, "api", "round", "guess.js")).href)).default;
const stateRound = (await import(pathToFileURL(join(SITE, "api", "round", "state.js")).href)).default;

async function call(handler, body) {
  const out = { status: 200 };
  const res = {
    headersSent: false,
    setHeader() {},
    status(code) {
      out.status = code;
      return this;
    },
    json(data) {
      out.body = data;
      this.headersSent = true;
      return this;
    },
  };
  const quiet = console.error;
  console.error = () => {};
  try {
    await handler({ method: "POST", body }, res);
  } finally {
    console.error = quiet;
  }
  return out;
}

const key = (n) => `client-key-number-${n}-xxxxxxxx`;
const start = (n, extra = {}) => call(newRound, { client_key: key(n), ...extra });
const wordsByLength = rules.indexWords(JSON.parse(readFileSync(join(SITE, "wordlist.json"), "utf8")));
const fivers = wordsByLength.get(5).answers;

{
  const solo = await start(0, { length: 5 });
  check("a solo round is as it was", solo.status === 200 && solo.body.round_id && solo.body.race_id === undefined && solo.body.answer === undefined);
  check("and sends no race id to the database", !("p_race_id" in startCalls.at(-1)) && Object.keys(startCalls.at(-1)).length === 5);
  eq("a solo round in hard mode", (await start(0, { length: 5, hard_mode: true })).body.hard_mode, true);
}

let rid;
let theAnswer;
{
  const host = await start(1, { race: true, length: 5, hard_mode: true });
  check("a host opens a race", host.status === 200 && /^[0-9a-f-]{36}$/.test(host.body.race_id ?? ""));
  rid = host.body.race_id;
  const hostRow = db.find((r) => r.id === host.body.round_id);
  theAnswer = hostRow.answer;
  check("a race round is ranked, and never hard mode", hostRow.hard_mode === false && host.body.hard_mode === false && hostRow.race_id === rid);
  check("the host is not told the word", host.body.answer === undefined && !JSON.stringify(host.body).includes(`"${theAnswer}"`));
  check("the race has the round's own length and tries", host.body.length === 5 && host.body.max_guesses === hostRow.max_guesses);
}

{
  const g = await start(2, { race_id: rid });
  check("a guest joins", g.status === 200 && g.body.race_id === rid && g.body.round_id);
  const gRow = db.find((r) => r.id === g.body.round_id);
  check("on the host's word, length and tries", gRow.answer === theAnswer && gRow.length === 5 && gRow.max_guesses === db.find((r) => r.client_key === key(1)).max_guesses);
  check("in a round of its own", gRow.client_key === key(2) && gRow.race_id === rid && gRow.hard_mode === false);
  check("and is never told the word", g.body.answer === undefined && !JSON.stringify(g.body).includes(theAnswer));
  const again = await start(2, { race_id: rid });
  check("asking again is the same round, not a second seat", again.status === 200 && again.body.round_id === g.body.round_id && db.filter((r) => r.race_id === rid).length === 2);
}

{
  // The guest plays: through the ordinary guess call, which gives marks and not the word.
  const gRow = db.find((r) => r.client_key === key(2));
  const other = fivers.find((w) => w !== theAnswer);
  const a = await call(guessRound, { round_id: gRow.id, client_key: key(2), guess: other });
  check("a guest guesses like in any ranked round", a.status === 200 && a.body.rows.length === 1 && a.body.rows[0].guess === other);
  check("and the reply has marks but not the word", a.body.answer === undefined && !JSON.stringify(a.body).includes(theAnswer) && a.body.leaderboard_ok === undefined);
  const peek = await call(stateRound, { round_id: gRow.id, client_key: key(1) });
  eq("another player cannot read it", peek.status, 404);
  const reload = await start(2, { race_id: rid });
  check("a reload gets the round back with its guesses", reload.body.rows.length === 1 && reload.body.answer === undefined);
  const win = await call(guessRound, { round_id: gRow.id, client_key: key(2), guess: theAnswer });
  check("solving ends it, and only then is the word shown", win.body.solved === true && win.body.answer === theAnswer && win.body.score > 0);
  const late = await start(2, { race_id: rid });
  check("a reload after the end shows the word to its owner", late.body.solved === true && late.body.answer === theAnswer);
}

{
  eq("a third", (await start(3, { race_id: rid })).status, 200);
  eq("a fourth", (await start(4, { race_id: rid })).status, 200);
  const full = await start(5, { race_id: rid });
  check("a fifth is turned away", full.status === 409 && full.body.error === "race_full" && db.filter((r) => r.race_id === rid).length === 4);
  eq("a player already in is not", (await start(3, { race_id: rid })).status, 200);
}

{
  eq("a bad race id", (await start(6, { race_id: "nope" })).body.error, "bad_race_id");
  eq("a race that is not there", (await start(6, { race_id: randomUUID() })).body.error, "no_race");
  eq("a host and a guest at once", (await start(6, { race_id: rid, race: true })).body.error, "bad_race");
  eq("race must be true or false", (await start(6, { race: "yes" })).body.error, "bad_race");
  eq("race: false is solo", (await start(6, { race: false, length: 5 })).body.race_id, undefined);
}

{
  const h = await start(7, { race: true, length: 5 });
  const hostRow = db.find((r) => r.id === h.body.round_id);
  hostRow.created_at = new Date(clock - RACE_FRESH_MS - 60000).toISOString();
  const lateGuest = await start(8, { race_id: h.body.race_id });
  check("a race can only be joined for ten minutes", lateGuest.status === 410 && lateGuest.body.error === "race_over");
  check("and nothing was started for the latecomer", !db.some((r) => r.client_key === key(8)));
}

{
  // Two guests got past the check at once: the one that is not in the first
  // four takes its round back.
  const h = await start(10, { race: true, length: 5 });
  await start(11, { race_id: h.body.race_id });
  await start(12, { race_id: h.body.race_id });
  afterStart = (made) => {
    afterStart = null;
    // Another guest's round, made a moment before this one.
    db.push({ ...made, id: "aaaa-earlier", client_key: key(99), created_at: new Date(Date.parse(made.created_at) - 5).toISOString() });
  };
  const loser = await start(13, { race_id: h.body.race_id });
  check("the guest that lost the race for the last seat is refused", loser.status === 409 && loser.body.error === "race_full");
  check("and its round is gone", !db.some((r) => r.client_key === key(13)));
  check("while the other keeps its seat", db.some((r) => r.client_key === key(99)));
}

{
  // Joining a round ends the player's other live round, as starting any does.
  const solo = await start(20, { length: 5 });
  await call(guessRound, { round_id: solo.body.round_id, client_key: key(20), guess: fivers.find((w) => w !== db.find((r) => r.id === solo.body.round_id).answer) });
  const h = await start(21, { race: true, length: 5 });
  await start(20, { race_id: h.body.race_id });
  check("racing ends a solo round that has a guess, as a loss", db.find((r) => r.id === solo.body.round_id).lost === true);
}

{
  // Before migration 004: solo works, a race is refused so the page falls back.
  migrated = false;
  const solo = await start(30, { length: 5 });
  eq("a solo round before the migration", solo.status, 200);
  const host = await start(31, { race: true, length: 5 });
  check("a race before the migration is an error, not a round", host.status >= 400 && host.body.round_id === undefined);
  check("and so is joining one", (await start(32, { race_id: randomUUID() })).status >= 400);
  migrated = true;
}

if (failed) {
  console.error(`test-race: ${failed} of ${count} checks failed`);
  process.exit(1);
}
console.log(`test-race: ${count} checks passed`);

// Reopening an online match after a reload.
{
  const { parseOnlineMatch, MATCH_KEEP_MS } = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "..", "main-site", "js", "racecore.js")).href);
  const isCode = (c) => /^[A-Z0-9]{6}$/.test(c);
  const now = 1_000_000_000;
  const stored = (o) => JSON.stringify({ role: "host", code: "ABC234", size: 2, players: [], settings: {}, at: now - 1000, ...o });
  let n = 0;
  const ok = (cond, what) => { if (!cond) { console.error("FAIL:", what); process.exit(1); } n++; };
  ok(parseOnlineMatch(stored({}), now, isCode)?.code === "ABC234", "fresh match read back");
  ok(parseOnlineMatch(stored({ role: "guest" }), now, isCode)?.role === "guest", "guest read back");
  ok(parseOnlineMatch(stored({ at: now - MATCH_KEEP_MS - 1 }), now, isCode) === null, "stale match dropped");
  ok(parseOnlineMatch(stored({ at: now + 5000 }), now, isCode) === null, "future timestamp dropped");
  ok(parseOnlineMatch(stored({ role: "x" }), now, isCode) === null, "bad role dropped");
  ok(parseOnlineMatch(stored({ code: "no" }), now, isCode) === null, "bad code dropped");
  ok(parseOnlineMatch("{oops", now, isCode) === null && parseOnlineMatch(null, now, isCode) === null, "unreadable dropped");
  console.log(`test-race: ${n} online match resume checks passed`);
}
