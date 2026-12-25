import { viewDocument } from "./shell";
import { gridScript, gridStyles } from "./grid";
import { periodScript, periodStyles } from "./periods";

/*
 * Report: one view for every period report (revenue, payments received, expenses, time, AI usage, profitability,
 * tax). Each report has the same shape (metrics, totals, periods, rows, notes), and each has its own card.
 *
 * Revenue is squares of money: a block per month, each square a fixed amount chosen from the
 * figures, stacked by client, with Invoiced and Paid tabs. Expenses, profit, AI usage and tax are one square a day
 * with each period's amount above its weeks (src/views/periods.ts). Tax figures show only when there is tax. All
 * read their days through read tools; until then, and when the host refuses, the plain report draws the same squares
 * of money in one colour from the result alone.
 *
 * Two older ones have their own layout. The time report is the year card: the hours, three tiles,
 * Clients and Invoiced tabs, the legend, then the year as one square a day; pointing at a day writes it under the
 * grid and choosing one opens it as a short list per client. The payments report is three tiles, the year of
 * payments behind a sentence, then the latest payments, linked to their days. Both read their days through
 * read tools (src/views/grid.ts) and fall back to the plain report when the host refuses.
 */
const styles = gridStyles + periodStyles + String.raw`
.plot{--side:26px;container-type:inline-size;display:grid;grid-template-columns:var(--side) minmax(0,1fr);row-gap:4px;margin-top:6px}
.plot.narrowl{--side:16px}
.months{display:grid;font-size:11px;color:var(--o-text3);gap:2px}
.months span{white-space:nowrap;overflow:visible;width:0}
/* The day names take the squares' height and never set it, so each stays on its row at every width. */
.dows{contain:size;display:grid;grid-template-rows:repeat(7,minmax(0,1fr));font-size:clamp(8px,calc((100cqw - var(--side)) / var(--weeks) * .95),10px);color:var(--o-text3);gap:2px}
.dows span{line-height:1;display:flex;align-items:center}
.dows .we{opacity:.75}
.ygrid{display:grid;grid-template-rows:repeat(7,auto);gap:2px;outline:none;border-radius:4px}
.ygrid:focus-visible{outline:2px solid var(--color-ring-primary,var(--o-info));outline-offset:3px}
.cell{aspect-ratio:1;border-radius:2px;cursor:pointer;position:relative;background:var(--g-empty)}
.cell.out{background:transparent;cursor:default}
.cell.today::after{content:"";position:absolute;inset:35%;border-radius:50%;background:var(--o-bg)}
.cell:not(.out):hover{box-shadow:0 0 0 1.5px var(--o-text)}
.cell.sel{box-shadow:0 0 0 1.5px var(--o-text),0 0 0 3px var(--o-bg)}
.above{margin-top:16px;display:flex;flex-direction:column;gap:8px}
.tabs{display:flex;gap:18px;border-bottom:.5px solid var(--o-border2)}
.tabs button{border:0;border-radius:0;background:transparent;padding:0 0 7px;margin-bottom:-.5px;font-size:13px;color:var(--o-text2);border-bottom:2px solid transparent}
.tabs button:hover{background:transparent;color:var(--o-text)}
.tabs button[aria-pressed=true]{color:var(--o-text);border-bottom-color:var(--o-text)}
.above .legend{margin-top:2px}
.ycard .readout{margin-top:8px}
.detail{margin-top:12px;padding-top:12px;border-top:.5px solid var(--o-border2)}
.dhead{display:flex;gap:6px;font-size:13px;color:var(--o-text2);flex-wrap:wrap}
.dhead span:first-child{color:var(--o-text);font-weight:var(--font-weight-medium,500)}
.dhead b{color:var(--o-text);font-weight:var(--font-weight-semibold,600)}
.dash{color:var(--o-text3)}
.dlist{list-style:none;margin:6px 0 0;padding:0;font-size:13px}
.dlist li{display:flex;align-items:center;gap:5px;padding:1px 0;line-height:18px}
.dlist .gsq{margin-right:2px}
.dlist b{font-weight:var(--font-weight-semibold,600)}
.dlist .muted{margin-left:-4px}
.small .tiles{grid-template-columns:repeat(3,1fr);gap:6px}.small .tile{padding:8px 9px}.small .tile .value{font-size:15px}
.rows{margin-top:14px}
.label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px}
@media (max-width:400px){.label{white-space:normal;overflow-wrap:anywhere}}
`;

