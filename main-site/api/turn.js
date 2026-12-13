// POST /api/turn  {} -> { iceServers, ttl }
// Short-lived Cloudflare TURN credentials for a guest whose direct path
// failed, per docs/CFTURN-p2p-spec.md. Only `iceServers` leaves this function;
// the API token never does.
//
// Answers pages on this same site (custom domain, .vercel.app, previews and
// `vercel dev` alike) plus any origin listed in TURN_ALLOWED_ORIGINS. The
// origin check stops other websites, not scripts: the Vercel Firewall rate
// limit on this path is the real guard. Any failure here makes the app fall
// back to STUN only, silently.
//
// Not wrapped in _lib/http.js's endpoint(): that answers 503 without
// Supabase, and the relay does not need the database.

const TTL_SECONDS = 4 * 60 * 60; // longer than the longest session
const UPSTREAM_TIMEOUT_MS = 8000;
const CF_URL = (id) =>
  `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`;

function extraOrigins() {
  return (process.env.TURN_ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// Same site always; extra origins only if listed.
function checkOrigin(req) {
  const origin = req.headers.origin || "";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {}
  if (host && originHost === host) return { ok: true, cross: false, origin };
  if (origin && extraOrigins().includes(origin)) return { ok: true, cross: true, origin };
  return { ok: false };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Origin");

  const check = checkOrigin(req);
  if (!check.ok) return res.status(403).json({ error: "forbidden" });

  // CORS only for listed extra origins.
  if (check.cross) {
    res.setHeader("Access-Control-Allow-Origin", check.origin);
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Max-Age", "86400");
      return res.status(204).end();
    }
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method" });
  }

  const { CF_TURN_KEY_ID, CF_TURN_API_TOKEN, TURN_DISABLED } = process.env;
  if (TURN_DISABLED || !CF_TURN_KEY_ID || !CF_TURN_API_TOKEN) {
    return res.status(503).json({ error: "unavailable" });
  }

  try {
    const r = await fetch(CF_URL(CF_TURN_KEY_ID), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${CF_TURN_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ttl: TTL_SECONDS }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!r.ok) return res.status(502).json({ error: "upstream" });

    const data = await r.json();
    const iceServers = Array.isArray(data.iceServers) ? data.iceServers : [];
    return res.status(200).json({ iceServers, ttl: TTL_SECONDS });
  } catch {
    return res.status(502).json({ error: "upstream" });
  }
}
