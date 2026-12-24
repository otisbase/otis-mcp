import { recordView } from "./records";

/*
 * Recurring invoice: an inline card for recurring_invoice_save and recurring_invoice_pause. What it bills and how
 * often, the next draft, and the drafts of the coming year as twelve months. Otis only prepares drafts, so the card
 * says who issues them.
 */
const styles = String.raw`
.months{display:flex;gap:4px;margin-top:2px}
.months span{display:flex;flex-direction:column;align-items:center;gap:4px;flex:1;max-width:30px;font-size:10px;color:var(--o-text3)}
.months i{width:100%;aspect-ratio:1;border-radius:3px;background:var(--g-empty)}
.months .on i{background:none;box-shadow:inset 0 0 0 1px var(--o-border)}
.months .next{color:var(--o-text)}
.months .next i{box-shadow:none;background:var(--next,var(--g-ink))}
@media (max-width:440px){.months{gap:2px}}
`;

const script = String.raw`
const UNIT = { weekly: ["week", "weeks"], monthly: ["month", "months"], quarterly: ["quarter", "quarters"], yearly: ["year", "years"] };
const every = d => d.interval > 1 ? "every " + d.interval + " " + UNIT[d.frequency][1] : "a " + UNIT[d.frequency][0];
// The date after this one: the same steps as advanceDate in src/projects.ts.
function after(from, d) {
  if (d.frequency === "weekly") return G.add(from, 7 * d.interval);
  const months = { monthly: 1, quarterly: 3, yearly: 12 }[d.frequency] * d.interval, [y, m] = from.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0));
  last.setUTCDate(Math.min(d.anchor_day, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}
const cut = (amount, discount) => !discount ? 0 : discount.kind === "fixed" ? Math.min(amount, discount.amount_minor) : Math.round(amount * discount.rate_ppm / 1e6);
R.show("Otis could not load this recurring invoice.", (d, extra) => {
  const W = extra.work, name = (W && W.names[d.client_id]) || "", action = R.args().action;
  const net = d.lines.reduce((a, l) => a + l.amount_minor - cut(l.amount_minor, l.discount), 0), amount = net - cut(net, d.discount);
  const taxed = d.lines.some(l => l.tax && l.tax.treatment === "taxable" && l.tax.mode !== "inclusive");
  const did = { pause: "paused", resume: "resumed", end: "ended" }[action] || "saved", active = d.status === "active", start = d.next_date;
  const end = G.add(start, 365), dates = [];
  for (let x = start; active && x < end && dates.length < 60 && (!d.ends_on || x <= d.ends_on); x = after(x, d)) dates.push(x);
  const [y, m] = start.split("-").map(Number), months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 7)), busy = new Set(dates.map(x => x.slice(0, 7)));
  return [R.head("Recurring invoice " + did + (name ? " · " + name : ""), active ? ["Active", "ok"] : d.status === "paused" ? ["Paused", "warn"] : ["Ended", "plain"]),
    R.big(money(amount, d.currency) + " " + every(d)), R.sub((d.lines.length === 1 ? d.lines[0].description : d.name + ", " + d.lines.length + " lines") + (taxed ? ". Tax is added on each draft." : "")),
    G.facts([
      active ? ["Next draft", dates.length ? G.longDay(start) : "None. It ended on " + day(d.ends_on) + "."] : d.status === "paused" ? ["Next draft", "None while it is paused"] : ["Next draft", "None"],
      d.status === "ended" ? null : ["Due", d.payment_days ? G.plural(d.payment_days, "day", "days") + " after the draft's date" : "On the draft's date"],
      d.ends_on && dates.length ? ["Ends", day(d.ends_on)] : null,
      d.drafts && d.drafts.length ? ["Prepared", (d.drafts.length < 24 ? "" : "At least ") + G.plural(d.drafts.length, "draft", "drafts") + " so far"] : null,
      d.last_error && d.status !== "ended" ? ["Last problem", h("span", { class: "bad" }, d.last_error.message)] : null]),
    dates.length ? G.more([R.b(G.plural(dates.length, "draft", "drafts")), " in the next year, " + money(amount * dates.length, d.currency) + " in all."],
      [h("div", { class: "months", style: W ? "--next:" + G.cc(W.slot(d.client_id)) : null, role: "img", "aria-label": G.plural(dates.length, "draft", "drafts") + " in the next twelve months, the first on " + day(start) },
        months.map(x => h("span", { class: x === start.slice(0, 7) ? "next" : busy.has(x) ? "on" : null }, h("i"), G.MONTHS[Number(x.slice(5)) - 1])))], true) : null,
    active ? h("div", { class: "note" }, "Otis prepares each draft. You check it and issue it.") : null,
    R.actions(active ? askButton("Pause", "Pause the " + d.name + " recurring invoice in Otis.") : d.status === "paused" ? askButton("Resume", "Resume the " + d.name + " recurring invoice in Otis.", { class: "primary" }) : null)];
}, async (d, payload) => ({ work: await R.work(payload) }));
`;

export const recurringView = recordView("Recurring invoice", styles, script);
