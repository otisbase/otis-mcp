import { recordView } from "./records";

/*
 * Work and expenses: an inline card for billable_record, billable_get, expense_record and expense_get. Hours show the
 * client's last four weeks with this day ringed (two weeks on a phone) and everything ready to invoice for them. Other
 * work and expenses are a few lines.
 *
 * Several entries saved one call at a time would fill the chat with full cards. Assistants are told to save them in
 * one import_commit, which draws one card. Where they don't, a card that finds newer work saved within two minutes of
 * its own shrinks to one line, so only the last one stays whole.
 */
const styles = String.raw`
.one{font-size:13px}
.one .what{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

const script = String.raw`
const SHOWN = 8, TOGETHER = 120000, LOOK_AGAIN = 15000;
const STATE = { unbilled: ["Not invoiced", "info"], reserved: ["On a draft", "warn"], partial: ["Partly invoiced", "info"], invoiced: ["Invoiced", "ok"] };
const KIND = { time: "Work", expense: "Expense", ai_usage: "AI usage", fee: "Fee" };
const client = (W, id) => (W && W.names[id]) || "";
const label = (what, name) => what + (R.saved() ? " saved" : "") + (name ? " · " + name : "");

function expense(d, W) {
  const billed = d.billable_amount_minor, state = d.billable && d.billable.state;
  const pill = billed === undefined && !d.billable ? ["Not billed on", "plain"] : state && state !== "unbilled" ? STATE[state] : ["Billed back", "info"];
  const amount = billed !== undefined ? billed : d.billable ? d.billable.amount_minor : null, gap = amount === null ? 0 : amount - d.cost_minor;
  return [R.head(label("Expense", d.client_id ? client(W, d.client_id) : ""), pill), R.big(money(d.cost_minor, d.currency)), R.sub(d.description),
    G.facts([["Paid to", d.vendor], ["Day", G.longDay(d.incurred_on)], ["Category", d.category],
      amount !== null ? ["On the invoice", money(amount, d.currency) + (gap ? ", " + money(Math.abs(gap), d.currency) + (gap > 0 ? " more than it cost" : " less than it cost") : ", the full cost")] : null])];
}
function other(d, W) {
  const when = d.worked_on || d.recorded_on || G.localDay(d.recorded_at);
  return [R.head(label(KIND[d.kind], client(W, d.client_id)), STATE[d.state]), R.big(money(d.amount_minor, d.currency)), R.sub(d.description),
    G.facts([["Day", G.longDay(when)],
      d.unit === "expense" && d.quantity === "1" ? null : ["Quantity", Number(d.quantity).toLocaleString(otis.context.locale || undefined) + " " + d.unit + (Number(d.quantity) !== 1 && /[a-z]$/i.test(d.unit) && !/s$/i.test(d.unit) ? "s" : "") + (d.measurement ? ", " + d.measurement : "")],
      d.rate_minor && d.quantity !== "1" ? ["Rate", money(d.rate_minor, d.currency) + " each"] : null,
      d.cost_minor !== undefined ? ["Your cost", money(d.cost_minor, d.currency)] : null, left(d)])];
}
// What is still to invoice, once part of it is held or billed.
const left = d => d.state === "partial" ? ["Not invoiced yet", money(d.remaining_minor, d.currency)] : null;

