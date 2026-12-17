// Host and guest pairing over PeerJS, per docs/STUN-p2p-spec.md, with the
// Cloudflare TURN fallback of docs/CFTURN-p2p-spec.md.
//
// Two devices find each other with a six character code through PeerJS's
// public broker, then talk over a WebRTC data channel. The first attempt is
// STUN only, so the devices talk directly. If a guest cannot reach the host
// that way, it fetches short-lived relay credentials from /api/turn and tries
// once more with the relay in its ICE list. No relay address or credential is
// ever written into this file: they only arrive at runtime from the function.
//
// PeerJS is loaded only when somebody hosts or joins, and is never cached by
// the service worker. Everything else in the app works without it.

const PEERJS_URL = "https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js";
import { getPlayerId, validPlayerId } from "./player-id.js";

const PEER_PREFIX = "wordle-";
const CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXYZ23456789";
export const CODE_LENGTH = 6;
export const PROTOCOL_VERSION = 2;
const HELLO_WAIT_MS = 10000;
const CONNECT_TIMEOUT_MS = 15000;

// Always passed explicitly: PeerJS's default config includes its own public
// relay, which this app never uses.
const STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];
const TURN_ENDPOINT = "/api/turn";
const TURN_FETCH_TIMEOUT_MS = 5000;
// Setting up a relay allocation adds a little time.
export const RELAY_TIMEOUT_MS = 20000;

// Every new Peer goes through this. Without an argument, STUN only.
function peerOptions(iceServers = STUN_SERVERS) {
  return { debug: 0, config: { iceServers } };
}

// A guest that lost its host keeps asking for the same code: 1.5s, 3s, then
// every 5s, for two minutes.
export const REJOIN_FOR_MS = 120000;
const REJOIN_STEPS_MS = [1500, 3000, 5000];
export const rejoinDelay = (attempt) => REJOIN_STEPS_MS[Math.min(attempt, REJOIN_STEPS_MS.length - 1)];
// No state from the host for this long means it is gone.
export const HOST_SILENT_MS = 6000;

// Host side: may a new link take a seat? A guest back under a stable id that
// already holds a seat always may (a reload or a dead link not yet noticed).
export function mayTakeSeat(seated, max, returning) {
  return returning || seated < max;
}

// Whether a newcomer is the guest an old link belongs to. Same stable id, and
// the same hidden player id when both sides have one.
export function sameGuest(sid, oldSid, pid, oldPid) {
  if (typeof sid !== "string" || !sid || sid !== oldSid) return false;
  return !(pid && oldPid && pid !== oldPid);
}

const BROKER_ERRORS = new Set(["network", "server-error", "socket-error", "socket-closed", "disconnected"]);

/* ---- codes ---- */

export function generateCode() {
  // Bytes at or above this would make some characters likelier than others.
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = "";
  while (code.length < CODE_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < limit) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return code;
}

export function normaliseCode(input) {
  return String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);
}

export function isValidCode(input) {
  const code = normaliseCode(input);
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c));
}

/* ---- relay ---- */

// In memory only: the credentials are a spending token, never stored.
let relayCache = null; // { iceServers, expiresAt }

function hasTurn(iceServers) {
  return iceServers.some((s) => s && [].concat(s.urls).some((u) => typeof u === "string" && /^turns?:/.test(u)));
}

// The STUN list plus the relay, or null if the relay is unavailable for any
// reason: switched off, rate limited, offline, slow or a bad answer. The
// STUN entries stay first so a direct pair can still win.
export async function getRelayIceServers() {
  if (relayCache && Date.now() < relayCache.expiresAt) return relayCache.iceServers;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TURN_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(TURN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const { iceServers, ttl } = await response.json();
    if (!Array.isArray(iceServers) || !hasTurn(iceServers)) return null;

    const list = [...STUN_SERVERS, ...iceServers];
    // Reused until 10 minutes before they expire.
    const seconds = Number.isFinite(ttl) ? ttl : 0;
    relayCache = { iceServers: list, expiresAt: Date.now() + Math.max(0, seconds - 600) * 1000 };
    return list;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Whether a link's selected candidate pair goes through a relay, on either
// side. For the "via relay" note, and for testing.
export async function isRelayed(link) {
  const pc = link?.peerConnection;
  if (!pc) return false;
  try {
    const stats = await pc.getStats();
    let pair = null;
    stats.forEach((s) => {
      if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
    });
    if (!pair) {
      stats.forEach((s) => {
        if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s;
      });
    }
    if (!pair) return false;
    const local = stats.get(pair.localCandidateId);
    const remote = stats.get(pair.remoteCandidateId);
    return local?.candidateType === "relay" || remote?.candidateType === "relay";
  } catch {
    return false;
  }
}

/* ---- library ---- */

let peerLibrary = null;

function loadPeerJs() {
  if (peerLibrary) return Promise.resolve(peerLibrary);
  if (window.Peer) return Promise.resolve((peerLibrary = window.Peer));

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = PEERJS_URL;
    script.async = true;
    script.onload = () =>
      window.Peer ? resolve((peerLibrary = window.Peer)) : reject(new Error("PeerJS did not define Peer"));
    script.onerror = () => reject(new Error("Could not load PeerJS"));
    document.head.appendChild(script);
  });
}

