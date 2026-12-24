import { viewDocument } from "./shell";
import { gridScript, gridStyles } from "./grid";

/*
 * Project budget: an inline card for project_get, project_save and project_close. The name, a bar of the budget used in the
 * client's colour, then used, left (and per workday until the end date) and the days logged as lines. One sentence
 * opens the grid from the project's start: logged days (not invoiced in the client's colour, invoiced grey) and the
 * workdays ahead outlined up to the end date, weekends lighter. Then the latest logged days, linked to the grid.
 * A button asks in the chat to invoice the unbilled part.
 *
 * project_save and project_close answer with the project alone, so the card reads the rest with project_get. A project
 * without work yet shows its plan instead: hours a week until the end date and every workday ahead, with Start timer.
 */
const styles = gridStyles + String.raw`
.top{display:flex;align-items:center;gap:8px}
.meter.over i{background:var(--o-danger)!important}
`;

const script = gridScript + String.raw`
const app = document.getElementById("app");
const G = window.otisGrid;
const SHOWN = 8;
let current = null;
// What a save or a close did, for the heading; empty when the project was only opened.
let did = "";
function received(payload) {
  const p = payload && payload.ok !== false && payload.data, args = otis.args || {};
  if (!p || p.used) { did = ""; render(payload); return; }
  did = args.name ? "saved" : p.status === "closed" ? "closed" : "reopened";
  current = payload;
  const draw = more => { if (current === payload) render(Object.assign({}, payload, { data: Object.assign({}, p, more) })); };
  const scope = args.business_id ? { business_id: args.business_id } : {};
  otis.call("project_get", Object.assign(scope, { project_id: p.id })).then(r => draw(r && r.ok && r.data ? r.data : {})).catch(() => draw({}));
}
function render(payload) {
  current = payload;
  app.replaceChildren();
  if (!payload || payload.ok === false) { app.append(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || "Otis could not load this project."))); return; }
  const p = payload.data, cur = p.currency, u = p.used || { hours: 0, amount_minor: 0, invoiced_minor: 0, on_drafts_minor: 0, unbilled_minor: 0, items: 0 }, demo = payload.demo === true;
  // Nothing used is only a fact once Otis said so; a host that refuses the read gets the budget alone.
  const fresh = p.used && !u.items && !u.amount_minor, unread = !p.used;
  const budgetH = p.budget_hours !== undefined ? Number(p.budget_hours) : null;
  const root = h("div", { class: "card" });
  const pct = budgetH ? u.hours / budgetH : p.budget_minor ? u.amount_minor / p.budget_minor : 0;
  const fill = h("i", { style: "width:" + Math.min(100, pct * 100) + "%" });
  root.append(h("div", { class: "top" }, h("span", { class: "eyebrow grow" }, (did ? "Project " + did : "Project budget") + (p.client_name ? " · " + p.client_name : "")),
      h("span", { class: "pill " + (p.status === "closed" ? "plain" : p.over_budget ? "bad" : "ok") }, p.status === "closed" ? "Closed" : p.over_budget ? "Over budget" : "Open")),
    h("div", { class: "big" }, p.name));
  if (budgetH || p.budget_minor) root.append(h("div", { class: "meter" + (pct > 1 ? " over" : ""), role: "img", "aria-label": Math.round(pct * 100) + "% of the budget used" }, fill));
  const factsSlot = h("div"), daysSlot = h("div");
  root.append(factsSlot, daysSlot);
  const facts = (W, logged) => {
    const left = budgetH !== null ? budgetH - u.hours : null;
    const t = W ? W.today : payload.demo_as_of || G.localDay(Date.now());
    const workdays = p.ends_on && p.ends_on > t ? G.days(G.add(t, 1), p.ends_on).filter(d => d > t && d <= p.ends_on && G.dow(d) < 5).length : 0;
    if (fresh || unread) {
      const budget = budgetH !== null ? G.hw(budgetH) : p.budget_minor !== undefined ? money(p.budget_minor, cur) : null;
      factsSlot.replaceChildren(G.facts([
        unread ? budget ? ["Budget", budget] : null : ["Used", budget ? (budgetH !== null ? "0" : money(0, cur)) + " of " + budget : "Nothing yet, no budget set"],
        !unread && budget ? ["Left", budget + (budgetH !== null && workdays > 5 ? ", about " + G.hw(budgetH / (workdays / 5)) + " a week" : "")] : null,
        p.starts_on && p.starts_on > t ? ["Starts", day(p.starts_on)] : null, p.ends_on ? ["Ends", day(p.ends_on)] : null]));
      return workdays;
    }
    factsSlot.replaceChildren(G.facts([
      budgetH !== null ? ["Used", G.hw(u.hours) + " of " + G.hw(budgetH)] : p.budget_minor !== undefined ? ["Used", money(u.amount_minor, cur) + " of " + money(p.budget_minor, cur)] : ["Used", G.hw(u.hours) + " and " + money(u.amount_minor, cur) + ", no budget set"],
      left !== null ? ["Left", left < 0 ? G.hw(-left) + " over budget" : G.hw(left) + (workdays ? ", about " + G.hw(left / workdays) + " a workday to " + G.sd(p.ends_on) : "")]
        : p.budget_minor !== undefined ? ["Left", money(p.budget_minor - u.amount_minor, cur)] : null,
      ["Invoiced", money(u.invoiced_minor, cur) + (u.on_drafts_minor ? ", " + money(u.on_drafts_minor, cur) + " on drafts" : "") + (u.unbilled_minor ? ", " + money(u.unbilled_minor, cur) + " not yet" : "")],
      logged && logged.length ? ["Logged on", G.plural(logged.length, "day", "days") + " since " + G.sd(logged[0])] : null]));
    return workdays;
  };
  facts(null, null);
  if (!demo && u.unbilled_minor > 0) root.append(h("div", { class: "actions" }, askButton("Draft invoice", "Draft an invoice for the unbilled work on the " + p.name + " project in Otis.")));
  if (!demo && fresh && p.status !== "closed") root.append(h("div", { class: "actions" }, askButton("Start timer", "Start a timer for " + p.name + " in Otis.", { class: "primary" })));
  if (demo) root.append(h("div", { class: "note" }, "Demo account: Northstar Studio's records are fictional."));
  app.append(root);
  G.work(payload).then(W => { if (current === payload) grid(W, p, root, daysSlot, fill, facts); }).catch(() => {});
}
function grid(W, p, root, slot, fill, facts) {
  const t = W.today, link = G.linker(root), colour = G.cc(W.slot(p.client_id));
  fill.style.background = colour;
  const map = W.byDay(x => x.p === p.id);
  const logged = [...map.keys()].sort();
  const workdays = facts(W, logged);
  if (!logged.length) {
    // Nothing logged yet: the days ahead, up to half a year.
    const from = p.starts_on && p.starts_on > t ? p.starts_on : t, far = G.add(from, 181), to = p.ends_on && p.ends_on < far ? p.ends_on : far;
    if (!workdays || p.status === "closed") return;
    const plan = G.mini(G.days(from, to), d => d < from || d > to ? { cls: "future" } : { cls: "plan" + (G.dow(d) > 4 ? " we" : "") }, { label: p.name + ", the days ahead, one square a day" });
    slot.replaceChildren(G.more([h("b", {}, G.plural(workdays, "workday", "workdays")), " until " + G.sd(p.ends_on) + ". Each one fills in as you log time."], [plan], true));
    return;
  }
  const start = [p.starts_on || logged[0], logged[0]].sort()[0];
  // Up to a year back from today and up to 16 weeks ahead, so logged days always show.
  const end = p.ends_on && p.ends_on > t ? (p.ends_on < G.add(t, 112) ? p.ends_on : G.add(t, 112)) : t;
  const from = start < G.add(t, -364) ? G.add(t, -364) : start;
  const total = logged.reduce((a, d) => a + map.get(d).t, 0);
  const g = G.mini(G.days(from, end), d => {
    if (d < from || d > end) return { cls: "future" };
    if (d > t) return { cls: "plan" + (G.dow(d) > 4 ? " we" : "") };
    const x = map.get(d); if (!x) return {};
    const a = G.alpha(x.t, W.scale);
    return { bg: x.u > 0.01 ? G.tint(colour, a) : G.gray(Math.round(a * 0.38)) };
  }, { link, label: p.name + ", one square a day" });
  const shown = logged.slice(-SHOWN).reverse();
  const table = h("table", { class: "lines" }, h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Work"), h("th", { class: "r" }, "Hours"), h("th", { class: "r" }, ""))),
    h("tbody", {}, shown.map(d => { const x = map.get(d);
      return G.linked(h("tr", {}, h("td", { class: "muted num" }, G.sd(d)), h("td", {}, [...new Set(x.items.map(i => i.desc))].join(", ")), h("td", { class: "r num" }, G.hrs(x.t)),
        h("td", { class: "r muted" }, x.u > 0.01 ? "not invoiced" : "invoiced")), d, link); })));
  slot.replaceChildren(G.more([h("b", {}, G.hw(total)), " logged on ", h("b", {}, G.plural(logged.length, "day", "days")),
      workdays ? ", with " + G.plural(workdays, "workday", "workdays") + " left before " + G.sd(p.ends_on) + "." : "."],
    [g, G.legend([G.key(colour, "Not invoiced"), G.key(G.gray(30), "Invoiced")].concat(end > t ? [G.key("", "Days ahead", "plan")] : []))], false),
    table, ...(logged.length > SHOWN ? [h("div", { class: "note" }, G.plural(logged.length - SHOWN, "earlier day", "earlier days") + ". Ask in the chat to see them all.")] : []));
}
otis.onResult(received);
`;

export const projectView = (version: string) => viewDocument("Project budget", version, styles, script);
