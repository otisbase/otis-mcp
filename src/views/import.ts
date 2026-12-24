import { viewDocument } from "./shell";

/*
 * Import review: an inline card for import_preview and import_commit (a plain procedural card, no grid). A grey
 * bar says nothing is imported yet, one sentence says what will be imported and skipped, then the rows themselves
 * with their state, rows to fix first. The Import button only asks in the chat, where the assistant calls
 * import_commit after the user approves.
 *
 * import_commit draws the same card afterwards: how many rows were saved, what they add up to, and each row with
 * whether it was saved, already there or refused. It is also the one card for several entries given at once.
 */
const styles = String.raw`
.err{color:var(--o-danger);font-size:12px}
.filebar{display:flex;align-items:center;gap:10px;background:var(--o-bg2);border-radius:8px;padding:8px 8px 8px 12px;margin:8px 0 10px}
.filebar .what{font-weight:var(--font-weight-medium,500)}
table.lines{margin-top:14px}
tr.dup td{color:var(--o-text3)}
@media (max-width:440px){.done .opt{display:none}table.lines .yr{display:none}td .pill{white-space:normal;text-align:center;border-radius:10px}.err,table.clients td:nth-child(2){overflow-wrap:anywhere}}
.done td .pill{font-size:11px;white-space:nowrap;border-radius:999px}
@media (max-width:320px){table.dated tr>:nth-child(3){display:none}}
`;

