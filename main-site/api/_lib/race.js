// Who may join a network race, worked out from the rounds already in it. Kept
// apart from the database calls in round/new.js so it can be tested alone.
//
// A race is the host's round plus up to RACE_MAX_PLAYERS - 1 guests', all on
// the host's answer. A guest's round is its own row, with its own client_key,
// so it is guessed, scored, flagged and submitted like any other ranked round;
// it just never learns the answer before it is over.

import { HttpError } from "./http.js";

export const RACE_MAX_PLAYERS = 4;

// A race is joined as it starts. Past this, the host's round is just an old
// round, and a guest joining it could be handed an answer that has been seen.
export const RACE_FRESH_MS = 10 * 60 * 1000;

// `rows` are the race's rounds, oldest first: { id, client_key, answer, length,
// max_guesses, created_at }. The first is the host's.
// Returns { existing } when this client already has a round in the race (a
// reload asking again gets the same one back, whenever it asks), or
// { answer, length, max_guesses } for a new round.
export function planJoin(rows, key, now) {
  if (!rows.length) throw new HttpError(404, "no_race", "That race does not exist.");

  const mine = rows.find((row) => row.client_key === key);
  if (mine) return { existing: mine };

  const [host] = rows;
  if (now - Date.parse(host.created_at) > RACE_FRESH_MS) {
    throw new HttpError(410, "race_over", "That race started too long ago to join.");
  }
  if (rows.length >= RACE_MAX_PLAYERS) throw new HttpError(409, "race_full", "That race is full.");
  return { answer: host.answer, length: host.length, max_guesses: host.max_guesses };
}

// Whether `id` is among the first RACE_MAX_PLAYERS rows. Two guests joining at
// the same moment can both pass planJoin; the one that did not make the cut
// takes its row back out.
export function holdsSeat(rows, id) {
  return rows.slice(0, RACE_MAX_PLAYERS).some((row) => row.id === id);
}
