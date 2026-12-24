import { viewDocument } from "./shell";
import { gridScript, gridStyles } from "./grid";

/*
 * Business at a glance: an inline card for dashboard_summary. What is ready to invoice, what clients owe and what
 * is overdue, this month's invoiced, received and expenses, and running timers and open drafts. Each button asks
 * the assistant for the matching tool in the chat, which then shows its own card.
 *
 * Since 2026-12-21: three tiles (ready to invoice, owed to you, invoiced this month), the last twelve months
 * behind one sentence, a table of clients (hours logged, hours not invoiced, last day worked) linked to their days,
 * and the running timers on light grey rows. Without the grid's data the card keeps its tiles and timers count.
 */
const styles = gridStyles + String.raw`
.tile.alert .tsub{color:var(--o-danger)}
@media (max-width:400px){table.lines td:first-child{white-space:normal}}
`;

const script = gridScript + String.raw`
const app = document.getElementById("app");
const G = window.otisGrid;
const MAX = 6;
let current = null;
function render(payload) {
  current = payload;
  app.replaceChildren();
  if (!payload || payload.ok === false) {
    app.append(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || "Otis could not load the business summary.")));
    return;
  }
  const d = payload.data, cur = d.currency, demo = payload.demo === true;
  const month = G.monthName(d.as_of);
  const root = h("div", { class: "card" });
  const readyHours = h("span");
  root.append(h("div", { class: "eyebrow" }, (d.business_name || (demo ? "Northstar Studio" : "Your business")) + " at a glance"),
    h("div", { class: "tiles" },
      G.tile("Ready to invoice", money(d.unbilled_minor, cur), readyHours),
      h("div", { class: "tile" + (d.overdue_minor > 0 ? " alert" : "") }, h("div", { class: "label" }, "Owed to you"), h("div", { class: "value" }, money(d.outstanding_minor, cur)),
        d.overdue_minor > 0 ? h("div", { class: "tsub" }, money(d.overdue_minor, cur) + " overdue") : null),
      G.tile("Invoiced in " + month, money(d.invoiced_this_month_minor, cur))));
  const yearSlot = h("div"), timerSlot = h("div");
  root.append(yearSlot, timerSlot);
  if (d.running_timers) timerSlot.append(h("div", { class: "timers" }, h("div", { class: "eyebrow" }, G.plural(d.running_timers, "timer running", "timers running"))));
  root.append(h("div", { class: "note" }, (demo ? "Demo account: Northstar Studio's records are fictional. " : "") + "As of " + day(d.as_of) + ". Payments are as reported."));
  app.append(root);
  const running = d.running_timers ? G.pages("timers_list", { state: "running" }, 2) : Promise.resolve([]);
  Promise.all([G.work(payload), running.catch(() => [])]).then(([W, list]) => { if (current === payload) yearOf(W, root, yearSlot, readyHours, list); }).catch(() => {});
  if (d.running_timers) Promise.all([running, G.work(payload).catch(() => ({ names: {} }))])
    .then(([list, W]) => { if (current === payload) timers(list, timerSlot, demo, W.names); }).catch(() => {});
}

// The last twelve months, then the clients behind them.
function yearOf(W, root, slot, readyHours, running) {
  const t = W.today, from = G.add(t, -364), link = G.linker(root);
  const open = W.rows.reduce((a, x) => a + x.ready, 0);
  if (open > 0.01) readyHours.textContent = G.hw(open);
  const map = W.byDay(x => x.d >= from && x.d <= t);
  if (!map.size) return;
  const total = [...map.values()].reduce((a, x) => a + x.t, 0);
  const ids = [...new Set([...map.values()].flatMap(x => Object.keys(x.h)))];
  // While a timer runs, today is the live square, in the colour of the client it runs for.
  const live = running.length ? G.cc(W.slot(running[0].client_id)) : null;
  const grid = G.mini(G.days(from, t), d => d > t || d < from ? { cls: "future" } : live && d === t ? { cls: "live", bg: live } : { bg: map.has(d) ? G.dayFill(map.get(d), W, true) : null }, { link, label: "The last 12 months, one square a day" });
  const rows = ids.map(id => {
    const mine = W.rows.filter(x => x.c === id && x.d >= from && x.d <= t);
    return { id, logged: mine.reduce((a, x) => a + x.h, 0), open: W.rows.filter(x => x.c === id).reduce((a, x) => a + x.u, 0), last: mine.length ? mine[mine.length - 1].d : null, dates: [...new Set(mine.map(x => x.d))] };
  }).sort((a, b) => b.open - a.open || b.logged - a.logged);
  const body = h("tbody", {}, rows.slice(0, MAX).map(r => {
    // Pointing at a client lights that row and its own days only.
    const tr = h("tr", { "data-d": r.dates.join(" ") },
      h("td", {}, h("i", { class: "gsq inl", style: "background:" + G.cc(W.slot(r.id)) }), W.names[r.id] || "Client"),
      h("td", { class: "r num" }, G.hrs(r.logged)),
      h("td", { class: "r num" }, r.open > 0.01 ? h("b", {}, G.hrs(r.open)) : h("span", { class: "muted" }, "none")),
      h("td", { class: "r muted num" }, r.last ? G.sd(r.last) : ""));
    const mine = on => { tr.classList.toggle("hl", on); for (const x of r.dates) { const c = root.querySelector('.mc[data-d="' + x + '"]'); if (c) c.classList.toggle("hl", on); } };
    tr.addEventListener("pointerenter", () => mine(true)); tr.addEventListener("pointerleave", () => mine(false));
    return tr;
  }));
  slot.append(G.more(["You logged ", h("b", {}, G.hw(total)), " in the last 12 months for " + G.plural(ids.length, "client", "clients") + "."],
      [grid, G.legend(G.clientKeys(W, ids).concat([G.key(G.gray(30), "Invoiced")]))], true),
    h("table", { class: "lines" }, h("thead", {}, h("tr", {}, h("th", {}, "Client"), h("th", { class: "r" }, "Last 12 months"), h("th", { class: "r" }, "Not invoiced"), h("th", { class: "r" }, "Last worked"))), body));
  if (rows.length > MAX) slot.append(h("div", { class: "note" }, G.plural(rows.length - MAX, "more client", "more clients") + ". Ask in the chat to see them all."));
}

// Running timers, each on a light grey row with its own Stop that asks in the chat.
function timers(list, slot, demo, names) {
  if (!list.length) return;
  const clock = m => Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0");
  slot.replaceChildren(h("div", { class: "timers" }, h("div", { class: "eyebrow" }, "Running timers"),
    list.map(t => {
      const minutes = t.elapsed_minutes !== undefined ? t.elapsed_minutes : Math.max(0, Math.round((Date.now() - Date.parse(t.started_at)) / 60000) + (t.earlier_minutes || 0));
      return h("div", { class: "trow" }, h("span", { class: "dot ok", "aria-hidden": "true" }), h("span", { class: "grow" }, h("b", {}, t.description), (t.client_name || names[t.client_id]) ? " · " + (t.client_name || names[t.client_id]) : ""),
        h("span", { class: "num" }, clock(minutes)),
        demo ? null : askButton("Stop", "Stop my Otis timer for " + t.description + " and record the time.", { "aria-label": "Stop the timer for " + t.description }));
    })));
}
otis.onResult(render);
`;

export const dashboardView = (version: string) => viewDocument("Business at a glance", version, styles, script);