const script = gridScript + periodScript + String.raw`
const P = window.otisPeriods;
const app = document.getElementById("app");
const G = window.otisGrid;
const MAX_ROWS = 8;
function fmt(metric, value, cur) {
  if (metric.unit === "money") return money(value, cur);
  if (metric.unit === "percent") return value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + "%";
  if (metric.unit === "hours") return value.toLocaleString(undefined, { maximumFractionDigits: 2 }) + " h";
  return value.toLocaleString();
}
const labels = (metric, cur) => (values, px, size) => { if (metric.unit === "money") { const f = P.fit(values, cur, px, size); return v => f(v, cur); } return v => fmt(metric, v, cur).replace(P.narrow() ? " h" : "", ""); };
function generic(payload) {
  app.replaceChildren();
  if (!payload || payload.ok === false) {
    app.append(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || "Otis could not load this report.")));
    return;
  }
  const r = payload.data, cur = r.currency, first = r.metrics[0], untaxed = r.report === "revenue" && !r.totals.tax;
  // Without tax, the amount before tax only repeats the amount.
  const metrics = r.metrics.filter(m => !(untaxed && (m.key === "net" || m.key === "tax")));
  const card = h("div", { class: "card" });
  card.append(h("div", { class: "head" }, h("div", { class: "eyebrow" }, r.title), h("div", { class: "muted" }, day(r.from) + " – " + day(r.to))));
  const shown = (m, v) => m.unit === "money" ? P.amount(v, cur) : fmt(m, v, cur);
  card.append(h("div", { class: "big" }, shown(first, r.totals[first.key])), h("div", { class: "sub" }, first.label));
  const rest = metrics.slice(1);
  if (rest.length) card.append(h("div", { class: "tiles" }, rest.map(m => h("div", { class: "tile" }, h("div", { class: "label" }, m.label), h("div", { class: "value" }, shown(m, r.totals[m.key]))))));

  // The first metric per period as squares, in one colour: the result alone does not say which client is in which month.
  if (first.unit !== "percent" && r.periods.some(p => p.values[first.key])) {
    const ro = h("div", { class: "readout" });
    if (P.narrow()) card.classList.add("narrow");
    card.append(P.squares(r.periods.map(p => ({ period: p.period, total: p.values[first.key], parts: [{ id: "", v: p.values[first.key], c: G.cc(1) }] })), { title: first.label, readout: ro, fmt: v => fmt(first, v, cur), form: labels(first, cur) }), ro);
  }

  if (r.rows.length) {
    const columns = metrics.slice(0, 3);
    const table = h("table", { class: "rows" },
      h("thead", {}, h("tr", {}, h("th", {}, r.rows_label), columns.map(m => h("th", { class: "r" }, m.label)))),
      h("tbody", {}, r.rows.slice(0, MAX_ROWS).map(row => h("tr", {}, h("td", {}, h("div", { class: "label" }, row.label)), columns.map(m => h("td", { class: "r num" }, shown(m, row.values[m.key])))))));
    card.append(table);
    if (r.rows.length > MAX_ROWS) card.append(h("div", { class: "note" }, (r.rows.length - MAX_ROWS) + " more rows. Ask in the chat to see them all."));
  }
  for (const note of r.notes || []) card.append(h("div", { class: "note" }, note));
  if (payload.demo) card.append(h("div", { class: "note" }, "Demo account: Northstar Studio's records are fictional."));
  app.append(card); P.settle(card);
}
// Every card draws once its days are read; a refusal leaves the plain report.
let current = null, mode = "clients", selected = null, W = null, R = null, tab = "invoiced";
const READS = { time: [], cash: ["payments_list", "invoices_list", "credits_list"], revenue: ["invoices_list", "payments_list", "credit_notes_list"], expenses: ["expenses_list"], ai_usage: [],
  profitability: ["invoices_list", "expenses_list", "credit_notes_list"], tax: ["invoices_list", "credit_notes_list"] };
const DRAW = { time: () => year(), cash: () => payments(R.payments_list, R.invoices_list, R.credits_list), revenue, expenses, ai_usage: aiUsage, profitability, tax };
function render(payload) {
  current = payload; selected = null; W = R = null;
  const kind = payload && payload.ok !== false && payload.data && payload.data.report;
  generic(payload);
  if (!DRAW[kind]) return;
  Promise.all([G.work(payload), ...READS[kind].map(name => G.pages(name))]).then(([work, ...got]) => {
    if (current !== payload) return;
    W = work; R = Object.fromEntries(READS[kind].map((name, i) => [name, got[i]])); DRAW[kind]();
  }).catch(() => { if (current === payload) { W = null; generic(payload); } });
}
otis.onResult(render);
// The squares follow the width by themselves; what fits beside them does not.
P.onWidth(() => { if (!current) return; if (!W) return generic(current); if (current.data.report !== "cash") DRAW[current.data.report](); });

function narrow() { return (window.innerWidth || (otis.context.containerDimensions && otis.context.containerDimensions.width) || 680) < 480; }
function demoNote(card) { if (current.demo) card.append(h("div", { class: "note" }, "Demo account: Northstar Studio's records are fictional.")); }

// The year card (time_report).
// Two facts in one tile break between them, never inside one.
const keep = s => s.replace(/ /g, "\u00a0");
function year() {
  const r = current.data, small = narrow();
  // The report's own clients: with a client_id it has one row, so the grid shows that client alone.
  const own = new Set(r.rows.map(row => row.key)), only = (otis.args && otis.args.client_id) || (r.rows.length === 1 ? r.rows[0].key : null);
  const map = W.byDay(x => own.has(x.c));
  // At most a year of weeks (half a year on a phone), ending with the report's last day.
  const to = r.to, from = r.from > G.add(to, small ? -181 : -364) ? r.from : G.add(to, small ? -181 : -364);
  const list = G.days(from, to);
  const inRange = d => d >= from && d <= to;
  const dayOf = d => map.get(d);
  const shown = list.filter(inRange).reduce((a, d) => a + (dayOf(d) ? dayOf(d).t : 0), 0);
  const clients = [...new Set(list.filter(inRange).flatMap(d => dayOf(d) ? Object.keys(dayOf(d).h) : []))];
  // Longest run of workdays with time; a weekend without work does not break it.
  let run = 0, best = 0;
  for (const d of list.filter(inRange)) { const x = dayOf(d); if (x && x.t > 0) { if (G.dow(d) < 5) run++; best = Math.max(best, run); } else if (G.dow(d) < 5) run = 0; }
  let busiest = null;
  for (const d of list.filter(inRange)) { const x = dayOf(d); if (x && (!busiest || x.t > busiest.t)) busiest = x; }
  const card = h("div", { class: "card ycard" + (small ? " small" : "") });
  card.append(h("div", { class: "head" }, h("div", { class: "eyebrow" }, "Time worked"), h("div", { class: "muted" }, day(from) + " – " + day(to))));
  card.append(h("div", { class: "big" }, G.hrs(small ? shown : r.totals.hours)),
    h("div", { class: "sub" }, (small ? "Last six months, across " : "Across ") + G.plural(clients.length, "client", "clients") + (small ? "" : ", each square a day")));
  card.append(h("div", { class: "tiles" },
    G.tile("Longest run", G.plural(best, small ? "day" : "workday", small ? "days" : "workdays")),
    G.tile("Busiest day", busiest ? keep(G.hrs(busiest.t)) + (small ? "" : " · " + keep(G.sd(busiest.d))) : "None"),
    G.tile("Not yet invoiced", small ? money(r.totals.unbilled, r.currency) : keep(G.hrs(r.totals.unbilled_hours)) + " · " + money(r.totals.unbilled, r.currency))));

  const tabs = h("div", { class: "tabs", role: "group", "aria-label": "Colour the days by" }, [["clients", "Clients"], ["invoiced", "Invoiced"]].map(([k, label]) =>
    h("button", { type: "button", "aria-pressed": String(mode === k), onclick: () => { mode = k; year(); } }, label)));
  const legend = mode === "clients" ? G.legend(G.clientKeys(W, clients))
    : G.legend([h("span", { class: "k" }, [1, 2, 3].map(s => h("i", { class: "sw", style: "background:" + G.cc(s) })), "Not invoiced"), G.key(G.gray(38), "Invoiced")]);
  card.append(h("div", { class: "above" }, tabs, legend));

  const weeks = list.length / 7;
  const grid = h("div", { class: "ygrid", tabindex: "0", role: "grid", "aria-label": "Hours per day. Use the arrow keys to move between days." });
  grid.style.gridTemplateColumns = "repeat(" + weeks + ",1fr)";
  const months = h("div", { class: "months", "aria-hidden": "true" }); months.style.gridTemplateColumns = grid.style.gridTemplateColumns;
  let last = "";
  for (let w = 0; w < weeks; w++) { const m = list[w * 7].slice(5, 7); months.append(h("span", {}, m !== last && (w > 0 || Number(list[0].slice(8)) < 8) ? G.MONTHS[Number(m) - 1] : "")); last = m; }
  const readout = h("div", { class: "readout", "aria-live": "polite" });
  const show = d => {
    const x = d && dayOf(d);
    if (!d) {
      readout.replaceChildren(...(mode === "invoiced"
        ? [h("b", {}, G.hw(r.totals.unbilled_hours)), " not invoiced yet."]
        : busiest ? ["Busiest day ", h("b", {}, G.longDay(busiest.d)), ", " + G.hrs(busiest.t) + (Object.keys(busiest.h).length === 1 ? " for " + (W.names[Object.keys(busiest.h)[0]] || "a client") : "") + "."] : ["Nothing recorded in this window."]));
      return;
    }
    if (!x) { readout.replaceChildren(h("b", {}, G.longDay(d)), " · nothing recorded"); return; }
    readout.replaceChildren(h("b", {}, G.longDay(d) + " · " + G.hrs(x.t)), " · " + Object.keys(x.h).map(k => (W.names[k] || "Client") + " " + G.hrs(x.h[k])).join(", ") + (mode === "invoiced" ? (x.u > 0.01 ? " · not invoiced" : " · invoiced") : ""));
  };
  list.forEach((d, i) => {
    const c = h("div", { class: "cell" + (inRange(d) ? "" : " out") + (selected === d ? " sel" : "") + (d === W.today && inRange(d) ? " today" : ""), role: "gridcell", "aria-label": G.longDay(d) + ", " + (dayOf(d) ? G.hw(dayOf(d).t) : "nothing") });
    c.style.gridColumn = String(Math.floor(i / 7) + 1); c.style.gridRow = String(i % 7 + 1);
    if (inRange(d)) {
      c.style.background = G.dayFill(dayOf(d), W, mode === "invoiced");
      c.addEventListener("pointerenter", () => show(d));
      c.addEventListener("click", () => { selected = selected === d ? null : d; year(); });
    }
    grid.append(c);
  });
  grid.addEventListener("pointerleave", () => show(selected));
  grid.addEventListener("keydown", e => {
    const step = { ArrowRight: 7, ArrowLeft: -7, ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === "Escape") { selected = null; year(); app.querySelector(".ygrid").focus(); return; }
    if (step === undefined) return; e.preventDefault();
    let i = selected ? list.indexOf(selected) : list.indexOf(to);
    i = Math.min(list.length - 1, Math.max(0, i + step));
    while (!inRange(list[i]) && i > 0 && i < list.length - 1) i += step > 0 ? 1 : -1;
    if (inRange(list[i])) selected = list[i];
    year(); app.querySelector(".ygrid").focus();
  });
  const labels = h("div", { class: "dows", "aria-hidden": "true" }, (small ? G.LETTERS : G.DOW).map((l, i) => h("span", { class: i > 4 ? "we" : "" }, l)));
  card.append(h("div", { class: "plot" + (small ? " narrowl" : ""), style: "--weeks:" + weeks }, h("div"), months, labels, grid));

  const x = selected && dayOf(selected);
  if (selected) {
    // The open day as a short list: the date (with the total when more than one client), then each client.
    const box = h("div", { class: "detail" });
    if (!x) box.append(h("div", { class: "dhead" }, h("span", {}, G.longDay(selected)), h("span", { class: "dash" }, "–"), h("span", {}, "nothing recorded")));
    else {
      const keys = Object.keys(x.h).sort((a, b) => W.slot(a) - W.slot(b));
      box.append(h("div", { class: "dhead" }, h("span", {}, G.longDay(selected)),
        keys.length > 1 ? [h("span", { class: "dash" }, "–"), h("span", {}, "Total ", h("b", {}, G.hw(x.t)))] : null));
      box.append(h("ul", { class: "dlist" }, keys.map(k => {
        const open = x.o[k] > 0.01;
        return h("li", {}, h("i", { class: "gsq", style: "background:" + (mode === "invoiced" && !open ? G.gray(38) : G.cc(W.slot(k))) }),
          h("span", {}, (W.names[k] || "Client") + ":"), h("b", { class: "num" }, G.hw(x.h[k])),
          mode === "invoiced" ? h("span", { class: "muted" }, ", " + (open ? "not invoiced" : "invoiced")) : null);
      })));
    }
    card.append(box);
  } else { card.append(readout); show(null); }

  if (!current.demo && r.totals.unbilled > 0) card.append(h("div", { class: "actions" }, askButton(only ? "Draft invoice" : "Draft invoices", only ? "Draft an invoice in Otis for " + (W.names[only] || "this client") + "'s work not yet invoiced." : "Draft invoices in Otis for my work not yet invoiced, one per client.", { class: "primary" })));
  if (W.partial) card.append(h("div", { class: "note" }, "Too much work to draw every day: the grid shows the oldest records it could read."));
  const undated = (r.notes || []).filter(n => /no recorded date/.test(n));
  for (const n of undated) card.append(h("div", { class: "note" }, n));
  demoNote(card);
  app.replaceChildren(card);
}

// The payments card (cash_report): three figures, the year of payments behind a sentence, then the latest payments.
function payments(all, invoices, credits) {
  const r = current.data, cur = r.currency, SHOWN = 8;
  const inv = Object.fromEntries(invoices.map(i => [i.id, i]));
  const list = all.filter(p => !p.reversed_on && p.received_on >= r.from && p.received_on <= r.to && (!(otis.args && otis.args.client_id) || (inv[p.invoice_id] && inv[p.invoice_id].client_id === otis.args.client_id)))
    .map(p => ({ d: p.received_on, amount: p.amount_minor, client: inv[p.invoice_id] ? inv[p.invoice_id].client_id : null, number: inv[p.invoice_id] ? inv[p.invoice_id].display_number : null }))
    // Money received as client credit (a deposit or an advance) counts too, as the report does; credit from a credit note does not.
    .concat(credits.filter(c => c.source !== "credit_note" && c.received_on >= r.from && c.received_on <= r.to && (!(otis.args && otis.args.client_id) || c.client_id === otis.args.client_id))
      .map(c => ({ d: c.received_on, amount: c.amount_minor, client: c.client_id, number: c.source === "deposit" ? "Deposit" : "Client credit" })))
    .sort((a, b) => b.d.localeCompare(a.d));
  const listed = list.slice(0, SHOWN), listedDays = new Set(listed.map(p => p.d));
  const byDay = new Map(); for (const p of list) { const x = byDay.get(p.d) || { v: 0, items: [] }; x.v += p.amount; x.items.push(p); byDay.set(p.d, x); }
  const largest = list.reduce((a, p) => Math.max(a, p.amount), 0);
  const clients = [...new Set(list.map(p => p.client).filter(Boolean))];
  const root = h("div", { class: "card" }), link = G.linker(root);
  const from = r.from > G.add(r.to, -364) ? r.from : G.add(r.to, -364);
  const grid = G.mini(G.days(from, r.to), d => {
    if (d < from || d > r.to) return { cls: "future" };
    const x = byDay.get(d); if (!x) return {};
    const top = x.items.slice().sort((a, b) => b.amount - a.amount)[0];
    return { bg: G.tint(G.cc(W.slot(top.client)), listedDays.has(d) ? 45 + Math.round(x.v / (largest || 1) * 55) : 22) };
  }, { link, label: "Payments received, one square a day" });
  const table = h("table", { class: "lines" }, h("thead", {}, h("tr", {}, h("th", {}, "Received"), h("th", {}, "Client"), h("th", {}, "Invoice"), h("th", { class: "r" }, "Amount"))),
    h("tbody", {}, listed.map(p => G.linked(h("tr", {}, h("td", { class: "muted num" }, G.sd(p.d)),
      h("td", {}, h("i", { class: "gsq inl", style: "background:" + G.cc(W.slot(p.client)) }), (p.client && W.names[p.client]) || "Client"),
      h("td", { class: "muted" }, p.number || ""), h("td", { class: "r num" }, money(p.amount, cur))), p.d, link))));
  root.append(h("div", { class: "head" }, h("div", { class: "eyebrow" }, r.title), h("div", { class: "muted" }, day(r.from) + " – " + day(r.to))),
    h("div", { class: "big" }, money(r.totals.received, cur)),
    h("div", { class: "tiles" }, G.tile("Payments", list.length.toLocaleString()), G.tile("From", G.plural(clients.length, "client", "clients")), G.tile("Largest", money(largest, cur))));
  if (list.length) {
    root.append(G.more([h("b", {}, G.plural(list.length, "payment", "payments")), " came in, each on the day it arrived."], [grid, G.legend(G.clientKeys(W, clients))], true), table);
    if (list.length > SHOWN) root.append(h("div", { class: "note" }, G.plural(list.length - SHOWN, "earlier payment", "earlier payments") + ", dimmed on the grid. Ask in the chat to see them all."));
  } else root.append(h("div", { class: "note" }, "No payments came in between " + day(r.from) + " and " + day(r.to) + "."));
  const refunded = list.reduce((a, p) => a + p.amount, 0) - r.totals.received;
  if (refunded > 0) root.append(h("div", { class: "note" }, "The total is after " + money(refunded, cur) + " refunded to clients."));
  for (const n of r.notes || []) root.append(h("div", { class: "note" }, n));
  demoNote(root);
  app.replaceChildren(root);
}

// What the money and day cards share. Reports count on the day a record keeps, or on the UTC day of records from before 1.3.1, so the cards do too.
const cut = iso => String(iso || "").slice(0, 10), issuedOn = x => x.issued_on || cut(x.issued_at);
const colour = id => G.cc(W.slot(id)), called = id => W.names[id] || "Client";
const mine = x => !(otis.args && otis.args.client_id) || x.client_id === otis.args.client_id;
const inside = d => d >= current.data.from && d <= current.data.to;
const issuedIn = () => R.invoices_list.filter(i => i.status === "issued" && inside(issuedOn(i)) && mine(i));
const notesIn = () => R.credit_notes_list.filter(n => inside(issuedOn(n)) && mine(n));
const word = { month: "month", quarter: "quarter", year: "year" };
function open(title, big, sub) {
  const r = current.data, root = h("div", { class: "card" + (P.narrow() ? " narrow" : "") });
  root.append(h("div", { class: "head" }, h("div", { class: "eyebrow" }, title), h("div", { class: "muted" }, day(r.from) + " – " + day(r.to))), h("div", { class: "big" }, big), h("div", { class: "sub" }, sub));
  return root;
}
const tiles = (root, ...list) => root.append(h("div", { class: "tiles" }, list));
// The period with the most, once there is more than one to compare.
function peakTile(label, key, single) {
  const r = current.data, cur = r.currency, best = r.periods.reduce((a, p) => !a || p.values[key] > a.values[key] ? p : a, null);
  if (r.periods.length < 2 || !best || best.values[key] <= 0) return single;
  const years = r.from.slice(0, 4) !== r.to.slice(0, 4) && r.period !== "year", name = P.name(best.period, 0) + (years ? " " + best.period.slice(0, 4) : ""), v = best.values[key];
  const slim = (document.documentElement.clientWidth || 680) < 600, both = name + " · " + (slim ? P.short : P.whole)(v, cur);
  // A narrow tile has room for the amount only, so the month moves to its label.
  return P.narrow() || (slim && both.length > 13) ? G.tile(label + ", " + name, P.short(v, cur)) : G.tile(label + " " + word[r.period], keep(both));
}
function finish(root, own) {
  const r = current.data, over = r.rows.length - MAX_ROWS;
  if (over > 0) root.append(h("div", { class: "note" }, over + (over === 1 ? " more row" : " more rows") + ". Ask in the chat to see " + (over === 1 ? "it" : "them all") + "."));
  for (const n of own.concat((r.notes || []).filter(n => /no recorded date/.test(n)))) if (n) root.append(h("div", { class: "note" }, n));
  if (W.partial || Object.values(R).some(x => x.partial)) root.append(h("div", { class: "note" }, "Too many records to draw them all: some of the newest are missing from the squares. The amounts are complete."));
  demoNote(root); app.replaceChildren(root); P.settle(root);
}
const outline = label => G.key("", label, "line");
const most = list => list.reduce((a, v) => Math.max(a, v), 0);

// Revenue (revenue_report): squares of money by month and client.
function revenue() {
  const r = current.data, cur = r.currency, t = r.totals, taxed = r.rows.some(x => x.values.tax) || t.tax !== 0, inv = issuedIn(), all = new Map(R.invoices_list.map(i => [i.id, i]));
  const pays = R.payments_list.filter(p => !p.reversed_on && inside(p.received_on)).map(p => ({ ...p, invoice: all.get(p.invoice_id) })).filter(p => mine(p.invoice || {}));
  const older = P.sum(pays.filter(p => p.invoice && issuedOn(p.invoice) < r.from), p => p.amount_minor);
  const entries = tab === "paid" ? pays.map(p => [p.received_on, p.invoice ? p.invoice.client_id : "", p.amount_minor])
    : inv.map(i => [issuedOn(i), i.client_id, i.total_minor]).concat(notesIn().map(n => [issuedOn(n), n.client_id, -n.amount_minor]));
  const key = d => r.period === "year" ? d.slice(0, 4) : r.period === "quarter" ? d.slice(0, 4) + "-Q" + (Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1) : d.slice(0, 7);
  const by = {}; for (const [d, id, v] of entries) { const k = by[key(d)] = by[key(d)] || {}; k[id] = (k[id] || 0) + v; }
  const order = r.rows.map(x => x.key).sort((a, b) => W.slot(a) - W.slot(b));
  const billed = r.rows.filter(x => x.values.invoiced).length;
  const root = open("Revenue", P.amount(t.invoiced, cur), "Invoiced to " + G.plural(billed, "client", "clients"));
  if (taxed) tiles(root, G.tile("Before tax", P.amount(t.net, cur)), G.tile("Tax", P.amount(t.tax, cur)), G.tile("Paid", P.amount(t.paid, cur)));
  else tiles(root, G.tile("Invoices", inv.length.toLocaleString()), peakTile("Best", "invoiced", G.tile("Largest", P.amount(most(inv.map(i => i.total_minor)), cur))), G.tile("Paid", P.amount(t.paid, cur)));
  const pick = k => { tab = k; revenue(); const b = app.querySelector('.tabs [aria-pressed="true"]'); if (b) b.focus(); };
  const tabs = h("div", { class: "tabs", role: "group", "aria-label": "Show" }, [["invoiced", "Invoiced"], ["paid", "Paid"]].map(([k, label]) => h("button", { type: "button", "aria-pressed": String(tab === k), onclick: () => pick(k) }, label)));
  let wall = null;
  if (t.invoiced || t.paid) {
    root.append(h("div", { class: "above" }, tabs, G.legend(G.clientKeys(W, order))));
    if (r.periods.some(p => p.values[tab])) {
      const ro = h("div", { class: "readout" });
      wall = P.squares(r.periods.map(p => ({ period: p.period, total: p.values[tab], parts: order.concat("").map(id => ({ id, v: (by[p.period] || {})[id] || 0, c: colour(id), label: called(id) })).filter(x => x.v) })),
        { title: tab === "paid" ? "Paid" : "Invoiced", readout: ro, fmt: v => money(v, cur), form: labels({ unit: "money" }, cur) });
      root.append(wall, ro);
    } else root.append(h("div", { class: "note" }, tab === "paid" ? "No payments came in during this period." : "Nothing was invoiced in this period."));
  }
  if (r.rows.length) root.append(P.table([["Client"], [taxed ? "Before tax" : "Invoices", "wide"], ["Paid"], ["Invoiced"]], r.rows.slice(0, MAX_ROWS).map(x => {
    const tr = h("tr", {}, h("td", {}, P.dot(colour(x.key)), x.label), P.cell(taxed ? P.amount(x.values.net, cur) : inv.filter(i => i.client_id === x.key).length.toLocaleString(), "wide"), P.cell(P.amount(x.values.paid, cur)), P.cell(P.amount(x.values.invoiced, cur)));
    return wall ? P.lightSquares(tr, wall, x.key) : tr;
  }), true));
  const credited = P.sum(notesIn(), n => n.amount_minor);
  finish(root, [r.periods.length > 12 ? "The squares show the latest 12 " + word[r.period] + "s. The totals cover the whole period." : "",
    credited ? "Invoiced is after " + money(credited, cur) + " in credit notes." : "",
    "Paid counts money on the day it arrived." + (older ? " " + money(older, cur) + " of it is for invoices from before " + day(r.from) + "." : "")]);
}

// The day cards: the figures, the legend, the days, then the rows behind them.
function dayCard(root, keys, events, metric, idle, table, own) {
  const link = G.linker(root), ro = h("div", { class: "readout" });
  let since = null;
  if (events.length) { const grid = P.days(current.data, events, { amount: p => p.values[metric], link, readout: ro, idle }); since = grid.getAttribute("data-from"); root.append(G.legend(keys), grid, ro); }
  if (current.data.rows.length) root.append(table);
  finish(root, own.concat(since ? "The grid starts on " + day(since) + ". The totals cover the whole period." : ""));
}
const counted = (n, one, many, rest) => [h("b", {}, G.plural(n, one, many)), rest];
const rowsOf = f => current.data.rows.slice(0, MAX_ROWS).map(f);

function expenses() {
  const r = current.data, cur = r.currency, t = r.totals, own = G.gray(45), kind = otis.args && otis.args.category && otis.args.category.toLowerCase();
  const list = R.expenses_list.filter(e => inside(e.incurred_on) && mine(e) && (!kind || e.category.toLowerCase() === kind));
  const ev = list.map(e => ({ d: e.incurred_on, v: e.cost_minor, cat: e.category.toLowerCase(), c: e.client_id ? colour(e.client_id) : own, say: e.vendor + " " + money(e.cost_minor, cur) + (e.client_id ? " for " + called(e.client_id) : "") }));
  const root = open("Expenses", P.amount(t.cost, cur), G.plural(t.expenses, "expense", "expenses"));
  tiles(root, G.tile(P.narrow() ? "Billed" : "Billed to clients", P.amount(t.billable, cur)), G.tile("Not billed", P.amount(P.sum(list.filter(e => !e.billable_amount_minor), e => e.cost_minor), cur)), peakTile("Top", "cost", G.tile("Largest", P.amount(most(list.map(e => e.cost_minor)), cur))));
  const keys = G.clientKeys(W, [...new Set(list.map(e => e.client_id).filter(Boolean))]).concat(list.some(e => !e.client_id) ? [G.key(own, "Your own")] : []);
  dayCard(root, keys, ev, "cost", counted(list.length, "expense", "expenses", list.length === 1 ? ", on its own day." : ", each on its own day."),
    P.table([["Category"], ["Expenses", "wide"], ["Billed to clients"], ["Cost"]], rowsOf(x => P.lightDays(root, h("tr", {}, h("td", {}, x.label), P.cell(x.values.expenses.toLocaleString(), "wide"), P.cell(x.values.billable ? P.amount(x.values.billable, cur) : P.none()), P.cell(P.amount(x.values.cost, cur))), ev.filter(e => e.cat === x.key).map(e => e.d)))), []);
}

function profitability() {
  const r = current.data, cur = r.currency, t = r.totals, notes = notesIn(), costs = R.expenses_list.filter(e => e.client_id && inside(e.incurred_on) && mine(e));
  const ev = issuedIn().map(i => ({ d: issuedOn(i), v: i.net_minor, id: i.client_id, c: colour(i.client_id), say: called(i.client_id) + " " + (i.display_number || "invoice") + " " + money(i.net_minor, cur) }))
    .concat(costs.map(e => ({ d: e.incurred_on, v: e.cost_minor, id: e.client_id, c: colour(e.client_id), out: true, say: e.vendor + " cost " + money(e.cost_minor, cur) + " for " + called(e.client_id) })),
      notes.map(n => ({ d: issuedOn(n), v: n.net_minor, id: n.client_id, c: colour(n.client_id), out: true, say: called(n.client_id) + " credit note " + money(n.net_minor, cur) })));
  const root = open("Profit", P.amount(t.profit, cur), "After what each client cost you");
  tiles(root, G.tile(P.narrow() ? "Revenue" : "Revenue before tax", P.amount(t.revenue, cur)), G.tile("Direct costs", P.amount(t.costs, cur)), G.tile("Margin", t.revenue ? fmt({ unit: "percent" }, t.margin) : "None"));
  dayCard(root, G.clientKeys(W, r.rows.map(x => x.key)).concat(costs.length && notes.length ? [outline("Cost or credit note")] : costs.length ? [outline("A cost for that client")] : notes.length ? [outline("Credit note")] : []), ev, "profit",
    "The amounts are each " + word[r.period] + "’s profit.",
    P.table([["Client"], ["Revenue", "wide"], ["Costs"], ["Profit"], ["Margin"]], rowsOf(x => P.lightDays(root, h("tr", {}, h("td", {}, P.dot(colour(x.key)), x.label), P.cell(P.amount(x.values.revenue, cur), "wide"), P.cell(x.values.costs ? P.amount(x.values.costs, cur) : P.none()), P.cell(P.amount(x.values.profit, cur)), P.cell(x.values.revenue ? fmt({ unit: "percent" }, x.values.margin) : "–")), ev.filter(e => e.id === x.key).map(e => e.d))), true),
    ["Costs are client expenses and the AI usage you billed. Your own time isn’t counted as a cost."]);
}

function aiUsage() {
  const r = current.data, cur = r.currency, t = r.totals, items = W.items.filter(b => b.kind === "ai_usage" && mine(b)).map(b => ({ ...b, d: b.worked_on || cut(b.recorded_on || b.recorded_at) })).filter(b => b.d && inside(b.d));
  const ev = items.map(b => ({ d: b.d, v: b.amount_minor, id: b.client_id, c: colour(b.client_id), say: called(b.client_id) + " " + money(b.amount_minor, cur) + (b.cost_minor ? ", cost " + money(b.cost_minor, cur) : "") })), n = new Set(ev.map(e => e.d)).size;
  const root = open("AI usage", P.amount(t.billed, cur), "Price to clients");
  tiles(root, G.tile("Your cost", P.amount(t.cost, cur)), G.tile(P.narrow() ? "Not invoiced" : "Not yet invoiced", P.amount(t.remaining, cur)), G.tile("Measured", t.measured.toLocaleString() + " of " + (t.measured + t.estimated).toLocaleString()));
  dayCard(root, G.clientKeys(W, r.rows.map(x => x.key)), ev, "billed", counted(n, "day", "days", " with AI usage for clients."),
    P.table([["Client"], ["Your cost", "wide"], ["Not invoiced"], ["Price"]], rowsOf(x => P.lightDays(root, h("tr", {}, h("td", {}, P.dot(colour(x.key)), x.label), P.cell(P.amount(x.values.cost, cur), "wide"), P.cell(x.values.remaining ? h("b", {}, P.amount(x.values.remaining, cur)) : P.none()), P.cell(P.amount(x.values.billed, cur))), ev.filter(e => e.id === x.key).map(e => e.d))), true),
    [t.estimated ? G.plural(t.estimated, "item is an estimate", "items are estimates") + ", not a measured count." : ""]);
}

function tax() {
  const r = current.data, cur = r.currency, t = r.totals, inv = issuedIn(), notes = notesIn(), charged = r.rows.some(x => x.values.tax), taxed = inv.filter(i => i.tax_minor), plain = G.gray(30), last = r.periods[r.periods.length - 1];
  const foot = "From issued invoices. This is what Otis recorded, not a tax return, so check it with your accountant.";
  if (!charged) {
    const root = open("Tax invoiced", P.amount(t.tax, cur), inv.length ? "No tax on " + G.plural(inv.length, "invoice", "invoices") + " worth " + money(t.taxable, cur) : "No invoices in this period");
    if (r.rows.length) root.append(P.table([["Why"], ["Invoiced"]], rowsOf(x => h("tr", {}, h("td", {}, x.label.replace(/^No tax charged \((.)(.*)\)$/, (_, a, b) => a.toUpperCase() + b)), P.cell(P.amount(x.values.taxable, cur))))));
    return finish(root, [foot]);
  }
  const ev = inv.map(i => ({ d: issuedOn(i), v: i.tax_minor || 1, c: i.tax_minor ? colour(i.client_id) : plain, say: called(i.client_id) + " " + (i.display_number || "invoice") + (i.tax_minor ? " tax " + money(i.tax_minor, cur) : " no tax") }))
    .concat(notes.map(n => ({ d: issuedOn(n), v: n.tax_minor, c: colour(n.client_id), out: true, say: called(n.client_id) + " credit note, tax " + money(-n.tax_minor, cur) })));
  const root = open("Tax invoiced", P.amount(t.tax, cur), "Tax on your invoices");
  tiles(root, G.tile(P.narrow() ? "Before tax" : "Invoiced before tax", P.amount(t.taxable, cur)), G.tile("With tax", taxed.length + " of " + inv.length),
    r.periods.length > 1 ? G.tile(P.name(last.period, 0) + (r.to >= W.today ? " so far" : ""), P.amount(last.values.tax, cur)) : G.tile("Largest", P.amount(most(inv.map(i => i.tax_minor || 0)), cur)));
  dayCard(root, G.clientKeys(W, [...new Set(taxed.map(i => i.client_id))]).concat(taxed.length < inv.length ? [G.key(plain, "No tax charged")] : [], notes.length ? [outline("Credit note")] : []), ev, "tax", "The amounts are each " + word[r.period] + "’s tax.",
    // Which rate an invoice's day belongs to is not in the list, so these rows light nothing.
    P.table([["Tax"], ["Before tax"], ["Tax"]], rowsOf(x => h("tr", {}, h("td", {}, x.label), P.cell(P.amount(x.values.taxable, cur)), P.cell(x.values.tax ? P.amount(x.values.tax, cur) : P.none())))), [foot]);
}
`;

export const reportView = (version: string) => viewDocument("Report", version, styles, script);
