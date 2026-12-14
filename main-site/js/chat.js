// The chat panel of a network race (the DOM half; the rules are in
// js/chat-core.js and the host's relay in js/racecore.js).
//
// Everything a player or another device wrote is drawn with textContent,
// never as markup. Messages live in memory only and are cleared when the
// session ends. Muting is per device and per session, by the host's player id.

import { CHAT_KEEP, CHAT_MAX, QUICK_CHAT, chatEnabled, cleanChat, setChatEnabled } from "./chat-core.js";
import { hydrateIcons } from "./ui.js";

const $ = (id) => document.getElementById(id);

let active = false; // connected in a multiplayer session
let open = false;
let unread = 0;
let send = () => {};
let lines = []; // { from, name, text, own }
const muted = new Map(); // pid -> name

const enabled = () => chatEnabled();

function paintButton() {
  const show = active && enabled();
  $("chatBtn").hidden = !show;
  if (!show) {
    open = false;
    $("chatPanel").hidden = true;
  }
  $("chatBtn").setAttribute("aria-expanded", String(open));
  $("chatBadge").hidden = unread === 0 || open;
  $("chatBadge").textContent = String(unread > 99 ? "99+" : unread);
  $("chatBtn").setAttribute("aria-label", unread && !open ? `Open chat, ${unread} unread` : "Open chat");
}

function paintSwitch() {
  const on = enabled();
  const el = $("chatSwitch");
  el.setAttribute("aria-checked", String(on));
  el.querySelector(".switch-state").textContent = on ? "On" : "Off";
}

function setEnabled(on) {
  setChatEnabled(on);
  if (!on) clear();
  paintSwitch();
  paintButton();
}

function setOpen(next) {
  open = next && active && enabled();
  $("chatPanel").hidden = !open;
  if (open) {
    unread = 0;
    scrollDown(true);
    $("chatInput").focus();
  }
  paintButton();
}

function scrollDown(force = false) {
  const log = $("chatLog");
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  if (force || nearBottom) log.scrollTop = log.scrollHeight;
}

function paintMuted() {
  const el = $("chatMuted");
  el.hidden = muted.size === 0;
  el.replaceChildren();
  if (!muted.size) return;
  el.append("Muted: ");
  for (const [pid, name] of muted) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = `${name} (unmute)`;
    b.addEventListener("click", () => {
      muted.delete(pid);
      paintMuted();
      paintLog();
    });
    el.append(b);
  }
}

function paintLog() {
  const log = $("chatLog");
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.replaceChildren();
  for (const line of lines) {
    if (!line.own && muted.has(line.from)) continue;
    const row = document.createElement("div");
    row.className = `chat-line${line.own ? " own" : ""}`;
    const who = document.createElement("span");
    who.className = "chat-who";
    who.textContent = line.own ? "You" : line.name;
    row.append(who, ": ");
    const text = document.createElement("span");
    text.textContent = line.text;
    row.append(text);
    if (!line.own) {
      const mute = document.createElement("button");
      mute.type = "button";
      mute.className = "chat-mute";
      mute.textContent = "Mute";
      mute.setAttribute("aria-label", `Mute ${line.name}`);
      mute.addEventListener("click", () => {
        muted.set(line.from, line.name);
        paintMuted();
        paintLog();
      });
      row.append(" ", mute);
    }
    log.append(row);
  }
  if (stick) log.scrollTop = log.scrollHeight;
}

// A relayed message. `own` is true for this device's own (the host says so).
export function addChat({ from, name, text, own }) {
  if (!active || !enabled() || typeof text !== "string") return;
  lines.push({ from, name: String(name ?? ""), text, own: own === true });
  if (lines.length > CHAT_KEEP) lines.splice(0, lines.length - CHAT_KEEP);
  if (!own && !muted.has(from) && !open) unread += 1;
  paintLog();
  paintButton();
}

export function chatNotice(text) {
  $("chatNotice").textContent = text;
  setTimeout(() => {
    if ($("chatNotice").textContent === text) $("chatNotice").textContent = "";
  }, 3000);
}

function clear() {
  lines = [];
  unread = 0;
  muted.clear();
  $("chatLog").replaceChildren();
  $("chatNotice").textContent = "";
  $("chatInput").value = "";
  paintMuted();
}

// On while connected in a multiplayer session; off clears everything.
export function setChatActive(on) {
  if (active === on) return;
  active = on;
  if (!on) clear();
  paintButton();
}

function submit() {
  const input = $("chatInput");
  const text = cleanChat(input.value);
  if (!text) return;
  input.value = "";
  $("chatCount").textContent = "";
  send(text);
}

export function initChat({ onSend }) {
  send = onSend;
  const quick = $("chatQuick");
  for (const q of QUICK_CHAT) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = q;
    b.addEventListener("click", () => send(q));
    quick.append(b);
  }
  hydrateIcons($("chatBtn"));
  hydrateIcons($("chatPanel"));
  $("chatBtn").addEventListener("click", () => setOpen(!open));
  $("chatCloseBtn").addEventListener("click", () => {
    setOpen(false);
    $("chatBtn").focus();
  });
  $("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit();
  });
  // The game listens to the keyboard on the whole document: nothing typed
  // here may reach it.
  $("chatPanel").addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      setOpen(false);
      $("chatBtn").focus();
    }
  });
  $("chatPanel").addEventListener("keyup", (e) => e.stopPropagation());
  $("chatInput").addEventListener("input", () => {
    const left = CHAT_MAX - [...$("chatInput").value].length;
    $("chatCount").textContent = left <= 30 ? String(left) : "";
  });
  $("chatOffBtn").addEventListener("click", () => setEnabled(false));
  $("chatSwitch").addEventListener("click", () => setEnabled(!enabled()));
  paintSwitch();
  paintButton();
}
