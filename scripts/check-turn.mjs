#!/usr/bin/env node
// Fails if anything the browser can load holds a TURN URL or a Cloudflare
// TURN credential, per docs/CFTURN-p2p-spec.md. TURN servers only ever reach
// the page at runtime, from api/turn.js. api/ itself is skipped: Vercel runs
// it, never serves it.
//
// Run: node scripts/check-turn.mjs
// With CF_TURN_KEY_ID or CF_TURN_API_TOKEN set in the environment, it also
// fails on either value appearing anywhere under main-site/, api/ included.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "main-site");
const TEXT = /\.(html|js|mjs|css|json|txt|xml|webmanifest|svg)$/i;
// "turn:host" or "turns:host", as an ICE URL is written. Not "turns: x".
const TURN_URL = /\bturns?:(?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+/i;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".vercel") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (TEXT.test(name) || name.startsWith(".env")) out.push(full);
  }
  return out;
}

const secrets = [process.env.CF_TURN_KEY_ID, process.env.CF_TURN_API_TOKEN].filter((v) => v && v.length >= 8);
const problems = [];

for (const file of walk(ROOT)) {
  const rel = relative(ROOT, file).split("\\").join("/");
  const text = readFileSync(file, "utf8");
  const served = !rel.startsWith("api/") && !rel.startsWith(".env");
  if (served) {
    text.split("\n").forEach((line, i) => {
      const hit = line.match(TURN_URL);
      if (hit) problems.push(`${rel}:${i + 1}: TURN URL "${hit[0]}"`);
    });
  }
  if (rel === ".env.example" || !rel.startsWith(".env")) {
    for (const secret of secrets) if (text.includes(secret)) problems.push(`${rel}: holds a Cloudflare TURN credential`);
  }
}

if (problems.length) {
  console.error(`check-turn: ${problems.length} problem(s):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log("check-turn: no TURN URL or credential in what the browser loads");
