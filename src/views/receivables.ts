import { viewDocument } from "./shell";
import { gridScript, gridStyles } from "./grid";
import { periodScript, periodStyles } from "./periods";

/*
 * Receivables: an inline card for receivables_summary and aging_report. The outstanding total, what is overdue,
 * an aging bar (not yet due, then 1-30, 31-60, 61-90 and over 90 days overdue), then the open invoices most
 * overdue first (or, for aging_report, each client's split). Buttons only ask in the chat: a reminder is written
 * and sent by the assistant after the user approves it, and payments are still reported with payment_record.
 *
 * receivables_summary has its own card: three tiles (overdue, open, paid in the last twelve
 * months), the year behind one sentence with each invoice's issue day, payment day and due day, and the days an
 * invoice has been overdue, then the invoices, each lighting up its issue day and its paid or due day. 
 * aging_report has its own too: each open invoice on the day it was due, the days behind today
 * redder with each age, then a column per age for each client. A host that refuses the reads keeps the aging bar above.
 */
const styles = gridStyles + periodStyles + String.raw`
.mc.issued{background:transparent}
.list li .muted{white-space:nowrap}
/* One width for Remind and Paid?, so the amounts beside them line up. */
.list li button{min-width:72px}
.bar{display:flex;height:8px;border-radius:999px;overflow:hidden;background:var(--o-bg2);margin:14px 0 8px;gap:2px}
.bar span{display:block;height:100%}
.aging{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:var(--o-text2)}
.aging i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:5px;vertical-align:0}
.b-current{background:var(--o-text3)}.b-1_30{background:var(--o-warning);opacity:.55}.b-31_60{background:var(--o-warning)}
.b-61_90{background:var(--o-danger);opacity:.6}.b-90_plus{background:var(--o-danger)}
.amount{font-weight:var(--font-weight-medium,500)}
/* On a phone the invoice and its client get their own line, above when, how much and the button. */
@media (max-width:400px){.list li{flex-wrap:wrap}.list li .name{flex:1 0 calc(100% - 30px)}.list li .name~.muted:not(.num){flex:1;padding-left:20px}}
`;

