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

console.log(`chat: ${passed} checks passed`);
