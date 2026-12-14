#!/usr/bin/env node
// Tests POST /api/match input checks and api/_lib/skill.js against a stub
// Supabase (no network, no database):  node scripts/test-match.mjs

import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

process.env.SUPABASE_URL = "https://db.test";
process.env.SUPABASE_SERVICE_KEY = "test-key";

const API = join(dirname(fileURLToPath(import.meta.url)), "..", "main-site", "api");
let skillReply = { ok: true, body: "0.75" };
const calls = [];
globalThis.fetch = async (url, init) => {
  const name = String(url).split("/rpc/")[1];
  const args = JSON.parse(init.body);
  calls.push({ name, args });
  if (name === "wordle_match_skill") {
    return skillReply.ok ? new Response(skillReply.body) : new Response("nope", { status: 404 });
  }
  return new Response(JSON.stringify({ status: "waiting", ticket: "t", size: args.p_size, waited_ms: 0, searching: 1 }));
};

const handler = (await import(pathToFileURL(join(API, "match.js")).href)).default;
const { skillFor } = await import(pathToFileURL(join(API, "_lib", "skill.js")).href);

let passed = 0;
const check = (ok, what) => {
  if (!ok) { console.error("FAIL:", what); process.exit(1); }
  passed++;
};
async function post(body) {
  const res = { code: 0, json: null, headers: {}, headersSent: false,
    setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; },
    json(j) { this.json = j; this.headersSent = true; } };
  await handler({ method: "POST", body }, res);
  return res;
}
const key = "abcdefghijklmnop1234";
const good = { action: "poll", client_key: key, size: 3, code: "abc234", name: " Ann <b> ", settings: { word: "5 letters", "bad key": 1, n: Infinity } };

let r = await post(good);
check(r.code === 200 && r.json.status === "waiting", "good poll");
let c = calls.at(-1);
check(c.name === "uwugames_match_poll" && c.args.p_app === "wordle" && c.args.p_size === 3, "poll args");
check(c.args.p_code === "ABC234" && c.args.p_name === "Ann b" && c.args.p_skill === 0.75, "code, name, skill");
check(JSON.stringify(c.args.p_settings) === '{"word":"5 letters"}', "settings cleaned");

for (const size of [1, 5, 2.5, "x"]) check((await post({ ...good, size })).json.error === "bad_size", `size ${size}`);
check((await post({ ...good, size: 4 })).code === 200, "size 4 allowed");
check((await post({ ...good, code: "no" })).json.error === "bad_code", "bad code");
check((await post({ ...good, client_key: "short" })).json.error === "bad_client_key", "bad key");
check((await post({ ...good, ticket: "nope" })).json.error === "bad_ticket", "bad ticket");
check((await post({ ...good, action: "x" })).json.error === "bad_action", "bad action");

const before = calls.length;
await post({ ...good, ticket: "11111111-1111-1111-1111-111111111111" });
check(calls.length === before + 1 && calls.at(-1).name === "uwugames_match_poll" && calls.at(-1).args.p_skill === null, "skill only at search start");
r = await post({ action: "cancel", client_key: key, ticket: "11111111-1111-1111-1111-111111111111" });
check(r.json.status === "cancelled" && calls.at(-1).name === "uwugames_match_cancel", "cancel");

skillReply = { ok: false };
check((await skillFor(key)) === null, "skill null when function missing");
skillReply = { ok: true, body: "null" };
check((await skillFor(key)) === null, "skill null when unrated");
skillReply = { ok: true, body: "1.4" };
check((await skillFor(key)) === 1, "skill clamped");
console.log(`test-match: ${passed} checks passed`);