const script = gridScript + periodScript + String.raw`
const P = window.otisPeriods;
const app = document.getElementById("app");
const G = window.otisGrid;
const MAX = 6;
const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
function dueText(i) {
  if (i.days_overdue > 0) return h("span", { class: "pill " + (i.days_overdue > 60 ? "bad" : "warn") }, plural(i.days_overdue, "day", "days") + " overdue");
  return h("span", { class: "pill plain" }, "Due " + day(i.due_date));
}
function plain(payload) {
  app.replaceChildren();
  if (!payload || payload.ok === false) {
    app.append(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || "Otis could not load receivables.")));
    return;
  }
  const data = payload.data, demo = payload.demo === true, cur = data.currency;
  const card = h("div", { class: "card" });
  card.append(
    h("div", { class: "eyebrow" }, "Outstanding"),
    h("div", { class: "big" }, money(data.outstanding_minor, cur)),
    h("div", { class: "sub" }, data.open_invoices
      ? [plural(data.open_invoices, "open invoice", "open invoices"), data.overdue_minor > 0 ? money(data.overdue_minor, cur) + " overdue" : "nothing overdue"].join(" · ")
      : "Every issued invoice is paid in full.")
  );
  if (data.outstanding_minor > 0) {
    const bar = h("div", { class: "bar", role: "img", "aria-label": data.buckets.filter(b => b.amount_minor).map(b => b.label + ": " + money(b.amount_minor, cur)).join(", ") });
    for (const b of data.buckets) if (b.amount_minor > 0) bar.append(h("span", { class: "b-" + b.key, style: "flex:" + b.amount_minor }));
    const legend = h("div", { class: "aging" });
    for (const b of data.buckets) if (b.amount_minor > 0) legend.append(h("span", {}, h("i", { class: "b-" + b.key }), b.label + " " + money(b.amount_minor, cur)));
    card.append(bar, legend);
  }
  if (data.invoices && data.invoices.length) {
    const list = h("ul", { class: "list" });
    for (const i of data.invoices.slice(0, MAX)) {
      const label = i.display_number ? "invoice " + i.display_number : "the invoice";
      list.append(h("li", {},
        h("div", { class: "grow" }, h("div", { class: "name" }, i.client_name), h("div", { class: "sub" }, (i.display_number || "Invoice") + " · ", dueText(i))),
        h("div", { class: "amount num" }, money(i.balance_minor, cur)),
        demo ? null : i.days_overdue > 0
          ? askButton("Remind", "Draft a payment reminder to " + i.client_name + " for " + label + " in Otis. Show it to me before sending.", { "aria-label": "Draft a reminder for " + label })
          : askButton("Paid?", "Record a payment against " + label + " for " + i.client_name + " in Otis.", { "aria-label": "Record a payment for " + label })));
    }
    card.append(list);
    const more = data.invoices.length - MAX + (data.more_invoices || 0);
    if (more > 0) card.append(h("div", { class: "note" }, plural(more, "more open invoice", "more open invoices") + ". Ask in the chat to see them all."));
  } else if (data.clients && data.clients.length) {
    const list = h("ul", { class: "list" });
    for (const c of data.clients.slice(0, MAX)) {
      const parts = data.buckets.filter(b => c.buckets && c.buckets[b.key] > 0).map(b => b.label.replace(" overdue", "") + " " + money(c.buckets[b.key], cur));
      list.append(h("li", {},
        h("div", { class: "grow" }, h("div", { class: "name" }, c.name), h("div", { class: "sub" }, parts.join(" · "))),
        h("div", { class: "amount num" }, money(c.outstanding_minor, cur))));
    }
    card.append(list);
  }
  if (!demo && data.clients && data.clients.length) card.append(h("div", { class: "actions" },
    askButton("Client statement", "Show the statement of account for " + data.clients[0].name + " in Otis.")));
  card.append(h("div", { class: "note" }, (demo ? "Demo account: Northstar Studio's records are fictional. " : "") + "As of " + day(data.as_of) + ". Balances reflect reported payments."));
  app.append(card);
}
let current = null, aged = null;
function render(payload) {
  current = payload;
  plain(payload);
  if (!payload || payload.ok === false) return;
  if (!payload.data.invoices) {
    aged = null;
    if (payload.data.outstanding_minor > 0) Promise.all([G.work(payload), G.pages("invoices_list", { status: "issued" })]).then(([W, invoices]) => { if (current === payload) { aged = () => aging(payload, W, invoices); aged(); } }).catch(() => {});
    return;
  }
  Promise.all([G.work(payload), G.pages("invoices_list", { status: "issued" }), G.pages("payments_list")])
    .then(([W, invoices, payments]) => { if (current === payload) year(payload, W, invoices, payments); }).catch(() => {});
}
otis.onResult(render);
P.onWidth(() => { if (aged && current && !current.data.invoices) aged(); });

function year(payload, W, invoices, payments) {
  const data = payload.data, cur = data.currency, t = data.as_of, from = G.add(t, -364);
  const only = otis.args && otis.args.client_id;
  const paidDay = {}, paidSum = {};
  for (const p of payments) if (!p.reversed_on) { paidSum[p.invoice_id] = (paidSum[p.invoice_id] || 0) + p.amount_minor; if (!paidDay[p.invoice_id] || p.received_on > paidDay[p.invoice_id]) paidDay[p.invoice_id] = p.received_on; }
  const openIds = new Set(data.invoices.map(i => i.invoice_id));
  const list = invoices.filter(i => !only || i.client_id === only).map(i => {
    const o = data.invoices.find(x => x.invoice_id === i.id);
    const isOpen = openIds.has(i.id) || (i.balance_minor > 0 && !o);
    return { id: i.id, n: i.display_number || "Invoice", c: i.client_id, issued: i.issued_on || G.localDay(i.issued_at), due: i.due_date,
      paid: isOpen ? null : paidDay[i.id] || null, open: isOpen, amount: isOpen ? (o ? o.balance_minor : i.balance_minor) : i.total_minor, late: o ? o.days_overdue : Math.max(0, G.between(i.due_date, t)) };
  });
  const open = list.filter(i => i.open), late = open.filter(i => i.due < t);
  const paid = list.filter(i => !i.open && i.paid && i.paid >= from);
  // Open invoices most overdue first, then the paid ones, newest first.
  open.sort((a, b) => b.late - a.late || b.amount - a.amount);
  const shown = open.concat(paid.sort((a, b) => b.paid.localeCompare(a.paid))).filter(i => i.open || i.issued >= from);
  const demo = payload.demo === true;
  const ev = {};
  const push = (d, k, i) => { (ev[d] = ev[d] || []).push([k, i]); };
  for (const i of shown) { push(i.issued, "issued", i); if (i.paid) push(i.paid, "paid", i); else if (i.open) push(i.due, "due", i); }
  const lastDue = open.reduce((a, i) => i.due > a ? i.due : a, t);
  const to = lastDue > G.add(t, 56) ? G.add(t, 56) : lastDue, start = G.add(to, -364) > from ? G.add(to, -364) : from;
  const root = h("div", { class: "card" }), link = G.linker(root);
  const verb = { issued: "issued", paid: "paid" };
  const g = G.mini(G.days(start, to), d => {
    if (d < start) return { cls: "future" };
    const e = ev[d];
    const owing = !e && d < t && open.some(i => i.due < d);
    if (!e) return owing ? { cls: "owing" } : d > t ? { cls: "plan" + (G.dow(d) > 4 ? " we" : "") } : {};
    const [k, i] = e[e.length - 1];
    if (k === "due") return { cls: d < t ? "late" : "duesoon" };
    if (k === "paid") return { bg: G.cc(W.slot(i.c)) };
    return { cls: "issued", bg: "transparent", ring: G.cc(W.slot(i.c)) };
  }, { link, label: "Invoices issued, paid and due, one square a day" });
  const rows = shown.slice(0, 10).map(i => {
    const li = h("li", {}, h("i", { class: "gsq", style: "background:" + G.cc(W.slot(i.c)) }), h("span", { class: "name grow" }, i.n + " · " + (W.names[i.c] || "Client")),
      h("span", { class: "muted" }, i.paid ? "paid " + G.sd(i.paid) : i.due < t ? G.plural(G.between(i.due, t), "day", "days") + " late" : "due " + G.sd(i.due)),
      h("span", { class: "num amt" + (i.open ? "" : " muted") }, money(i.amount, cur)),
      i.open && !demo ? (i.due < t
        ? askButton("Remind", "Draft a payment reminder to " + (W.names[i.c] || "the client") + " for invoice " + i.n + " in Otis. Show it to me before sending.", { "aria-label": "Draft a reminder for " + i.n })
        : askButton("Paid?", "Record a payment against invoice " + i.n + " for " + (W.names[i.c] || "the client") + " in Otis.", { "aria-label": "Record a payment for " + i.n })) : null);
    return G.linked(li, [i.issued, i.paid || i.due], link);
  });
  const overdue = late.reduce((a, i) => a + i.amount, 0), openSum = open.reduce((a, i) => a + i.amount, 0);
  root.append(h("div", { class: "eyebrow" }, "Receivables"), h("div", { class: "big" }, money(data.outstanding_minor, cur)),
    h("div", { class: "tiles" },
      G.tile("Overdue", overdue ? h("span", { class: "bad" }, money(overdue, cur)) : money(0, cur), G.plural(late.length, "invoice", "invoices")),
      G.tile("Open", money(openSum, cur), G.plural(open.length, "invoice", "invoices")),
      G.tile("Paid since " + G.sd(from), money(paid.reduce((a, i) => a + i.amount, 0), cur), G.plural(paid.length, "invoice", "invoices"))),
    G.more([h("b", {}, G.plural(open.length, "invoice", "invoices")), (open.length === 1 ? " is open" : " are open") + (late.length ? ", " + late.length + " of them late" : "") + ". See when each was issued, paid and due."],
      [g, G.legend([G.key("", "Issued", "issued"), G.key(G.cc(1), "Paid"), G.key("", "Due, still open", "late"), G.key("", "Days overdue", "owing")])], true),
    h("ul", { class: "list" }, rows));
  if (shown.length > 10) root.append(h("div", { class: "note" }, G.plural(shown.length - 10, "more invoice", "more invoices") + ". Ask in the chat to see them all."));
  if (!demo && data.clients && data.clients.length) root.append(h("div", { class: "actions" },
    late.length ? askButton("Draft reminders", "Draft payment reminders in Otis for my overdue invoices. Show each to me before sending.") : null,
    askButton("Client statement", "Show the statement of account for " + data.clients[0].name + " in Otis.")));
  root.append(h("div", { class: "note" }, (demo ? "Demo account: Northstar Studio's records are fictional. " : "") + "As of " + day(data.as_of) + ". Balances reflect reported payments."));
  app.replaceChildren(root);
}

// Who owes you, by age (aging_report).
const AGES = [["1_30", 30, 12, "1–30"], ["31_60", 60, 24, "31–60"], ["61_90", 90, 40, "61–90"], ["90_plus", Infinity, 58, "Over 90"]];
function aging(payload, W, invoices) {
  const d = payload.data, cur = d.currency, t = d.as_of, demo = payload.demo === true, only = otis.args && otis.args.client_id, small = P.narrow(), SHOWN = 8;
  const open = invoices.filter(i => i.balance_minor > 0 && (!only || i.client_id === only)), late = open.filter(i => i.due_date < t), red = v => G.tint("var(--o-danger)", v);
  const oldest = open.reduce((a, i) => i.due_date < a ? i.due_date : a, t), furthest = open.reduce((a, i) => i.due_date > a ? i.due_date : a, t);
  // About ten months, longer when an invoice is older, and never more than a year with the days ahead.
  const to = furthest > G.add(t, 56) ? G.add(t, 56) : G.add(furthest, 6), floor = G.add(to, -330), wish = G.add(t, -245), from = (oldest < wish ? (oldest > floor ? oldest : floor) : wish).slice(0, 7) + "-01";
  const age = x => { const n = G.between(x, t); return n > 0 && x >= oldest ? AGES.find(a => n <= a[1]) : null; };
  const ev = open.map(i => ({ d: i.due_date, v: 1, id: i.client_id, c: G.cc(W.slot(i.client_id)), say: (W.names[i.client_id] || "Client") + " " + (i.display_number || "invoice") + ", " + money(i.balance_minor, cur) + (i.due_date < t ? ", " + G.plural(G.between(i.due_date, t), "day", "days") + " late" : ", due") }));
  const months = []; for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = G.add(m + "-28", 7).slice(0, 7)) months.push({ period: m });
  const root = h("div", { class: "card" + (small ? " narrow" : "") }), ro = h("div", { class: "readout" }), used = AGES.filter(a => d.buckets.some(b => b.key === a[0] && b.amount_minor));
  root.append(h("div", { class: "head" }, h("div", { class: "eyebrow" }, "Who owes you, by age"), h("div", { class: "muted" }, "As of " + day(t))), h("div", { class: "big" }, P.amount(d.outstanding_minor, cur)), h("div", { class: "sub" }, G.plural(d.open_invoices, "open invoice", "open invoices")),
    h("div", { class: "tiles" }, G.tile("Overdue", d.overdue_minor ? h("span", { class: "bad" }, P.amount(d.overdue_minor, cur)) : money(0, cur)), G.tile("Not yet due", P.amount(d.outstanding_minor - d.overdue_minor, cur)),
      G.tile(small ? "Longest" : "Longest overdue", late.length ? G.plural(G.between(oldest, t), "day", "days") : "None")),
    G.legend(G.clientKeys(W, d.clients.map(c => c.client_id)).concat(used.map((a, i) => G.key(red(a[2]), a[3] + (i ? "" : " days late"))))),
    P.days({ title: "Open invoices on the day they were due", from, to, currency: cur, periods: months }, ev, { link: G.linker(root), readout: ro, idle: "Each open invoice is on the day it was due.", today: t, zone: x => { const a = age(x); return a ? red(a[2]) : null; } }), ro,
    P.table([["Client"], ["Not due"], ["Late", "slim"], ...used.map(a => [a[3], "wide"]), ["Owes"]], d.clients.slice(0, SHOWN).map(c => P.lightDays(root, h("tr", {}, h("td", {}, P.dot(G.cc(W.slot(c.client_id))), c.name),
      P.cell(c.buckets.current ? P.amount(c.buckets.current, cur) : ""), P.cell(c.overdue_minor ? P.amount(c.overdue_minor, cur) : "", "slim"), used.map(a => P.cell(c.buckets[a[0]] ? P.amount(c.buckets[a[0]], cur) : "", "wide")), P.cell(h("b", {}, P.amount(c.outstanding_minor, cur)))), ev.filter(e => e.id === c.client_id).map(e => e.d))), true));
  if (d.clients.length > SHOWN) root.append(h("div", { class: "note" }, G.plural(d.clients.length - SHOWN, "more client", "more clients") + ". Ask in the chat to see them all."));
  const outside = open.filter(i => i.due_date < from || i.due_date > to).length;
  if (outside) root.append(h("div", { class: "note" }, G.plural(outside, "invoice is", "invoices are") + " due outside the days drawn."));
  if (!demo) root.append(h("div", { class: "actions" }, late.length ? askButton("Draft reminders", "Draft payment reminders in Otis for my overdue invoices. Show each to me before sending.") : null,
    d.clients.length ? askButton("Client statement", "Show the statement of account for " + d.clients[0].name + " in Otis.") : null));
  root.append(h("div", { class: "note" }, (demo ? "Demo account: Northstar Studio's records are fictional. " : "") + "Balances reflect reported payments."));
  app.replaceChildren(root); P.settle(root);
}
`;

export const receivablesView = (version: string) => viewDocument("Receivables", version, styles, script);