const script = String.raw`
const app = document.getElementById("app");
const MAX = 10;
const NOUN = { clients: ["client", "clients"], work: ["row of work", "rows of work"], expenses: ["expense", "expenses"] };
const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
let cur, dated = false, timed = false;
// A short date; another year than this one shows, and steps aside on a phone so the row and its state fit the card.
const when = d => {
  if (!/^\d{4}-\d{2}-\d{2}/.test(d)) return d;
  const short = new Date(d.slice(0, 10) + "T00:00:00Z").toLocaleDateString(otis.context.locale || undefined, { day: "numeric", month: "short", timeZone: "UTC" });
  return d.slice(0, 4) === String(new Date().getFullYear()) ? short : [short, h("span", { class: "yr" }, ", " + d.slice(0, 4))];
};
const inHours = v => /^(hours?|hrs?|h)$/i.test(String(v.unit || "").trim());
function cells(kind, data, raw) {
  const v = data || raw || {};
  if (kind === "clients") return [v.name || "", v.email || ""];
  if (kind === "work") return (dated ? [v.worked_on || ""] : []).concat([v.description || "", v.quantity === undefined ? "" : timed ? Number(v.quantity).toLocaleString(otis.context.locale || undefined) + " h" : v.quantity + " " + (v.unit || ""), v.amount_minor !== undefined ? v.amount_minor : null]);
  return [v.incurred_on || "", (v.vendor ? v.vendor + ": " : "") + (v.description || ""), v.cost_minor];
}
// Rows carry amounts without a currency, and may name a client by id: both are read once.
let names = {};
function look(payload, clients) {
  if (cur !== undefined) return;
  cur = null;
  const scope = otis.args && otis.args.business_id ? { business_id: otis.args.business_id } : {}, again = () => render(payload);
  otis.call("business_get", scope).then(r => { if (r && r.ok && r.data && r.data.currency) { cur = r.data.currency; again(); } }).catch(() => {});
  if (clients) otis.call("clients_list", Object.assign({ limit: 100, include_archived: true }, scope)).then(r => { if (r && r.ok && r.data) { for (const c of r.data.records || []) names[c.id] = c.name; again(); } }).catch(() => {});
}
const price = v => cur ? money(v, cur) : (v / 100).toLocaleString(undefined, { minimumFractionDigits: 2 });
function finished(payload) {
  const d = payload.data, raw = (otis.args && otis.args.rows) || [], noun = NOUN[d.kind] || ["row", "rows"], total = d.saved.length + d.skipped.length + d.invalid.length, bad = d.invalid.length;
  look(payload, d.kind !== "clients" && raw.some(r => r.client_id && !r.client_name));
  const state = new Map();
  for (const r of d.saved) state.set(r.row, ["Saved", "ok", ""]);
  for (const r of d.skipped) state.set(r.row, ["Already in Otis", "warn", ""]);
  for (const r of d.invalid) state.set(r.row, ["Not saved", "bad", (r.errors || []).slice(0, 2).join(" ")]);
  const row = r => raw[r.row - 1] || {}, sum = f => d.saved.reduce((a, r) => a + (Number(f(row(r))) || 0), 0);
  const all = d.saved.length === total, work = d.kind === "work";
  const hrs = work ? sum(r => r.kind === "time" && inHours(r) ? r.quantity : 0) : 0, dates = work && raw.some(r => r.worked_on), hourly = work && raw.some(r => inHours(r));
  const n = v => Number(v).toLocaleString(otis.context.locale || undefined, { maximumFractionDigits: 1 });
  const said = !d.saved.length ? ["Nothing was saved."] : work ? [hrs ? h("b", {}, n(hrs) + (hrs === 1 ? " hour" : " hours")) : null, hrs ? " and " : null, price(sum(r => r.amount_minor)) + (hrs ? " are" : " is") + " now ready to invoice."]
    : d.kind === "expenses" ? [price(sum(r => r.cost_minor)) + " of costs saved" + (sum(r => r.billable_amount_minor) ? ", " + price(sum(r => r.billable_amount_minor)) + " of it to bill on." : ".")] : [plural(d.saved.length, noun[0], noun[1]) + " added."];
  // In the order they were given; when they don't all fit, the ones to fix come first.
  let rows = [...state.keys()].sort((a, b) => a - b);
  if (rows.length > MAX) rows = rows.filter(r => state.get(r)[1] === "bad").concat(rows.filter(r => state.get(r)[1] !== "bad"));
  const head = d.kind === "clients" ? [["Name"], ["Email", "opt"]] : work ? [dates ? ["Date"] : null, ["Work"], hourly ? ["Hours", "r opt"] : null, ["Amount", "r"]].filter(Boolean) : [["Date"], ["Expense"], ["Cost", "r"]];
  const table = h("table", { class: "lines" }, h("thead", {}, h("tr", {}, head.map(([l, c]) => h("th", { class: c || null }, l)), h("th", {}, ""))),
    h("tbody", {}, rows.slice(0, MAX).map(i => {
      const v = raw[i - 1] || {}, [label, tone, why] = state.get(i), who = v.client_name || names[v.client_id] || "";
      const under = why ? h("div", { class: "err" }, why) : who ? h("div", { class: "muted" }, who) : null;
      const cells = d.kind === "clients" ? [h("td", {}, v.name || "Row " + i, under), h("td", { class: "opt" }, v.email || "")]
        : work ? [dates ? h("td", { class: "muted num" }, v.worked_on ? when(String(v.worked_on)) : "") : null, h("td", {}, v.description || "Row " + i, under), hourly ? h("td", { class: "r num opt" }, inHours(v) ? n(v.quantity) + " h" : "") : null, h("td", { class: "r num" }, typeof v.amount_minor === "number" ? price(v.amount_minor) : "")]
        : [h("td", { class: "muted num" }, v.incurred_on ? when(String(v.incurred_on)) : ""), h("td", {}, v.description || "Row " + i, under || (v.vendor ? h("div", { class: "muted" }, v.vendor) : null)), h("td", { class: "r num" }, typeof v.cost_minor === "number" ? price(v.cost_minor) : "")];
      return h("tr", {}, cells, h("td", { class: "r" }, h("span", { class: "pill " + tone }, label)));
    })));
  const pill = bad ? [bad + " to fix", "warn"] : all ? ["All saved", "ok"] : [d.skipped.length + " skipped", "plain"];
  app.append(h("div", { class: "card done" }, h("div", { class: "eyebrow" }, all ? { work: "Work saved", expenses: "Expenses saved", clients: "Clients saved" }[d.kind] : "Import finished"),
    h("div", { class: "filebar" }, h("span", { class: "what grow" }, all ? plural(total, noun[0], noun[1]) : d.saved.length + " of " + plural(total, "row", "rows") + " saved"), h("span", { class: "pill " + pill[1] }, pill[0])),
    h("div", { class: "sub" }, said), table,
    total > MAX ? h("div", { class: "note" }, plural(total - MAX, "more row", "more rows") + ". Ask in the chat to see them all.") : null,
    bad ? h("div", { class: "actions" }, askButton(bad === 1 ? "Fix the row" : "Fix the rows", "Help me fix the " + (bad === 1 ? "row that was" : bad + " rows that were") + " not imported into Otis.", { class: "primary" })) : null));
}
function render(payload) {
  app.replaceChildren();
  if (!payload || payload.ok === false) { app.append(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || "Otis could not check this import."))); return; }
  if (Array.isArray(payload.data.saved)) { finished(payload); return; }
  const d = payload.data, noun = NOUN[d.kind] || ["row", "rows"], demo = payload.demo === true;
  const raw = (otis.args && otis.args.rows) || [];
  look(payload, false);
  const total = d.rows.length;
  const said = [plural(total, noun[0], noun[1]) + ", " + d.new + " ready to import."];
  if (d.duplicates) said.push(plural(d.duplicates, "looks", "look") .replace(/^\d+ /, d.duplicates + " ") + " like " + (d.duplicates === 1 ? "a record" : "records") + " already in Otis and will be skipped unless you say otherwise.");
  if (d.invalid) said.push(d.invalid + " need" + (d.invalid === 1 ? "s" : "") + " fixing first.");
  dated = d.kind === "work" && d.rows.some(r => (r.data || raw[r.row - 1] || {}).worked_on);
  timed = d.kind === "work" && d.rows.every(r => { const v = r.data || raw[r.row - 1] || {}; return r.status === "invalid" ? !v.unit || inHours(v) : inHours(v); });
  const head = d.kind === "clients" ? ["Name", "Email"] : d.kind === "work" ? (dated ? ["Date"] : []).concat(["Work", timed ? "Hours" : "Quantity", "Amount"]) : ["Date", "Expense", "Cost"];
  // Text columns (name, date, work) sit left; numbers right.
  const left = i => d.kind === "clients" || i === 0 || ((dated || d.kind === "expenses") && i === 1);
  const ordered = d.rows.slice().sort((a, b) => (a.status === "invalid" ? 0 : 1) - (b.status === "invalid" ? 0 : 1) || a.row - b.row);
  const pill = r => r.status === "invalid" ? h("span", { class: "pill bad" }, "Fix") : r.status === "duplicate" ? h("span", { class: "pill bad" }, "Likely duplicate") : h("span", { class: "pill ok" }, "New");
  const table = h("table", { class: "lines " + (dated ? "dated" : d.kind) },
    h("thead", {}, h("tr", {}, head.map((label, i) => h("th", { class: left(i) ? "" : "r" }, label)), h("th", {}, ""))),
    h("tbody", {}, ordered.slice(0, MAX).map(r => {
      const c = cells(d.kind, r.data, raw[r.row - 1]);
      return h("tr", { class: r.status === "duplicate" ? "dup" : "" },
        c.map((v, i) => h("td", { class: left(i) ? ((dated || d.kind === "expenses") && i === 0 ? "muted num" : "") : "r num" }, typeof v === "number" ? price(v) : v === null || v === undefined ? "" : (dated || d.kind === "expenses") && i === 0 ? when(String(v)) : String(v),
          i === (dated ? 1 : 0) && r.status === "invalid" ? (r.errors || []).slice(0, 2).map((e, n) => h("div", { class: "err" }, (n ? "" : "Row " + r.row + ": ") + e)) : null)),
        h("td", {}, pill(r)));
    })));
  const card = h("div", { class: "card" },
    h("div", { class: "eyebrow" }, "Import preview"),
    h("div", { class: "filebar" }, h("span", { class: "what grow" }, plural(total, noun[0], noun[1])), h("span", { class: "pill plain" }, "Not imported yet")),
    h("div", { class: "sub" }, said.join(" ")),
    table);
  if (total > MAX) card.append(h("div", { class: "note" }, plural(total - MAX, "more row", "more rows") + ". Ask in the chat to see them all."));
  if (!demo && d.new > 0) card.append(h("div", { class: "actions" }, askButton("Import " + plural(d.new, "row", "rows"), "Import the " + plural(d.new, noun[0], noun[1]) + " from this preview into Otis, skipping duplicates.", { class: "primary" })));
  if (demo) card.append(h("div", { class: "note" }, "Demo account: imports are not saved."));
  app.append(card);
}
otis.onResult(render);
`;

export const importView = (version: string) => viewDocument("Import preview", version, styles, script);
