import { viewDocument } from "./shell";
import { gridScript, gridStyles } from "./grid";

/*
 * Unbilled work: an inline card for unbilled_summary. The total ready to invoice, then up to five clients with
 * their amount, hours and items, and one Draft invoice button each that asks the assistant in the chat. Drafting
 * and issuing stay chat steps: the button only sends the request, so the assistant still shows the draft and asks
 * for approval. On the demo account the button asks to review the work instead, since nothing can be saved.
 * Beside each client, a small stamp of their last 12 weeks: work not yet invoiced in the client's colour, invoiced
 * work grey, with a tooltip per day.
 */
const styles = gridStyles + String.raw`
.client{gap:14px!important}
.stamp{flex:none;width:71px;min-height:41px}
.hrs{color:var(--o-text);font-weight:var(--font-weight-medium,500)}
@media (max-width:440px){.list li.client{display:grid;grid-template-columns:auto 1fr auto;row-gap:6px}.list li.client>button{grid-column:2/4;justify-self:start}}
`;

const script = gridScript + String.raw`
const app = document.getElementById("app");
const G = window.otisGrid;
const MAX = 5;
const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
function hoursText(hours) { return hours === "0" ? "" : (hours === "1" ? "1 hour" : Number(hours).toLocaleString(undefined, { maximumFractionDigits: 2 }) + " hours"); }
function detail(row, since) {
  const hours = hoursText(row.hours);
  return [hours ? h("span", { class: "hrs" }, hours) : plural(row.items, "item", "items"), " not invoiced" + (since ? ", since " + G.sd(since) : "")];
}

function render(payload) {
  app.replaceChildren();
  if (!payload || payload.ok === false) {
    app.append(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || "Otis could not load unbilled work.")));
    return;
  }
  const data = payload.data, demo = payload.demo === true;
  const clients = data.clients.filter(row => row.amount_minor > 0);
  const card = h("div", { class: "card" });
  card.append(
    h("div", { class: "eyebrow" }, "Ready to invoice"),
    h("div", { class: "big" }, money(data.total_minor, data.currency)),
    h("div", { class: "sub" }, clients.length
      ? (hoursText(data.hours) ? hoursText(data.hours) + " of work" : plural(data.items, "item", "items")) + " across " + plural(clients.length, "client", "clients") + (clients.length > 1 ? ", with each client's last 12 weeks beside it." : ", with the last 12 weeks beside it.")
      : "Nothing left to invoice. All recorded work is on an invoice or a draft.")
  );
  if (data.reserved_minor > 0) card.append(h("div", { class: "muted" }, money(data.reserved_minor, data.currency) + " more is held by open drafts."));
  const waiting = data.timers_not_recorded || [];
  if (waiting.length) card.append(h("div", { class: "muted" }, "Not counted: " + hoursText(String(waiting.reduce((sum, t) => sum + Number(t.hours), 0))) + " on " + plural(waiting.length, "stopped timer", "stopped timers") + " without a rate."));
  if (clients.length) {
    const list = h("ul", { class: "list" });
    const stamps = [];
    for (const row of clients.slice(0, MAX)) {
      const button = h("button", { type: "button", "aria-label": (demo ? "Review work for " : "Draft an invoice for ") + row.name,
        onclick: async () => {
          button.disabled = true;
          const ask = demo ? "Show me " + row.name + "'s unbilled work in the Otis demo account." : "Draft an invoice for " + row.name + " from their unbilled work in Otis.";
          try { await otis.say(ask); button.textContent = "Asked"; } catch { button.disabled = false; button.textContent = "Ask in chat"; }
        } }, demo ? "Review work" : "Draft invoice");
      const stamp = h("div", { class: "stamp", "aria-hidden": "true" }), sub = h("div", { class: "sub" }, detail(row));
      stamps.push({ row, stamp, sub });
      list.append(h("li", { class: "client" }, stamp,
        h("div", { class: "grow" }, h("div", { class: "name" }, row.name), sub),
        h("div", { class: "num amt" }, money(row.amount_minor, data.currency)),
        button));
    }
    card.append(list);
    G.work(payload).then(W => { for (const s of stamps) stampFor(W, s); }).catch(() => { for (const s of stamps) s.stamp.remove(); });
    if (clients.length > MAX) card.append(h("div", { class: "note" }, plural(clients.length - MAX, "more client", "more clients") + " with smaller amounts. Ask in the chat to see them all."));
  }
  if (demo) card.append(h("div", { class: "note" }, "Demo account: Northstar Studio's records are fictional."));
  app.append(card);
}
// Twelve weeks of one client, in five-pixel squares, ending this week.
function stampFor(W, s) {
  const id = s.row.client_id, t = W.today, map = W.byDay(x => x.c === id);
  const open = W.rows.filter(x => x.c === id && x.u > 0.01);
  if (open.length) s.sub.replaceChildren(...detail(s.row, open[0].d));
  const list = G.days(G.add(t, -77 - G.dow(t)), t), slot = W.slot(id);
  s.stamp.replaceChildren(G.mini(list, d => {
    if (d > t) return { cls: "future" };
    const x = map.get(d);
    if (!x) return { say: [h("b", {}, G.ld(d)), " · nothing"] };
    const openH = x.u;
    return { bg: openH > 0.01 ? G.cc(slot) : G.gray(30),
      say: [h("b", {}, G.ld(d)), " · " + G.hw(x.t) + (openH > 0.01 ? (openH < x.t - 0.01 ? ", " + G.hw(openH) + " not invoiced" : ", not invoiced") : ", invoiced")] };
  }, { labels: false, months: false, size: 5, tight: true, tip: true }));
}
otis.onResult(render);
`;

export const unbilledView = (version: string) => viewDocument("Unbilled work", version, styles, script);
