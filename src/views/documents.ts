import { documentStyles } from "./invoice";
import { viewDocument } from "./shell";
import { gridScript, gridStyles } from "./grid";

/*
 * Documents: estimates, credit notes and client statements in the same standard design as the invoice. Inline it is
 * a summary card; "Open full document" shows the whole document, fullscreen where the host allows it. Built only
 * from the record's own snapshots. Issuing, accepting and invoicing stay chat steps, so the buttons only ask.
 *
 * A client statement's summary: three tiles (invoiced, paid, work not invoiced yet), the
 * client's work behind one sentence with each invoice's day ringed and each payment's day dotted, then the
 * statement itself (brought forward, charged, paid and the running balance), each row lighting up its day.
 */
const script = gridScript + String.raw`
const app = document.getElementById("app");
const G = window.otisGrid;
let payload = null, expanded = false;
const TREATMENTS = { zero_rated: "Zero-rated", exempt: "Exempt", out_of_scope: "Outside the scope of tax", reverse_charge: "Reverse charge", not_registered: "Not registered for tax" };
const kindOf = d => d.entries && "opening_balance_minor" in d ? "statement" : d.valid_until ? "estimate" : "credit_note";

const ESTIMATE = { draft: ["Draft", "plain"], issued: ["Waiting for answer", "info"], accepted: ["Accepted", "ok"], declined: ["Declined", "bad"], cancelled: ["Cancelled", "plain"], invoiced: ["Invoiced", "ok"] };
function head(d, kind) {
  if (kind === "statement") return { title: "Statement · " + d.client.name, name: d.client.name, amount: d.closing_balance_minor, label: d.closing_balance_minor > 0 ? ["Owes", "warn"] : d.closing_balance_minor < 0 ? ["In credit", "info"] : ["Settled", "ok"],
    sub: day(d.from) + " – " + day(d.to) + " · " + d.entries.length + " entries" };
  if (kind === "estimate") return { title: d.display_number ? "Estimate " + d.display_number : "Draft estimate", name: d.client_snapshot.name, amount: d.total_minor, label: ESTIMATE[d.status] || [d.status, "plain"],
    sub: d.status === "cancelled" ? (d.cancelled_reason || "Cancelled") : "Valid until " + day(d.valid_until) };
  return { title: "Credit note " + d.display_number, name: d.client_snapshot.name, amount: d.amount_minor, label: ["Issued", "plain"],
    sub: "For invoice " + (d.invoice_display_number || "") + " · " + (d.applied_minor >= d.amount_minor ? "applied to the invoice" : money(d.amount_minor - d.applied_minor, d.currency) + " kept as client credit") };
}

function statementSummary(d, demo) {
  const cur = d.currency, SHOWN = 8, root = h("div", { class: "card" }), link = G.linker(root);
  const charges = d.entries.filter(e => e.amount_minor > 0 && e.kind === "invoice"), pays = d.entries.filter(e => e.kind === "payment" || e.kind === "credit");
  const unbilled = h("span", {}, "…"), unbilledSub = h("span");
  root.append(h("div", { class: "head" }, h("div", { class: "eyebrow" }, "Statement · " + d.client.name), h("div", { class: "muted" }, day(d.from) + " – " + day(d.to))),
    h("div", { class: "big" }, money(d.closing_balance_minor, cur)),
    h("div", { class: "tiles" },
      G.tile("Invoiced", money(charges.reduce((a, e) => a + e.amount_minor, 0), cur), G.plural(charges.length, "invoice", "invoices")),
      G.tile("Paid", money(-pays.reduce((a, e) => a + e.amount_minor, 0), cur), G.plural(pays.length, "payment", "payments")),
      G.tile("Not invoiced yet", unbilled, unbilledSub)));
  const gridSlot = h("div");
  root.append(gridSlot);
  const shown = d.entries.slice(-SHOWN), earlier = d.entries.length - shown.length;
  const opening = earlier ? d.entries[earlier - 1].balance_minor : d.opening_balance_minor;
  root.append(h("table", { class: "lines" },
    h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Item"), h("th", { class: "r" }, "Charged"), h("th", { class: "r" }, "Paid"), h("th", { class: "r" }, "Balance"))),
    h("tbody", {}, h("tr", {}, h("td"), h("td", { class: "muted" }, earlier ? "Brought forward, " + G.plural(earlier, "earlier item", "earlier items") : "Opening balance"), h("td"), h("td"), h("td", { class: "r num muted" }, money(opening, cur))),
      shown.map(e => G.linked(h("tr", {}, h("td", { class: "muted num" }, G.sd(e.date)), h("td", {}, e.description.replace(/, due \d{4}-\d{2}-\d{2}$/, "")),
        h("td", { class: "r num" }, e.amount_minor > 0 ? money(e.amount_minor, cur) : ""), h("td", { class: "r num" }, e.amount_minor < 0 ? money(-e.amount_minor, cur) : ""),
        h("td", { class: "r num" }, money(e.balance_minor, cur))), e.date, link)))),
    h("div", { class: "tot" }, h("span", {}, d.closing_balance_minor < 0 ? "Client credit" : "Balance due"), h("span", { class: "num" }, money(Math.abs(d.closing_balance_minor), cur))));
  const actions = h("div", { class: "actions" }, h("button", { type: "button", class: "primary", onclick: async () => {
    if (otis.canFullscreen()) { try { await otis.fullscreen(true); return; } catch {} }
    expanded = !expanded; draw();
  } }, expanded ? "Hide full statement" : "Open full statement"));
  root.append(actions);
  if (d.offer) root.append(h("div", { class: "note" }, "This shows the last 30 days. Ask in the chat for the full history."));
  if (demo) root.append(h("div", { class: "note" }, "Demo account: Northstar Studio's records are fictional."));
  const shownPayload = payload;
  G.work(payload).then(W => {
    if (shownPayload !== payload) return;
    const id = d.client.id, mine = W.rows.filter(x => x.c === id);
    const open = mine.reduce((a, x) => a + x.u, 0), rates = [...new Set(mine.filter(x => x.u > 0.01 && x.rate).map(x => x.rate))];
    unbilled.textContent = G.hw(open);
    if (rates.length === 1) unbilledSub.textContent = "at " + money(rates[0], cur) + " an hour";
    // At least 13 weeks, at most a year, ending with the statement.
    const to = d.to, from = d.from > G.add(to, -90) ? G.add(to, -90) : d.from < G.add(to, -364) ? G.add(to, -364) : d.from;
    const map = W.byDay(x => x.c === id && x.d >= from && x.d <= to);
    const inv = new Set(d.entries.filter(e => e.kind === "invoice").map(e => e.date)), pay = new Set(pays.map(e => e.date));
    const colour = G.cc(W.slot(id));
    const hours = [...map.values()].reduce((a, x) => a + x.t, 0);
    const g = G.mini(G.days(from, to), dd => {
      if (dd < from || dd > to) return { cls: "future" };
      const x = map.get(dd), a = x ? G.alpha(x.t, W.scale) : 0;
      return { bg: x ? (x.u > 0.01 ? G.tint(colour, a) : G.gray(Math.round(a * 0.38))) : null, cls: (inv.has(dd) ? "ring" : "") + (pay.has(dd) ? " paydot" : "") };
    }, { link, label: d.client.name + ", one square a day" });
    gridSlot.replaceChildren(G.more(["Work for " + d.client.name + " since " + G.sd(from) + ": ", h("b", {}, G.hw(hours)), ", " + G.plural(d.entries.filter(e => e.kind === "invoice" && e.date >= from && e.date <= to).length, "invoice", "invoices") + " and " + G.plural(pays.filter(e => e.date >= from && e.date <= to).length, "payment", "payments") + "."],
      [g, G.legend([G.key(colour, "Not invoiced"), G.key(G.gray(30), "Invoiced"), G.key("", "Invoice issued", "ring"), G.key("", "Payment", "paydot")])], false));
  }).catch(() => { unbilled.textContent = "—"; });
  return root;
}

function summary(d, kind, demo) {
  if (kind === "statement") return statementSummary(d, demo);
  const x = head(d, kind), cur = d.currency;
  const card = h("div", { class: "card" },
    h("div", { class: "top" }, h("span", { class: "eyebrow grow" }, x.title), h("span", { class: "pill " + x.label[1] }, x.label[0])),
    h("div", { class: "name" }, x.name), h("div", { class: "big" }, money(x.amount, cur)), h("div", { class: "sub" }, x.sub));
  const actions = h("div", { class: "actions" }, h("button", { type: "button", class: "primary", onclick: async () => {
    if (otis.canFullscreen()) { try { await otis.fullscreen(true); return; } catch {} }
    expanded = !expanded; draw();
  } }, expanded ? "Hide full document" : "Open full document"));
  if (!demo && kind === "estimate" && d.status === "issued") actions.append(askButton("Client accepted", "The client accepted estimate " + d.display_number + ". Record it in Otis and draft the invoice."));
  if (!demo && kind === "estimate" && d.status === "draft") actions.append(askButton("Issue", "Issue estimate for " + d.client_snapshot.name + " in Otis. Show me the total to approve first."));
  card.append(actions);
  if (demo) card.append(h("div", { class: "note" }, "Demo account: Northstar Studio's records are fictional."));
  return card;
}

function parties(b, c, metaRows) {
  const regs = (b.tax_profile && b.tax_profile.registrations) || [];
  return [h("div", { class: "parties" },
    h("div", {}, h("div", { class: "label" }, "From"), h("div", { class: "pre" }, b.billing_address || b.name), regs.map(r => h("div", { class: "sub" }, "Tax ID " + r.number + " (" + r.jurisdiction + ")"))),
    h("dl", { class: "meta" }, metaRows.filter(Boolean).map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]))),
    h("div", { class: "billto" }, h("div", { class: "label" }, "For"), h("div", { class: "name" }, c.name),
      c.billing_address ? h("div", { class: "pre sub" }, c.billing_address) : null, c.email ? h("div", { class: "sub" }, c.email) : null, (c.tax_ids || []).map(t => h("div", { class: "sub" }, "Tax ID " + t)))];
}

function documentView(d, kind, demo) {
  const cur = d.currency, row = (label, value, grand) => h("div", grand ? { class: "grand" } : {}, h("span", {}, label), h("span", { class: "num" }, value));
  let body;
  if (kind === "estimate") {
    const taxed = d.lines.some(l => l.taxes && l.taxes.length);
    body = [parties(d.business_snapshot, d.client_snapshot, [d.display_number ? ["Estimate", d.display_number] : ["Status", "Draft, not issued"], d.issued_at ? ["Issued", day(d.issued_on || d.issued_at)] : null, ["Valid until", day(d.valid_until)]]),
      h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Description"), h("th", { class: "r" }, "Quantity"), taxed ? h("th", { class: "r" }, "Tax") : null, h("th", { class: "r" }, "Amount"))),
        h("tbody", {}, d.lines.map(l => h("tr", {}, h("td", {}, l.description), h("td", { class: "r num" }, l.quantity + " " + l.unit + (l.rate_minor ? " × " + money(l.rate_minor, cur) : "")),
          taxed ? h("td", { class: "r num" }, (l.taxes || []).map(t => t.name + " " + t.rate_ppm / 10000 + "%").join(", ")) : null, h("td", { class: "r num" }, money(l.amount_minor, cur)))))),
      h("div", { class: "totals" }, row("Subtotal", money(d.subtotal_minor, cur)), d.discount_minor ? row("Discount", "−" + money(d.discount_minor, cur)) : null,
        d.tax_minor ? row("Tax", money(d.tax_minor, cur)) : null, row("Total", money(d.total_minor, cur), true)),
      h("div", { class: "foot" }, [...new Set(d.lines.map(l => l.tax).filter(t => t && t.treatment !== "taxable").map(t => (TREATMENTS[t.treatment] || t.treatment) + ". " + t.reason))].map(n => h("div", {}, n)),
        d.note ? h("div", { class: "pre" }, d.note) : null, d.response ? h("div", {}, (d.response.accepted ? "Accepted " : "Declined ") + day(d.response.on) + (d.response.note ? ": " + d.response.note : "")) : null)];
  } else if (kind === "credit_note") {
    body = [parties(d.business_snapshot, d.client_snapshot, [["Credit note", d.display_number], ["Issued", day(d.issued_on || d.issued_at)], ["For invoice", d.invoice_display_number || ""]]),
      h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Reason"), h("th", { class: "r" }, "Amount"))), h("tbody", {}, h("tr", {}, h("td", { class: "pre" }, d.reason), h("td", { class: "r num" }, money(d.amount_minor, cur))))),
      h("div", { class: "totals" }, d.tax_minor ? row("Before tax", money(d.net_minor, cur)) : null, d.tax_minor ? row("Tax", money(d.tax_minor, cur)) : null, row("Credit", money(d.amount_minor, cur), true),
        row("Applied to the invoice", money(d.applied_minor, cur)), d.amount_minor > d.applied_minor ? row("Kept as credit", money(d.amount_minor - d.applied_minor, cur)) : null)];
  } else {
    body = [h("div", { class: "parties" }, h("div", {}, h("div", { class: "label" }, "Statement for"), h("div", { class: "name" }, d.client.name), d.client.billing_address ? h("div", { class: "pre sub" }, d.client.billing_address) : null),
        h("dl", { class: "meta" }, h("dt", {}, "From"), h("dd", {}, day(d.from)), h("dt", {}, "To"), h("dd", {}, day(d.to)))),
      h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Details"), h("th", { class: "r" }, "Amount"), h("th", { class: "r" }, "Balance"))),
        h("tbody", {}, h("tr", {}, h("td", {}, day(d.from)), h("td", {}, "Opening balance"), h("td", {}), h("td", { class: "r num" }, money(d.opening_balance_minor, cur))),
          d.entries.map(e => h("tr", {}, h("td", {}, day(e.date)), h("td", {}, e.description, h("div", { class: "sub muted" }, e.reference)), h("td", { class: "r num" }, money(e.amount_minor, cur)), h("td", { class: "r num" }, money(e.balance_minor, cur)))))),
      h("div", { class: "totals" }, d.closing_balance_minor < 0 ? row("Client credit", money(-d.closing_balance_minor, cur), true) : row("Balance due", money(d.closing_balance_minor, cur), true)), h("div", { class: "foot" }, h("div", {}, d.notice))];
  }
  const word = kind === "statement" ? "STATEMENT" : kind === "estimate" ? "ESTIMATE" : "CREDIT NOTE";
  const businessName = kind === "statement" ? d.business_name : d.business_snapshot.name;
  return h("article", { class: "doc", "aria-label": head(d, kind).title },
    h("div", { class: "row" }, h("div", { class: "grow" }, h("h1", {}, businessName)), h("div", { class: "eyebrow" }, word)), body,
    demo ? h("div", { class: "foot" }, h("div", { class: "muted" }, "Demo account: Northstar Studio's records are fictional.")) : null);
}

function draw() {
  app.replaceChildren();
  if (!payload || payload.ok === false) { app.append(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || "Otis could not load this document."))); return; }
  const d = payload.data, demo = payload.demo === true, kind = kindOf(d);
  if (otis.context.displayMode === "fullscreen") {
    app.append(h("div", { class: "actions", style: "max-width:820px;margin:0 auto 12px" }, h("button", { type: "button", onclick: () => otis.fullscreen(false).catch(() => {}) }, "Back to the chat")), documentView(d, kind, demo));
    return;
  }
  app.append(summary(d, kind, demo));
  if (expanded) app.append(documentView(d, kind, demo));
}
otis.onResult(p => { payload = p; draw(); });
otis.onContext(() => { if (payload) draw(); });
`;

export const documentsView = (version: string) => viewDocument("Document", version, documentStyles + gridStyles + ".tot{margin-top:0}", script);
