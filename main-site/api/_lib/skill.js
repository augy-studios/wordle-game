// A player's skill for online matches: a percentile from 0 to 1 (1 is best)
// of this browser's own submitted ranked rounds among everyone's, worked out
// by wordle_match_skill (migrations/006_wordle_match_skill.sql). Only server
// data tied to the client key is used; nothing from the browser but the key.
// Null when the player has no ranked history, or the function is not applied
// yet: they are then matched as unrated.

import { rpc } from "./supabase.js";

export async function skillFor(clientKey) {
  try {
    const value = await rpc("wordle_match_skill", { p_client_key: clientKey });
    const n = typeof value === "string" ? Number(value) : value;
    return typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;
  } catch (err) {
    console.warn("wordle_match_skill failed:", err.message);
    return null;
  }
}
