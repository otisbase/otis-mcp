import { recordView } from "./records";

/*
 * Payment: an inline card for payment_record, payment_get and payment_reverse. The amount, how much of its invoice is
 * paid with this payment in the client's full colour and earlier ones lighter, then every payment on the invoice and
 * what is left. A reversed payment stays in the list, marked, and out of the bar.
 */
const styles = String.raw`
.meter{display:flex;gap:2px}
.meter i{border-radius:3px}
tr.gone td{color:var(--o-text3)}
`;

const script = String.raw`
const SHOWN = 8;
function timing(p, due) {
  const n = G.between(due, p.received_on), past = due <= G.today(null);
  return n > 0 ? G.plural(n, "day", "days") + " after it was due" : n < 0 ? G.plural(-n, "day", "days") + " before it " + (past ? "was" : "is") + " due" : "on the day it was due";
}
R.show("Otis could not load this payment.", (d, extra, payload) => {
  const inv = extra.invoice, W = extra.work, reversed = !!d.reversed_on, cur = d.currency;
  const label = reversed ? R.args().reason ? "Payment reversed" : "Reversed payment" : R.saved() ? "Payment saved" : "Payment";
  const facts = [["Received", day(d.received_on) + (inv && !reversed ? ", " + timing(d, inv.due_date) : "")], reversed ? ["Reversed", day(d.reversed_on) + (d.reversal_reason ? ": " + d.reversal_reason : "")] : null];
  if (!inv) return [R.head(label, reversed ? ["Reversed", "plain"] : null), R.big(money(d.amount_minor, cur)), G.facts([...facts, ["Reference", d.reference]])];
  const left = inv.balance_minor, colour = W ? G.cc(W.slot(inv.client_id)) : "var(--g-ink)";
  const all = (extra.payments || [d]).slice().sort((a, b) => a.received_on.localeCompare(b.received_on)), counted = all.filter(p => !p.reversed_on);
  const part = (minor, bg) => h("i", { style: "width:" + minor / inv.total_minor * 100 + "%;background:" + bg });
  // The latest payments, always with the one this card is about.
  let shown = all.slice(-SHOWN); if (!shown.some(p => p.id === d.id)) shown = all.filter(p => p.id === d.id).concat(shown.slice(1));
  const today = G.today(payload);
  return [R.head(label + " · " + inv.client_snapshot.name, reversed ? ["Reversed", "plain"] : left > 0 ? ["Part paid", "warn"] : ["Paid in full", "ok"]), R.big(money(d.amount_minor, cur)),
    h("div", { class: "meter", role: "img", "aria-label": Math.round((inv.total_minor - left) / inv.total_minor * 100) + "% of the invoice is settled" },
      counted.map(p => part(p.amount_minor, p.id === d.id ? colour : G.tint(colour, 45))), inv.credited_minor ? part(inv.credited_minor, G.gray(30)) : null),
    G.facts([["Invoice", (inv.display_number || "Invoice") + " for " + money(inv.total_minor, cur)], ...facts,
      inv.credited_minor ? ["Credited", money(inv.credited_minor, cur)] : null,
      left > 0 ? ["Still due", money(left, cur) + (inv.due_date < today ? ", due since " : " by ") + day(inv.due_date)] : null]),
    R.table([["Received"], ["Reference"], ["Amount", "r"]], shown.map(p => h("tr", { class: p.reversed_on ? "gone" : p.id === d.id ? "saved" : null },
      h("td", { class: "muted num" }, G.sd(p.received_on)), h("td", {}, p.reference, p.reversed_on ? h("div", { class: "muted" }, "Reversed " + G.sd(p.reversed_on)) : null), h("td", { class: "r num" }, money(p.amount_minor, cur))))),
    R.total("Left to pay", money(left, cur)),
    all.length > shown.length ? h("div", { class: "note" }, G.plural(all.length - shown.length, "earlier payment", "earlier payments") + ". Ask in the chat to see them all.") : null];
}, async (d, payload) => {
  const [invoice, payments, work] = await Promise.all([R.read("invoice_get", { invoice_id: d.invoice_id }), R.list("payments_list", { invoice_id: d.invoice_id }), R.work(payload)]);
  return invoice ? { invoice, payments: payments && payments.some(p => p.id === d.id) ? payments : null, work } : null;
});
`;

export const paymentView = recordView("Payment", styles, script);
