// POST /api/round/new  { client_key, length?, hard_mode? }
// Starts a ranked round. The answer stays in wordle_rounds; the reply has
// only the length and the empty board.
//
// Starting a round ends this player's other live rounds: one with a guess
// in it becomes a loss, one without is deleted. That is what makes leaving
// a round count, whichever client it was left in.
//
// Network races (js/race.js) use two more shapes of the same call:
//
//   { client_key, length?, race: true }
//     -> the round, plus race_id
//     The host opens a race: an ordinary ranked round (never hard mode), plus
//     the id its guests join by.
//   { client_key, race_id }
//     -> the round, plus race_id
//     A guest takes a round of its own in that race, on the host's answer,
//     length and tries. The answer is NOT in the reply: nobody learns it
//     before their own round is over. Asking again gives the same round
//     back. See _lib/race.js for who may join.

import { randomInt, randomUUID } from "node:crypto";
import { clientKey, endpoint, HttpError } from "../_lib/http.js";
import { checkLength, pickAnswer, triesFor, view } from "../_lib/game.js";
import { holdsSeat, planJoin } from "../_lib/race.js";
import { rest, rpc } from "../_lib/supabase.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A guest's own round in a race, on the host's answer, without telling it.
async function joinRace(key, value) {
  const raceId = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!UUID.test(raceId)) throw new HttpError(400, "bad_race_id");

  const rows = (await rest(`wordle_rounds?race_id=eq.${raceId}&select=*&order=created_at.asc,id.asc&limit=8`)) ?? [];
  const plan = planJoin(rows, key, Date.now());
  if (plan.existing) return { ...view(plan.existing), race_id: raceId };

  // Ends this player's other live rounds, as starting any round does.
  const [round] =
    (await rpc("wordle_start_round", {
      p_client_key: key,
      p_answer: plan.answer,
      p_length: plan.length,
      p_hard_mode: false,
      p_max_guesses: plan.max_guesses,
      p_race_id: raceId,
    })) ?? [];
  if (!round) throw new HttpError(500, "server");

  // Two guests can both have passed the check above. Whoever is not among the
  // first RACE_MAX_PLAYERS now gives the seat back.
  const after = (await rest(`wordle_rounds?race_id=eq.${raceId}&select=id&order=created_at.asc,id.asc&limit=8`)) ?? [];
  if (!holdsSeat(after, round.id)) {
    await rest(`wordle_rounds?id=eq.${round.id}`, { method: "DELETE" });
    throw new HttpError(409, "race_full", "That race is full.");
  }
  return { ...view(round), race_id: raceId };
}

export default endpoint("POST", async ({ body }) => {
  const key = clientKey(body.client_key);

  if (body.race_id !== undefined) {
    if (body.race !== undefined) throw new HttpError(400, "bad_race");
    return joinRace(key, body.race_id);
  }
  if (body.race !== undefined && typeof body.race !== "boolean") throw new HttpError(400, "bad_race");
  const raceId = body.race === true ? randomUUID() : null;

  const length = checkLength(body.length);
  // A race is not hard mode: everyone plays the same rules.
  const hardMode = raceId ? false : body.hard_mode === true;
  const answer = await pickAnswer(key, length);

  const [round] =
    (await rpc("wordle_start_round", {
      p_client_key: key,
      p_answer: answer,
      p_length: length,
      p_hard_mode: hardMode,
      p_max_guesses: triesFor(length),
      // Only sent for a race, so a solo round works even before migration 004
      // has been run.
      ...(raceId ? { p_race_id: raceId } : {}),
    })) ?? [];
  if (!round) throw new HttpError(500, "server");

  // Now and then, clear out rounds nobody ever guessed in.
  if (randomInt(50) === 0) rpc("wordle_prune", {}).catch((err) => console.warn("prune failed:", err.message));

  return { ...view(round), ...(raceId ? { race_id: raceId } : {}) };
});