export function describePeerError(error) {
  switch (error?.type) {
    case "peer-unavailable":
      return "Nobody is hosting with that code. Check it and try again.";
    case "unavailable-id":
      return "That code is already in use. Generate a new one.";
    case "network":
    case "server-error":
    case "socket-error":
    case "socket-closed":
      return "Cannot reach the pairing service. Everything else still works.";
    case "browser-incompatible":
      return "This browser cannot make peer-to-peer connections.";
    default:
      return "The connection failed.";
  }
}

/* ---- shared ---- */

class Connection extends EventTarget {
  constructor() {
    super();
    this.peer = null;
    this.status = "idle";
  }

  setStatus(status, detail = {}) {
    this.status = status;
    this.dispatchEvent(new CustomEvent("status", { detail: { status, ...detail } }));
  }

  bindLink(link) {
    // A link that closes without ever opening never reached the other device.
    let everOpened = false;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      this.onLinkClosed(link, everOpened);
    };

    link.on("open", () => {
      everOpened = true;
      this.onLinkOpen(link);
    });
    link.on("data", (message) => {
      if (!message || typeof message !== "object" || typeof message.type !== "string") return;
      if (this.vet && !this.vet(link, message)) return;
      this.dispatchEvent(new CustomEvent("message", { detail: { message, from: link.peer } }));
    });
    link.on("close", finish);
    link.on("error", finish);
  }

  // The broker socket can drop while channels stay up. Re-register under the
  // same id, backing off while it keeps failing.
  watchBroker() {
    const peer = this.peer;
    let delay = 1000;
    peer.on("open", () => {
      delay = 1000;
    });
    peer.on("disconnected", () => {
      setTimeout(() => {
        if (this.peer === peer && !peer.destroyed && peer.disconnected) peer.reconnect();
      }, delay);
      delay = Math.min(delay * 2, 30000);
    });
  }

  destroyPeer() {
    // Cleared first, so the disconnect that destroy() causes is not retried.
    const peer = this.peer;
    this.peer = null;
    peer?.destroy();
  }
}

/* ---- host ---- */

export class Host extends Connection {
  constructor({ maxGuests = 1 } = {}) {
    super();
    this.maxGuests = maxGuests;
    this.links = new Map(); // guest peer id -> open link
    this.pending = new Set(); // open links that have not said hello yet: no seat, not in any list
    this.pids = new Map(); // seated guest peer id -> hidden player id (host only, never relayed)
    this.screen = null; // (peer, pid, metadata) => true when that guest was removed by the host
  }

  // The hidden player id a seated guest sent in its hello, or "".
  playerIdOf(peer) {
    return this.pids.get(peer) ?? "";
  }

  async start(code) {
    const Peer = await loadPeerJs();
    this.code = code;
    this.setStatus("connecting");

    this.peer = new Peer(PEER_PREFIX + code, peerOptions());
    this.watchBroker();

    this.peer.on("open", () => this.refreshStatus());
    this.peer.on("connection", (link) => {
      // Seated only once its hello shows it is not banned under a new peer
      // id; see vet().
      this.bindLink(link);
    });
    this.peer.on("error", (error) => {
      if (error?.type === "unavailable-id") {
        this.setStatus("error", { message: describePeerError(error), taken: true });
        return;
      }
      // Guests already attached do not need the broker.
      if (this.links.size > 0 && BROKER_ERRORS.has(error?.type)) return;
      this.setStatus("error", { message: describePeerError(error) });
    });
  }

  onLinkOpen(link) {
    this.pending.add(link);
    // A link that never says hello is not kept.
    setTimeout(() => {
      if (this.pending.delete(link)) link.close();
    }, HELLO_WAIT_MS);
  }

  // Runs on every message. The first one from a new link must be a hello; it
  // is checked against the host's ban list (peer id, stable id and hidden
  // player id) before the link takes a seat, replaces anybody or shows up in
  // a list.
  vet(link, message) {
    if (this.links.get(link.peer) === link) return true;
    if (!this.pending.has(link)) return false;
    if (message.type !== "hello") return false;
    this.pending.delete(link);
    const pid = validPlayerId(message.pid);
    if (this.screen?.(link.peer, pid ?? "", link.metadata)) {
      this.refuse(link, "kicked");
      return false;
    }
    // A guest that comes back, with the stable id it passes in its metadata,
    // takes over its own seat: the old link may not have noticed it is gone
    // yet. Anybody else past the cap is told the game is full.
    const sid = link.metadata?.sid;
    for (const old of [...this.links.values()]) {
      if (sameGuest(sid, old.metadata?.sid, pid, this.pids.get(old.peer))) this.drop(old);
    }
    if (!mayTakeSeat(this.links.size, this.maxGuests, false)) {
      this.refuse(link, "full");
      return false;
    }
    this.links.set(link.peer, link);
    if (pid) this.pids.set(link.peer, pid);
    this.dispatchEvent(new CustomEvent("join", { detail: { id: link.peer, metadata: link.metadata } }));
    this.refreshStatus();
    return true;
  }

