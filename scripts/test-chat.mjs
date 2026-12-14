#!/usr/bin/env node
// Tests the chat rules with no page and no network: the shared filter, the
// host's relay (clean, rate limit) and the kick refusal list.
//   node scripts/test-chat.mjs

import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const JS = join(dirname(fileURLToPath(import.meta.url)), "..", "main-site", "js");
const load = (f) => import(pathToFileURL(join(JS, f)).href);
const core = await load("chat-core.js");
const race = await load("racecore.js");

let passed = 0;
const check = (ok, what) => {
  if (!ok) {
    console.error("FAIL:", what);
    process.exit(1);
  }
  passed++;
};

// The filter.
check(core.cleanChat("hello there") === "hello there", "plain text kept");
check(core.cleanChat("fuuuuck you") !== "fuuuuck you" && core.cleanChat("fuuuuck you").includes("*"), "profanity masked");
check(core.cleanChat("classic assessment") === "classic assessment", "no false positive");
check(core.cleanChat("visit www.evil.com now") === "visit [link] now", "links removed");
check(core.cleanChat("   ") === null && core.cleanChat(5) === null && core.cleanChat(null) === null, "empty and non-strings dropped");
check([...core.cleanChat("x".repeat(500))].length === core.CHAT_MAX, "length capped");
check(core.cleanChat("a‮b​c") === "a b c", "control and bidi characters removed");

// The rate limit: 3 in 5 seconds per sender.
const rl = core.makeRateLimit();
check([0, 1, 2, 3].map((i) => rl.allow("a", 1000 + i)).join() === "true,true,true,false", "fourth in the window refused");
check(rl.allow("b", 1004) === true, "another sender unaffected");
check(rl.allow("a", 6001) === true, "allowed again after the window");

// Guest message allowlist.
check(race.cleanGuestMessage({ type: "chat", text: "hi" })?.text === "hi", "chat message accepted");
check(race.cleanGuestMessage({ type: "chat", text: 5 }) === null, "non-string chat refused");
check(race.cleanGuestMessage({ type: "chat", text: "x".repeat(2000) }) === null, "huge chat refused");

// The host's relay.
const hub = race.createChatHub();
check(race.relayChat(hub, 1, "fuck")?.text.includes("*"), "relay cleans");
check(race.relayChat(hub, 1, "   ") === null, "relay drops empty");
race.relayChat(hub, 1, "two");
race.relayChat(hub, 1, "two b");
check(race.relayChat(hub, 1, "three")?.slow === true, "relay rate limits per sender");
check(race.relayChat(hub, 2, "hi")?.text === "hi", "relay other sender fine");

// What a guest believes of a relayed message.
const m = race.cleanChatRelay({ type: "chat", from: 2, name: "Bob\u0000", text: "gg", you: true });
check(m?.from === 2 && m.name === "Bob" && m.own === true, "relay message parsed");
check(race.cleanChatRelay({ type: "chat", from: 2, name: "x", text: 3 }) === null, "bad relay refused");

// Kick: refused by peer id and by stable id.
race.banGuest(hub, "peer1", "sidAAAAAAAA");
check(race.isBanned(hub, "peer1", "other") && race.isBanned(hub, "peer2", "sidAAAAAAAA"), "banned by peer or sid");
check(!race.isBanned(hub, "peer2", "sidBBBBBBBB") && !race.isBanned(hub, "peer2", ""), "others not banned");

// The hidden player id.
const { getPlayerId, validPlayerId } = await load("player-id.js");
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
const id1 = getPlayerId();
check(validPlayerId(id1) === id1 && getPlayerId() === id1, "player id is stable across calls");
check(mem.get("uwugames.playerId") === id1 && id1 !== mem.get("wordle.raceId"), "stored under its own key");
mem.set("uwugames.playerId", "junk!");
const fresh = await import(pathToFileURL(join(JS, "player-id.js")).href + "?junk");
const id2 = fresh.getPlayerId();
check(fresh.validPlayerId(id2) && mem.get("uwugames.playerId") === id2, "junk in storage makes a new id");
check([undefined, null, 5, {}, "short", "x".repeat(65), "has space 12345", "bad/chars!!"].every((b) => validPlayerId(b) === null), "bad ids rejected");

