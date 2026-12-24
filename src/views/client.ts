import { recordView } from "./records";

/*
 * Client: an inline card for client_get, client_save and client_terms_set. A client without work or invoices shows
 * what is saved and what is still open, one row each. Once there is work or money it shows what they owe, what is
 * ready to invoice and their terms, their year as a grid, and their details. What Otis needs before it can invoice
 * them (country, state, business or consumer) is marked on both.
 */
const styles = String.raw`
.after{margin-top:14px;padding-top:4px;border-top:.5px solid var(--o-border2)}
.after+.rows{margin-top:8px}
@media (max-width:440px){.tiles{grid-template-columns:repeat(3,1fr);gap:6px}.tile{padding:9px}.tile .value{font-size:16px}}
`;

const script = String.raw`
const kindOf = c => { const who = { business: "Business", consumer: "Consumer" }[c.customer_type]; return who && c.country ? who + " in " + R.place(c) : who || (c.country ? R.place(c) : ""); };
const termsText = t => t.payment_days === 0 ? "Due when the invoice arrives" : G.plural(t.payment_days, "day", "days") + " from the invoice";
const rateText = r => money(r.rate_minor, r.currency) + (/^[aeio]|^hour/i.test(r.unit) ? " an " : " a ") + r.unit + ", " + r.name.toLowerCase();
// What stops an invoice for this client from being issued (taxBlockers in src/billing.ts).
const needed = c => [
  !c.country ? ["Country", "Needed before you invoice them", "needed", ["Add", "Add the country for " + c.name + " in Otis."]] : R.needsRegion(c) ? [c.country === "CA" ? "Province" : "State", "Needed before you invoice them", "needed", ["Add", "Add the " + (c.country === "CA" ? "province" : "state") + " for " + c.name + " in Otis."]] : null,
  c.customer_type === "unknown" ? ["Type", "Business or consumer? Needed before you invoice them", "needed", ["Set", "Set whether " + c.name + " is a business or a consumer in Otis."]] : null].filter(Boolean);

R.show("Otis could not load this client.", (given, extra, payload) => {
  const full = extra.client, d = full || given, args = R.args(), saved = R.saved();
  // client_terms_set answers with the terms alone; the client joins once read.
  if (!d.name) return [R.head("Payment terms saved"), R.big(given.terms && given.terms.payment_days !== undefined ? termsText(given.terms) : "Saved"), given.terms && given.terms.note ? R.sub(given.terms.note) : null];
  const isNew = saved && !args.client_id, terms = d.terms || {}, label = saved ? args.name ? "Client saved" : "Payment terms saved" : "Client";
  const pill = d.archived ? ["Archived", "plain"] : isNew ? ["New", "ok"] : full || !saved ? ["Active", "ok"] : null;
  const top = [R.head(label, pill), R.big(d.name), kindOf(d) ? R.sub(kindOf(d)) : null];
  const W = extra.work, mine = W ? W.byDay(r => r.c === d.id) : new Map(), known = full || !saved;
  const busy = known && (d.outstanding_minor > 0 || d.unbilled_minor > 0 || d.on_drafts_minor > 0 || mine.size > 0);
  // The contact who gets the invoices is the "Invoices go to" line; the others are people.
  const contacts = d.contacts || [], to = d.email || contacts.filter(c => c.receives_invoices && c.email).map(c => c.email).join(", ");
  const people = contacts.filter(c => !c.receives_invoices).map(c => c.name + (c.role ? ", " + c.role.toLowerCase() : "")).join("; ");
  const rates = (d.rates || []).map(rateText).join("; "), taxIds = (d.tax_ids || []).join(", ");
  if (!busy) return [...top, R.rows([
    to ? ["Invoices go to", to] : ["Invoices go to", "No email yet", "optional", ["Add", "Add an email address for " + d.name + " in Otis."]],
    d.billing_address ? ["Address", d.billing_address] : ["Address", "Not added. It goes on their invoices.", "optional", ["Add", "Add a billing address for " + d.name + " in Otis."]],
    ...needed(d),
    taxIds ? ["Tax ID", taxIds] : null,
    people ? ["People", people] : null,
    terms.payment_days !== undefined ? ["Payment terms", termsText(terms) + (terms.note ? ". " + terms.note : "")] : known || isNew ? ["Payment terms", "Not set. You choose a due date each time.", "optional", ["Set terms", "Set payment terms for " + d.name + " in Otis."]] : null,
    rates ? ["Rate", rates] : known || isNew ? ["Rate", "Not set", "optional", ["Set rate", "Set a rate for " + d.name + " in Otis."]] : null])];

  const late = d.overdue_minor > 0, ready = extra.ready, items = ready && W ? ready.items - W.rows.filter(r => r.c === d.id && r.ready > 0).length : 0;
  const readySub = d.unbilled_minor > 0 && ready ? [Number(ready.hours) ? G.hw(Number(ready.hours)) : "", items > 0 ? G.plural(items, Number(ready.hours) ? "other item" : "item", Number(ready.hours) ? "other items" : "items") : ""].filter(Boolean).join(", ") : d.on_drafts_minor > 0 ? money(d.on_drafts_minor, d.currency) + " on drafts" : null;
  const tiles = h("div", { class: "tiles" },
    G.tile("Owes you", h("span", { class: late ? "bad" : "" }, money(d.outstanding_minor, d.currency)), late ? extra.late ? G.plural(extra.late, "day", "days") + " late" : money(d.overdue_minor, d.currency) + " late" : d.open_invoices ? G.plural(d.open_invoices, "open invoice", "open invoices") : "nothing open"),
    G.tile("Ready to invoice", money(d.unbilled_minor, d.currency), readySub),
    terms.payment_days === undefined ? G.tile("Pays within", "Not set", "you choose each time") : G.tile("Pays within", terms.payment_days ? G.plural(terms.payment_days, "day", "days") : "At once", terms.payment_days ? "of the invoice" : "when it arrives"));
  const slot = W ? year(W, d, mine) : null, missing = needed(d);
  return [...top, tiles, slot,
    h("div", { class: "after" }, G.facts([to ? ["Invoices go to", to] : null, d.billing_address ? ["Address", d.billing_address] : null, taxIds ? ["Tax ID", taxIds] : null,
      rates ? ["Rate", rates] : null, people ? ["People", people] : null, args.note && terms.note ? ["Agreed", terms.note] : null])),
    missing.length ? R.rows(missing) : null,
    d.archived ? null : R.actions(d.unbilled_minor > 0 ? askButton("Draft invoice", "Draft an invoice for " + d.name + "'s unbilled work in Otis.", { class: "primary" }) : null,
      late ? askButton("Draft reminder", "Draft a payment reminder for " + d.name + ".") : null)];
}, async (d, payload) => {
  const id = d.client_id || d.id;
  const [client, owed, unbilled, work] = await Promise.all([R.saved() ? R.read("client_get", { client_id: id }) : d, R.read("receivables_summary", { client_id: id, limit: 1 }), R.read("unbilled_summary", { client_id: id }), R.work(payload)]);
  // The invoices come most overdue first.
  return { client, work, late: owed && owed.invoices && owed.invoices[0] ? owed.invoices[0].days_overdue : 0, ready: unbilled && unbilled.clients ? unbilled.clients.find(c => c.client_id === id) : null };
});
// The client's year, or their last six months on a phone.
function year(W, d, map) {
  const t = W.today, small = innerWidth < 440, from = G.add(t, small ? -181 : -364);
  const on = [...map.keys()].filter(x => x >= from && x <= t);
  if (!on.length) return null;
  const hours = on.reduce((a, x) => a + map.get(x).t, 0), colour = G.cc(W.slot(d.id));
  const grid = G.mini(G.days(from, t), x => {
    if (x > t || x < from) return { cls: "future" };
    const w = map.get(x); if (!w) return { say: [R.b(G.ld(x)), " · nothing"] };
    const a = G.alpha(w.t, W.scale);
    return { bg: w.u > .01 ? G.tint(colour, a) : G.gray(Math.round(a * .38)), say: [R.b(G.ld(x)), " · " + G.hw(w.t) + ", " + [...new Set(w.items.map(i => i.desc))].join(", ")] };
  }, { tip: true, label: d.name + ", " + (small ? "the last six months" : "the last year") + ", one square a day" });
  return G.more(["You logged ", R.b(G.hw(hours)), " on ", R.b(G.plural(on.length, "day", "days")), small ? " in the last six months." : " in the last year."], [grid, G.legend([G.key(colour, "Not invoiced"), G.key(G.gray(30), "Invoiced")])], true);
}
`;

export const clientView = recordView("Client", styles, script);
