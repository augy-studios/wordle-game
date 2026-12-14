-- Online matches: a player's skill, for pairing like with like. Run after
-- 005 (the shared matchmaking queue). Safe to run again.
--
-- wordle_match_skill(client_key) is a percentile, 0 to 1 with 1 the best, of
-- this player among everyone with a submitted ranked round. A player's
-- measure is the mean of their best three submitted round scores (fewer if
-- they have fewer), so one lucky round does not decide it. Players on a
-- lower measure count below, equal ones count half, which gives 0.5 for the
-- only player. Null when this client_key has no submitted round.
--
-- Called by main-site/api/_lib/skill.js through the service role only. If
-- this is not applied the API falls back to unrated and matchmaking works.

create or replace function wordle_match_skill(p_client_key text)
returns real
language sql
stable
as $$
  with ranked as (
    select client_key, score,
      row_number() over (partition by client_key order by score desc) as n
    from wordle_rounds
    where submitted
  ),
  per as (
    select client_key, avg(score)::float8 as s
    from ranked
    where n <= 3
    group by client_key
  )
  select (
    ((select count(*) from per where per.s < me.s) + 0.5 * (select count(*) from per where per.s = me.s))
    / (select count(*) from per)
  )::real
  from (select s from per where client_key = p_client_key) me;
$$;

revoke all on function wordle_match_skill(text) from public, anon, authenticated;
grant execute on function wordle_match_skill(text) to service_role;