  refuse(link, type) {
    try {
      link.send({ type });
    } catch {
      // Already closing.
    }
    link.close({ flush: true });
  }

  onLinkClosed(link) {
    this.pending.delete(link);
    // Links this end dropped, and links that never opened, are not in the map.
    if (this.links.get(link.peer) !== link) return;
    this.links.delete(link.peer);
    this.pids.delete(link.peer);
    this.dispatchEvent(new CustomEvent("leave", { detail: { id: link.peer } }));
    this.refreshStatus();
  }

  // A guest that dropped and one that never came look the same from here.
  refreshStatus() {
    this.setStatus(this.links.size > 0 ? "connected" : "waiting");
  }

  // Removed before closing: close() emits "close" synchronously.
  drop(link) {
    this.links.delete(link.peer);
    this.pids.delete(link.peer);
    link.close();
  }

  dropAll() {
    for (const link of [...this.links.values()]) this.drop(link);
    this.refreshStatus();
  }

  // To one guest when `to` is given, otherwise to all of them.
  send(message, to) {
    for (const [id, link] of this.links) {
      if (to && id !== to) continue;
      try {
        link.send(message);
      } catch {
        // Closed between the check and the send; its close handler reports it.
      }
    }
  }

  // `farewell` is told to every guest first, with a flushed close so it
  // arrives, and the peer lives a moment longer to carry it.
  close(farewell) {
    const peer = this.peer;
    for (const link of [...this.pending]) {
      this.pending.delete(link);
      link.close();
    }
    if (farewell && this.links.size > 0 && peer) {
      this.send(farewell);
      for (const link of [...this.links.values()]) {
        this.links.delete(link.peer);
        this.pids.delete(link.peer);
        link.close({ flush: true });
      }
      this.peer = null;
      setTimeout(() => peer.destroy(), 1000);
    } else {
      for (const link of [...this.links.values()]) this.drop(link);
      this.destroyPeer();
    }
    this.setStatus("idle");
  }
}

/* ---- guest ---- */

export class Guest extends Connection {
  constructor() {
    super();
    this.link = null;
    this.timer = null;
  }

  // `iceServers` left out means STUN only; the relay attempt passes the list
  // from getRelayIceServers() and a longer timeout.
  async connect(code, metadata, { iceServers, timeoutMs = CONNECT_TIMEOUT_MS } = {}) {
    const Peer = await loadPeerJs();
    this.setStatus("connecting");

    this.peer = new Peer(peerOptions(iceServers));
    this.watchBroker();

    // Nothing errors when ICE cannot find a path; it just keeps trying.
    this.timer = setTimeout(() => {
      if (this.status !== "connecting") return;
      this.hangUp();
      this.setStatus("unreachable");
    }, timeoutMs);

    // once, not on: a broker reconnect fires "open" again.
    this.peer.once("open", () => {
      this.link = this.peer.connect(PEER_PREFIX + code, { reliable: true, metadata });
      this.bindLink(this.link);
    });
    this.peer.on("error", (error) => {
      if (this.status === "connected" && BROKER_ERRORS.has(error?.type)) return;
      this.hangUp();
      this.setStatus("error", { message: describePeerError(error), type: error?.type });
    });
  }

  onLinkOpen(link) {
    if (link !== this.link) return;
    clearTimeout(this.timer);
    this.setStatus("connected");
    this.send({ type: "hello", v: PROTOCOL_VERSION, pid: getPlayerId() });
  }

  onLinkClosed(link, everOpened) {
    if (link !== this.link) return;
    this.link = null;
    this.setStatus(everOpened ? "dropped" : "unreachable");
  }

  send(message) {
    if (!this.link?.open) return;
    try {
      this.link.send(message);
    } catch {
      // As on the host.
    }
  }

  // Leaving on purpose: `bye` first, and a flushed close so it arrives.
  leave() {
    this.send({ type: "bye" });
    clearTimeout(this.timer);
    const link = this.link;
    const peer = this.peer;
    this.link = null;
    this.peer = null;
    link?.close({ flush: true });
    setTimeout(() => peer?.destroy(), 1000);
    this.setStatus("idle");
  }

  hangUp() {
    clearTimeout(this.timer);
    const link = this.link;
    this.link = null;
    link?.close();
    this.destroyPeer();
  }

  close() {
    this.hangUp();
    this.setStatus("idle");
  }
}
