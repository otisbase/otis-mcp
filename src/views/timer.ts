import { viewDocument } from "./shell";
import { gridScript, gridStyles } from "./grid";

/*
 * Timer: an inline card for timer_start, timer_get, timer_update, timer_resume and timer_stop. A running timer shows a live clock;
 * a stopped one its tracked time and, once recorded, the billable amount. The button asks in the chat (Stop, Record
 * time, Resume), because stopping needs an hourly rate the assistant may have to ask for. The demo shows no button.
 * Under it, one sentence with a chevron opens the client's last 13 weeks as a grid, today's square pulsing while
 * the timer runs.
 */
const styles = gridStyles + String.raw`
.clock{font-size:34px;line-height:1.1;font-weight:var(--font-weight-semibold,600);font-variant-numeric:tabular-nums;letter-spacing:-.02em;margin:6px 0 2px}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:currentColor;margin-right:6px;vertical-align:1px}
.running .dot{animation:pulse 1.6s ease-in-out infinite}
@keyframes pulse{50%{opacity:.25}}
@media (prefers-reduced-motion:reduce){.running .dot{animation:none}}
.actions{display:flex;gap:8px;margin-top:14px}
`;

const script = gridScript + String.raw`
const app = document.getElementById("app");
const G = window.otisGrid;
let open = false;
let payload = null, received = 0, tick = 0;
const pad = n => String(n).padStart(2, "0");
// Past a day the clock reads in days and hours, which is what a forgotten timer needs to say.
const clock = s => s >= 86400 ? Math.floor(s / 86400) + " d " + Math.floor(s / 3600) % 24 + " h" : Math.floor(s / 3600) + ":" + pad(Math.floor(s / 60) % 60) + ":" + pad(Math.floor(s % 60));
function duration(minutes) {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return (h ? h + " h " : "") + (m || !h ? m + " min" : "").trim();
}
const time = iso => new Date(iso).toLocaleTimeString(otis.context.locale || undefined, { hour: "numeric", minute: "2-digit", timeZone: otis.context.timeZone || undefined });

function elapsedSeconds(timer, demo) {
  // The demo stands still at a fixed day, so it counts on from the minutes Otis reported.
  if (demo || !timer.started_at) return (timer.elapsed_minutes || 0) * 60 + (Date.now() - received) / 1000;
  return (timer.earlier_minutes || 0) * 60 + Math.max(0, (Date.now() - Date.parse(timer.started_at)) / 1000);
}

function draw() {
  clearInterval(tick);
  app.replaceChildren();
  if (!payload || payload.ok === false) {
    app.append(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || "Otis could not load this timer.")));
    return;
  }
  const data = payload.data, demo = payload.demo === true;
  const timer = data.timer || data, client = data.client_name || "";
  const state = timer.state;
  const label = { running: "Timer running", stopped: "Timer stopped", recorded: "Time recorded", discarded: "Timer discarded" }[state] || "Timer";
  const tone = { running: "ok", stopped: "warn", recorded: "plain", discarded: "plain" }[state] || "plain";
  const big = h("div", { class: "clock" });
  const card = h("div", { class: "card " + state },
    h("div", { class: "eyebrow " + tone }, h("span", { class: "dot", "aria-hidden": "true" }), label),
    big,
    h("div", { class: "name" }, timer.description),
    h("div", { class: "sub" }, [client, "started " + (G.localDay(timer.started_at) === G.localDay(Date.now()) ? "" : day(timer.started_at) + ", ") + time(timer.started_at) + (timer.start_reported ? " (reported)" : "") + (timer.earlier_minutes ? ", after a pause, " + duration(timer.earlier_minutes) + " before" : "")].filter(Boolean).join(" · ")));
  if (state === "running") {
    const update = () => { big.textContent = clock(elapsedSeconds(timer, demo)); };
    update(); tick = setInterval(update, 1000);
    if (!data.warning && elapsedSeconds(timer, demo) > 12 * 3600) card.append(h("div", { class: "sub warn" }, "Running for over 12 hours. If you forgot to stop it, stop it and correct the end time."));
  } else {
    big.textContent = timer.minutes !== undefined ? duration(timer.minutes) : "—";
  }
  if (data.billable) card.append(h("div", { class: "sub" }, "Recorded as billable work: " + money(data.billable.amount_minor, data.billable.currency)));
  if (data.warning) card.append(h("div", { class: "sub warn" }, data.warning));
  const who = timer.description + (client ? " for " + client : "");
  // Pause stops the clock without recording (the timer stays stopped); Resume starts the same work again on a new
  // timer; Stop and record asks for the rate. Every button only asks in the chat.
  const asks = {
    running: [["Stop and record", "Stop my Otis timer for " + who + " and record the time as billable work.", "primary"], ["Pause", "Pause my Otis timer for " + who + ": stop it without recording the time yet."]],
    stopped: [["Record time", "Record the stopped Otis timer for " + who + " as billable work.", "primary"], ["Resume", "Resume the Otis timer for " + who + "."]],
    recorded: [["Resume", "Resume the Otis timer for " + who + "."]] }[state];
  if (asks && !demo) card.append(h("div", { class: "actions" }, asks.map(([label, text, cls]) => askButton(label, text, cls ? { class: cls } : {}))));
  const slot = h("div");
  card.append(slot);
  if (demo) card.append(h("div", { class: "note" }, "Demo account: Northstar Studio's records are fictional."));
  app.append(card);
  weeks(slot, timer, client, demo);
}
// The client's last 13 weeks behind one sentence. Drawn once the work is read; left out if the host refuses.
function weeks(slot, timer, client, demo) {
  const shown = payload;
  G.work(payload).then(W => {
    if (shown !== payload || !client) return;
    const t = W.today, from = G.add(t, -90 - G.dow(t)), live = timer.state === "running";
    const map = W.byDay(x => x.c === timer.client_id);
    const list = G.days(from, t);
    let total = 0; for (const d of list) total += map.get(d) ? map.get(d).t : 0;
    const running = live ? elapsedSeconds(timer, demo) / 3600 : 0;
    const todayHours = (map.get(t) ? map.get(t).t : 0);
    const idle = live ? [h("b", {}, "Today"), " · " + G.hw(todayHours + running) + " so far, still running"] : [h("b", {}, "Today"), " · " + (todayHours ? G.hw(todayHours) : "nothing recorded yet")];
    const readout = h("div", { class: "readout", "aria-live": "polite" }, ...idle);
    const scale = W.scale, slotNo = W.slot(timer.client_id);
    const grid = G.mini(list, d => {
      if (d > t) return { cls: "future" };
      const x = map.get(d), hours = x ? x.t : 0;
      if (d === t && live) return { cls: "live", bg: G.cc(slotNo), say: idle };
      return { bg: hours ? G.tint(G.cc(slotNo), G.alpha(hours, scale)) : null, say: [h("b", {}, G.ld(d)), " · " + (hours ? G.hw(hours) : "nothing")] };
    }, { readout, idle, label: client + ", the last 13 weeks, one square a day" });
    const det = G.more([total ? "You've logged " : "Nothing logged ", total ? h("b", {}, G.hw(total)) : null, (total ? " for " : "for ") + client + " in the last 13 weeks."], [grid, readout], open);
    det.addEventListener("toggle", () => { open = det.open; });
    slot.replaceChildren(det);
  }).catch(() => {});
}
otis.onResult(p => { payload = p; received = Date.now(); draw(); });
`;

export const timerView = (version: string) => viewDocument("Timer", version, styles, script);