function hours(d, W) {
  const n = G.hoursOf(d), when = d.worked_on || d.recorded_on || G.localDay(d.recorded_at), name = client(W, d.client_id);
  const top = [R.head(label("Work", name), STATE[d.state]), R.big(G.hrs(n)), R.sub(d.description),
    G.facts([["Day", G.longDay(when)], ["Amount", money(d.amount_minor, d.currency) + (d.rate_minor ? " at " + money(d.rate_minor, d.currency) + " an hour" : "")], left(d)])];
  if (!W) return top;
  const root = h("div"), link = G.linker(root), colour = G.cc(W.slot(d.client_id)), map = W.byDay(r => r.c === d.client_id), span = innerWidth < 440 ? 13 : 27;
  // The weeks end today, or with the week of an older day so its square always shows.
  const end = when < G.add(W.today, -span) ? G.add(when, 6 - G.dow(when)) : W.today;
  const strip = G.strip(G.days(G.add(end, -span), end).filter(x => x <= end), x => { const w = map.get(x); return Object.assign({ cls: x === when ? "ring" : "" }, w ? { bg: G.tint(colour, G.alpha(w.t, W.scale)), say: G.ld(x) + ", " + G.hw(w.t) } : {}); }, link);
  const open = W.rows.filter(r => r.c === d.client_id && r.ready > .01).reverse(), ready = open.reduce((a, r) => a + r.ready, 0);
  let shown = open.slice(0, SHOWN); const own = open.find(r => r.id === d.id); if (own && !shown.includes(own)) shown = shown.slice(0, SHOWN - 1).concat(own);
  root.append(...top, G.more(ready ? [name + " now has ", R.b(G.hw(ready)), " ready to invoice."] : ["Nothing is ready to invoice for " + name + "."], [strip], true));
  if (shown.length) root.append(R.table([["Date"], ["Work"], ["Hours", "r"], ["Amount", "r"]], shown.map(r => G.linked(h("tr", { class: r.id === d.id ? "saved" : null },
    h("td", { class: "muted num" }, G.sd(r.d)), h("td", {}, r.desc), h("td", { class: "r num" }, G.hrs(r.ready)), h("td", { class: "r num" }, money(r.left, d.currency))), r.d, link))));
  if (open.length > shown.length) root.append(h("div", { class: "note" }, G.plural(open.length - shown.length, "earlier entry", "earlier entries") + ". Ask in the chat to see them all."));
  const actions = shown.length ? R.actions(askButton("Draft invoice", "Draft an invoice for " + name + "'s unbilled work in Otis.", { class: "primary" })) : null;
  if (actions) root.append(actions);
  return root;
}
// One line for an entry that newer ones followed at once.
function line(d, W) {
  const spent = d.incurred_on !== undefined, name = client(W, d.client_id), n = spent ? 0 : G.hoursOf(d);
  return h("div", { class: "row one" }, h("i", { class: "gsq", style: "background:" + (n ? G.cc(W.slot(d.client_id)) : "var(--g-ink)") }), h("span", { class: "grow what" }, n ? R.b(G.hrs(n)) : null, (n ? " " : "") + d.description, name ? h("span", { class: "plain" }, " · " + name) : null),
    h("span", { class: "num" }, money(spent ? d.cost_minor : d.amount_minor, d.currency)));
}
function followed(d, W) {
  if (!W || !R.saved() || R.args().item_id || R.args().expense_id) return false;
  const own = W.items.find(i => i.id === (d.incurred_on !== undefined ? d.billable_id : d.id)); if (!own || !own.recorded_at) return false;
  const at = Date.parse(own.recorded_at);
  return W.items.some(i => { const gap = Date.parse(i.recorded_at) - at; return gap > 0 && gap <= TOGETHER; });
}
R.show("Otis could not load this entry.", (d, extra) => {
  const W = extra.work;
  if (followed(d, W)) return line(d, W);
  return d.incurred_on !== undefined ? expense(d, W) : G.hoursOf(d) ? hours(d, W) : other(d, W);
}, async (d, payload, again) => {
  const work = await R.work(payload);
  // The next entry of the same message is saved a few seconds after this card is drawn, so it looks once more.
  if (work && R.saved() && !followed(d, work)) setTimeout(async () => {
    const items = await R.list("billables_list"), later = items && Object.assign({}, work, { items });
    if (later && followed(d, later)) again({ work: later });
  }, LOOK_AGAIN);
  return { work };
});
`;

export const workView = recordView("Work and expenses", styles, script);
