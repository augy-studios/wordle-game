#!/usr/bin/env node
// Tests the rules of a network race (main-site/js/racecore.js) with no page
// and no network: the checks every message goes through, the host's boards,
// and, above all, what a snapshot shows. Run: node scripts/test-race.mjs

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

const JS = join(dirname(fileURLToPath(import.meta.url)), "..", "main-site", "js");
const core = await import(pathToFileURL(join(JS, "racecore.js")).href);
const rules = await import(pathToFileURL(join(JS, "rules.js")).href);
const {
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

if (failed) {
  console.error(`test-race: ${failed} of ${count} checks failed`);
  process.exit(1);
}
console.log(`test-race: ${count} checks passed`);
