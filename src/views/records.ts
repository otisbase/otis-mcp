import { viewDocument } from "./shell";
import { gridScript, gridStyles } from "./grid";

/*
 * What the cards for a saved record share: business setup, client, payment, work and expense, and
 * recurring invoice. Each confirms what Otis now holds and reads back what the tool's result leaves out, such as the
 * balance after a payment. The card draws at once from the result; the figures that need a read join it when the
 * reads finish, and stay out when a host refuses them.
 *
 * `rows` lists what a record holds: a filled square is saved, an outlined one is still open, with a button that asks
 * for it in the chat. The same card answers a save and a look: a save's arguments carry a request_id.
 */
const recordStyles = String.raw`
.head{align-items:center;min-height:20px}
.rows{margin:14px 0 0;padding:0;list-style:none;border-top:.5px solid var(--o-border2);font-size:13px}
.rows li{display:grid;grid-template-columns:10px 118px 1fr auto;align-items:center;gap:0 10px;min-height:46px;padding:7px 0;border-bottom:.5px solid var(--o-border2)}
.rows li:last-child{border-bottom:0}
.rows .l{color:var(--o-text2)}
.rows .v{overflow-wrap:anywhere;white-space:pre-line}
.gsq.on{background:var(--g-ink)}
.gsq.off{box-shadow:inset 0 0 0 1.5px var(--o-text3)}
.facts dd{overflow-wrap:anywhere}
.saved td{font-weight:var(--font-weight-medium,500)}
@media (max-width:440px){.rows li{grid-template-columns:10px 1fr auto}.rows .v{grid-column:2;grid-row:2}.rows .do{grid-column:3;grid-row:1/3}}
`;

const recordScript = String.raw`
(() => {
  const app = document.getElementById("app"), G = window.otisGrid;
  const args = () => otis.args || {};
  // A tool's answer in the card's own business, or null when it can't be read.
  const read = async (name, input) => {
    try { const r = await otis.call(name, Object.assign(args().business_id ? { business_id: args().business_id } : {}, input)); return r && r.ok && r.data ? r.data : null; } catch { return null; }
  };
  const list = (name, input) => G.pages(name, input).catch(() => null);
  const work = payload => G.work(payload).catch(() => null);
  const head = (label, pill) => h("div", { class: "head" }, h("div", { class: "eyebrow" }, label), pill ? h("span", { class: "pill " + pill[1] }, pill[0]) : null);
  const big = text => h("div", { class: "big" }, text);
  const sub = (...text) => h("div", { class: "sub" }, ...text);
  const b = text => h("b", {}, text);
  const table = (heads, body) => h("table", { class: "lines" }, h("thead", {}, h("tr", {}, heads.map(([label, cls]) => h("th", { class: cls || null }, label)))), h("tbody", {}, body));
  const total = (label, value) => h("div", { class: "tot" }, h("span", {}, label), h("span", { class: "num" }, value));
  let demo = false;
  const actions = (...buttons) => { const shown = buttons.filter(Boolean); return !demo && shown.length ? h("div", { class: "actions" }, shown) : null; };
  // One row: its label, its value, whether it is still open ("needed" before an invoice, or "optional"), and what to ask.
  const rows = items => h("ul", { class: "rows" }, items.filter(Boolean).map(([label, value, missing, ask]) => h("li", {},
    h("i", { class: "gsq " + (missing ? "off" : "on"), role: "img", "aria-label": missing ? "Not saved yet" : "Saved" }), h("span", { class: "l" }, label),
    h("span", { class: "v" + (missing ? missing === "needed" ? " warn" : " plain" : "") }, value), ask && !demo ? h("span", { class: "do" }, askButton(ask[0], ask[1])) : null)));
  const country = code => { try { return new Intl.DisplayNames(otis.context.locale || undefined, { type: "region" }).of(code); } catch { return code; } };
  const place = c => (c.region ? c.region + ", " : "") + country(c.country);
  const needsRegion = c => ["US", "CA"].includes(c.country) && !c.region;
  /** Draws build(data, extra, payload): first from the result alone, then with what more(data, payload, again) reads; again(extra) draws once more later. */
  function show(problem, build, more) {
    let current = null;
    otis.onResult(payload => {
      current = payload;
      if (!payload || payload.ok === false) { app.replaceChildren(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || problem))); return; }
      demo = payload.demo === true;
      const draw = extra => {
        const parts = build(payload.data, extra, payload);
        app.replaceChildren(h("div", { class: "card" }, parts, demo ? h("div", { class: "note" }, "Demo account: Northstar Studio's records are fictional.") : null));
      };
      draw({});
      const again = extra => { if (extra && current === payload) draw(extra); };
      if (more) more(payload.data, payload, again).then(again).catch(() => {});
    });
  }
  window.otisRecord = { args, saved: () => !!args().request_id, read, list, work, head, big, sub, b, table, total, actions, rows, country, place, needsRegion, show };
})();
const G = window.otisGrid, R = window.otisRecord;
`;

/** A card for a saved record: the shared frame, grid and record helpers, then the card's own styles and script. */
export const recordView = (title: string, styles: string, script: string) => (version: string) => viewDocument(title, version, gridStyles + recordStyles + styles, gridScript + recordScript + script);