// A banned pid is refused with a new peer id and a new stable id.
const hub2 = race.createChatHub();
race.banGuest(hub2, "peerA", "sidAAAAAAAA", "aaaaaaaa-1111");
check(race.isBanned(hub2, "peerNEW", "sidNEWNEWNEW", "aaaaaaaa-1111"), "banned pid refused under new peer and sid");
check(!race.isBanned(hub2, "peerNEW", "sidNEWNEWNEW", "bbbbbbbb-2222") && !race.isBanned(hub2, "peerNEW", "", undefined), "other pids fine");
race.banGuest(hub2, "peerB", "", "bad pid!");
check(hub2.banPids.size === 1, "invalid pid never stored");
for (let i = 0; i < 60; i++) race.banGuest(hub2, "", "", "pid-" + String(i).padStart(6, "0"));
check(hub2.banPids.size === 50 && !hub2.banPids.has("pid-000000") && hub2.banPids.has("pid-000059"), "pid bans capped at 50");

// Bans survive a host reload on the same code only.
const store = new Map();
const storage = { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v), remove: (k) => store.delete(k) };
const hub3 = race.createChatHub();
race.banGuest(hub3, "peerA", "sidAAAAAAAA", "aaaaaaaa-1111");
race.saveBannedPids(storage, "ABC123", hub3);
const reloaded = race.createChatHub();
race.restoreBannedPids(storage, "ABC123", reloaded);
check(race.isBanned(reloaded, "peerNEW", "", "aaaaaaaa-1111"), "ban restored for the same code");
const other = race.createChatHub();
race.restoreBannedPids(storage, "OTHER1", other);
check(other.banPids.size === 0, "not restored for another code");
store.set(race.BANNED_PIDS_KEY, "not json");
const junk = race.createChatHub();
race.restoreBannedPids(storage, "ABC123", junk);
check(junk.banPids.size === 0, "junk storage restores nothing");
race.clearBannedPids(storage);
check(store.size === 0, "cleared");

// The hello still gets through the host's message cleaning, ranked or not.
check(race.cleanGuestMessage({ type: "hello", v: 2, pid: id1 })?.v === 2, "hello keeps its version");

// The real Host: a banned pid is refused under a new peer id before it takes
// a seat or pushes anybody out.
{
  const { Host } = await load("net.js");
  const fakeLink = (peer, metadata) => {
    const handlers = {};
    return { peer, metadata, sent: [], closed: false, on: (e, f) => (handlers[e] = f), send(m) { this.sent.push(m); }, close() { this.closed = true; }, emit: (e, d) => handlers[e]?.(d) };
  };
  const h = new Host({ maxGuests: 3 });
  const joins = [];
  h.addEventListener("join", (e) => joins.push(e.detail.id));
  const hubH = race.createChatHub();
  h.screen = (peer, pid, md) => race.isBanned(hubH, peer, md?.sid, pid);
  const connect = (peer, hello, metadata = {}) => {
    const l = fakeLink(peer, metadata);
    h.bindLink(l);
    l.emit("open");
    l.emit("data", hello);
    return l;
  };
  const bad = connect("p1", { type: "hello", v: 2, pid: "badbadbad-01" }, { sid: "sidBADBADBAD" });
  const ok = connect("p2", { type: "hello", v: 2, pid: "okokokok-02" }, { sid: "sidOKOKOKOK" });
  check([...h.links.keys()].join() === "p1,p2" && h.playerIdOf("p1") === "badbadbad-01", "guests seated on hello");
  race.banGuest(hubH, "p1", "sidBADBADBAD", h.playerIdOf("p1"));
  const back = connect("p3", { type: "hello", v: 2, pid: "badbadbad-01" }, { sid: "sidFRESHFRESH" });
  check(back.sent.at(-1)?.type === "kicked" && back.closed && !h.links.has("p3"), "banned pid refused under a new peer and sid");
  check(!ok.closed && h.links.has("p2") && joins.join() === "p1,p2", "no join event for it, nobody pushed out");
  const silent = fakeLink("p4", {});
  h.bindLink(silent);
  silent.emit("open");
  silent.emit("data", { type: "input", guess: "crane" });
  check(!h.links.has("p4"), "no seat before hello");
  h.close();
}

console.log(`chat: ${passed} checks passed`);
