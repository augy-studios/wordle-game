-- Ranked network races: two to four players on the same answer. Run after
-- 003, and before deploying the site version that starts races:
-- /api/round/new passes the new race_id when it opens or joins one.
-- Safe to run again.
--
-- race_id ties the rounds of one race together. The host's round is the
-- first row with it and holds the answer; every other row in the race is a
-- guest's own round (their own client_key) carrying a copy of that same
-- answer, length and tries, which /api/round/new never hands to a guest.
-- Rounds outside a race have none. Everything else about a race round,
-- guessing, scoring, the anti-cheat, submitting, stats, is as for any other.

alter table wordle_rounds add column if not exists race_id uuid;

-- Only race rounds, which are few: looking one up by its race.
create index if not exists wordle_rounds_race
  on wordle_rounds (race_id)
  where race_id is not null;

-- Takes the round's race, if it is in one. The signature changes, hence the
-- drops. The 5 argument version goes so that the API's calls with five named
-- arguments (a solo round, or a copy of the page from before this) resolve to
-- the one function, with p_race_id left at null.
drop function if exists wordle_start_round(text, text, int, boolean, int);
drop function if exists wordle_start_round(text, text, int, boolean, int, uuid);

create function wordle_start_round(
  p_client_key text,
  p_answer text,
  p_length int,
  p_hard_mode boolean,
  p_max_guesses int,
  p_race_id uuid default null
)
returns setof wordle_rounds
language plpgsql
volatile
as $$
begin
  -- A live round with a guess in it is a loss, so leaving a round cannot
  -- protect a streak; one without is deleted, since nothing happened in it.
  -- That holds for a round of a race too.
  update wordle_rounds
  set lost = true, gave_up = true, score = 0, finished_at = now(), version = version + 1
  where client_key = p_client_key and not solved and not lost and cardinality(guesses) > 0;

  delete from wordle_rounds
  where client_key = p_client_key and not solved and not lost and cardinality(guesses) = 0;

  return query
  insert into wordle_rounds (client_key, answer, length, hard_mode, max_guesses, race_id)
  values (p_client_key, p_answer, p_length, p_hard_mode, p_max_guesses, p_race_id)
  returning *;
end;
$$;

-- wordle_prune is left as it is. It only removes rounds with no guess that
-- are two days old, and a race is joinable for ten minutes after its host's
-- round started, so it can never take a host's round out from under a race.

revoke all on function wordle_start_round(text, text, int, boolean, int, uuid) from public, anon, authenticated;
grant execute on function wordle_start_round(text, text, int, boolean, int, uuid) to service_role;
