import { viewDocument } from "./shell";
import { gridScript, gridStyles } from "./grid";

/*
 * Invoice preview: the standard Otis invoice for invoice_get, invoice_draft and invoice_issue. Inline it is a
 * summary card (number, client, total, due date, status, and for a draft what still blocks issuing); "Open full
 * invoice" shows the whole document, fullscreen where the host allows it and expanded in place otherwise.
 *
 * The document is built only from the invoice's own snapshots, so it shows exactly what was drafted or issued: the
 * business's name, address, tax registrations and invoice settings (number prefix and padding, default note,
 * payment instructions) and the client's billing details. One design for every business; there are no templates.
 * Issuing stays a confirmed chat step, so the view has no Issue button.
 *
 * The summary card: supply, due and time as separate lines, the days of work behind one
 * sentence as a wide strip (a square per day, the weekday under it), then every line with its day, linked both ways
 * with the strip. A line's day is the day its work was done, or else the day it was recorded.
 */
export const documentStyles = String.raw`
.top{display:flex;align-items:center;gap:8px}
.actions{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap}
.blockers{margin:10px 0 0;padding:0 0 0 18px;font-size:13px;color:var(--o-text2)}
.blockers li{margin:2px 0}
.doc{background:var(--o-bg);border:.5px solid var(--o-border);border-radius:var(--o-radius);padding:28px 30px;margin-top:12px}
:root[data-mode=fullscreen] .doc{margin:0 auto;max-width:820px;border:0}
:root[data-mode=fullscreen] body{padding:16px}
.doc h1{font-size:22px;letter-spacing:-.02em;margin:0;font-weight:var(--font-weight-semibold,600)}
.doc .parties{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin:22px 0}
.doc .label{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--o-text3);margin-bottom:4px}
.doc .pre{white-space:pre-line}
.doc .meta{display:grid;grid-template-columns:auto auto;gap:2px 14px;justify-content:end;text-align:right;font-size:13px}
.doc .meta dt{color:var(--o-text2)}.doc .meta dd{margin:0}
.doc table{width:100%;border-collapse:collapse;font-size:13px;margin-top:6px}
.doc th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--o-text3);font-weight:var(--font-weight-medium,500);text-align:left;padding:8px 6px;border-bottom:.5px solid var(--o-border)}
.doc td{padding:9px 6px;border-bottom:.5px solid var(--o-border2);vertical-align:top}
.doc .r{text-align:right}
.doc .billto{margin-bottom:18px}
.doc .totals{margin:14px 0 0 auto;width:min(100%,300px);font-size:13px}
.doc .totals div{display:flex;justify-content:space-between;padding:3px 0}
.doc .totals .grand{font-size:16px;font-weight:var(--font-weight-semibold,600);border-top:.5px solid var(--o-border);margin-top:6px;padding-top:8px}
.doc .foot{margin-top:22px;font-size:13px;color:var(--o-text2);display:grid;gap:10px}
.doc .sub{font-size:12px}
@media (max-width:560px){.doc{padding:18px}.doc .parties{grid-template-columns:1fr}.doc .meta{justify-content:start;text-align:left}}
@page{size:A4;margin:16mm 14mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font:9pt system-ui,sans-serif;color:#87867f}}
@media print{
:root{color-scheme:light;--o-bg:#fff;--o-bg2:#f5f4ed;--o-text:#141413;--o-text2:#5e5d59;--o-text3:#87867f;--o-border:rgba(31,30,29,.18);--o-border2:rgba(31,30,29,.1)}
body{background:#fff;padding:0;margin:0}
.card,.actions,button,.note{display:none!important}
.doc{border:0;border-radius:0;padding:0;margin:0;max-width:none}
.doc thead{display:table-header-group}
.doc tr,.doc .parties,.doc .billto,.doc .totals,.doc .foot>div{break-inside:avoid}
.doc .totals{break-before:avoid}
}
`;

const script = gridScript + String.raw`
const app = document.getElementById("app");
const G = window.otisGrid;
let payload = null, expanded = false;
const TREATMENTS = { zero_rated: "Zero-rated", exempt: "Exempt", out_of_scope: "Outside the scope of tax", reverse_charge: "Reverse charge", not_registered: "Not registered for tax" };

function status(inv, today) {
  if (inv.status === "cancelled") return ["Cancelled", "plain"];
  if (inv.status === "void") return ["Void", "plain"];
  if (inv.status === "draft") {
    if (!inv.readiness) return ["Draft", "plain"];
    const n = inv.readiness.blockers.length;
    return n ? [n + (n === 1 ? " thing to fix" : " things to fix"), "warn"] : ["Ready to issue", "ok"];
  }
  if (inv.balance_minor <= 0) return ["Paid", "ok"];
  if (inv.due_date < today) return ["Overdue", "bad"];
  if (inv.paid_minor > 0) return ["Partly paid", "info"];
  return ["Issued", "plain"];
}
const title = inv => inv.display_number ? "Invoice " + inv.display_number : inv.status === "cancelled" ? "Cancelled draft" : "Draft invoice";

const lineDay = line => { const s = line.source_snapshot || {}; return s.worked_on || s.recorded_on || (s.recorded_at ? G.localDay(s.recorded_at) : null); };
const lineHours = line => { const s = line.source_snapshot || {}, hrs = G.hoursOf(s); return hrs && s.amount_minor ? hrs * line.amount_minor / s.amount_minor : hrs; };

function summary(inv, today, demo) {
  const [label, tone] = status(inv, today);
  const root = h("div", { class: "card" }), link = G.linker(root);
  root.append(h("div", { class: "top" }, h("span", { class: "eyebrow grow" }, (inv.status === "draft" ? "Invoice draft" : title(inv)) + " · " + inv.client_snapshot.name), h("span", { class: "pill " + tone }, label)),
    h("div", { class: "big" }, money(inv.total_minor, inv.currency)));
  const lines = inv.lines.map(line => ({ line, d: lineDay(line), hours: lineHours(line) }));
  const hours = lines.reduce((a, x) => a + x.hours, 0);
  const rates = [...new Set(lines.filter(x => x.hours).map(x => x.line.source_snapshot.rate_minor).filter(Boolean))];
  root.append(G.facts([
    ["Supply", day(inv.supply_date)],
    inv.status === "issued" && inv.paid_minor > 0 && inv.balance_minor > 0 ? ["Due", day(inv.due_date) + ", " + money(inv.balance_minor, inv.currency) + " left to pay"] : ["Due", day(inv.due_date)],
    inv.status === "cancelled" ? ["Cancelled", inv.cancelled_reason || "This draft was cancelled."] : null,
    inv.status === "void" ? ["Voided", day(inv.voided_on || inv.voided_at) + (inv.void_reason ? ": " + inv.void_reason : "")] : null,
    hours ? ["Time", G.hw(hours) + (rates.length === 1 ? " at " + money(rates[0], inv.currency) + " an hour" : "")] : null]));
  const blockers = inv.status === "draft" && inv.readiness ? inv.readiness.blockers : [];
  if (blockers.length) root.append(h("ul", { class: "blockers" }, blockers.slice(0, 3).map(b => h("li", {}, b.message))));

  // The days of work: Monday of the first week to Sunday of the last, at most twelve weeks.
  const dated = lines.filter(x => x.d).sort((a, b) => a.d.localeCompare(b.d));
  const workDays = [...new Set(dated.map(x => x.d))];
  if (workDays.length && G.between(workDays[0], workDays[workDays.length - 1]) <= 84) {
    const perDay = {}; for (const x of dated) perDay[x.d] = (perDay[x.d] || 0) + (x.hours || 0);
    const stripSlot = h("div");
    const paint = (W, d) => { if (!(d in perDay)) return {}; const slot = W ? W.slot(inv.client_id) : 0;
      return { bg: slot ? G.tint(G.cc(slot), G.alpha(perDay[d] || 1, W.scale)) : G.gray(perDay[d] ? 70 : 45), say: G.ld(d) + (perDay[d] ? ", " + G.hw(perDay[d]) : "") }; };
    const drawStrip = W => stripSlot.replaceChildren(G.strip(G.days(workDays[0], workDays[workDays.length - 1]), d => paint(W, d), link));
    drawStrip(null);
    G.work(payload).then(drawStrip).catch(() => {});
    const first = workDays[0], last = workDays[workDays.length - 1];
    root.append(G.more([hours ? h("b", {}, G.hw(hours)) : null, hours ? " of work on " : "Work on ", h("b", {}, G.plural(workDays.length, "day", "days")),
      first === last ? ", " + G.sd(first) + "." : " between " + G.sd(first) + " and " + G.sd(last) + "."], [stripSlot], false));
  }
  const showDates = dated.length > 0, showHours = hours > 0;
  root.append(h("table", { class: "lines" },
    h("thead", {}, h("tr", {}, showDates ? h("th", {}, "Date") : null, h("th", {}, "Work"), showHours ? h("th", { class: "r" }, "Hours") : null, h("th", { class: "r" }, "Amount"))),
    h("tbody", {}, lines.map(x => {
      const tr = h("tr", {}, showDates ? h("td", { class: "muted num" }, x.d ? G.sd(x.d) : "") : null,
        h("td", {}, x.line.source_snapshot.description),
        showHours ? h("td", { class: "r num" }, x.hours ? G.hrs(x.hours) : "") : null,
        h("td", { class: "r num" }, money(x.line.amount_minor, inv.currency)));
      return x.d ? G.linked(tr, x.d, link) : tr;
    }))),
    h("div", { class: "tot" }, h("span", {}, "Total"), h("span", { class: "num" }, money(inv.total_minor, inv.currency))));
  const open = h("button", { type: "button", class: "primary", onclick: async () => {
    if (otis.canFullscreen()) { try { await otis.fullscreen(true); return; } catch {} }
    expanded = !expanded; draw();
  } }, expanded ? "Hide full invoice" : "Show the full invoice");
  root.append(h("div", { class: "actions" }, open));
  if (demo) root.append(h("div", { class: "note" }, "Demo account: Northstar Studio's records are fictional."));
  return root;
}

function lineDetail(line) {
  const s = line.source_snapshot;
  if (line.amount_minor !== s.amount_minor) return s.kind === "expense" && s.unit === "expense" ? "Part of the amount" : "Part of " + s.quantity + " " + s.unit;
  if (s.kind === "expense" && s.unit === "expense") return "";
  const qty = s.quantity + " " + s.unit;
  return s.rate_minor && s.kind === "time" ? qty + " × " + money(s.rate_minor, s.currency || line.currency) : qty;
}

function documentView(inv, demo) {
  const b = inv.business_snapshot, c = inv.client_snapshot, prefs = b.invoice_preferences || {};
  const regs = (b.tax_profile && b.tax_profile.registrations) || [];
  const meta = h("dl", { class: "meta" },
    inv.display_number ? [h("dt", {}, "Invoice"), h("dd", {}, inv.display_number)] : [h("dt", {}, "Status"), h("dd", {}, inv.status === "cancelled" ? "Cancelled" : "Draft, not issued")],
    inv.issued_at ? [h("dt", {}, "Issued"), h("dd", {}, day(inv.issued_on || inv.issued_at))] : [],
    [h("dt", {}, "Supply date"), h("dd", {}, day(inv.supply_date))],
    [h("dt", {}, "Due"), h("dd", {}, day(inv.due_date))]);
  const taxed = inv.lines.some(line => line.taxes && line.taxes.length);
  const rows = inv.lines.map(line => h("tr", {},
    h("td", {}, h("div", {}, line.source_snapshot.description), h("div", { class: "sub muted" }, lineDetail(line)),
      line.line_discount_minor ? h("div", { class: "sub muted" }, "Discount −" + money(line.line_discount_minor, inv.currency)) : null),
    taxed ? h("td", { class: "r num" }, (line.taxes || []).map(t => t.name + " " + (t.rate_ppm / 10000) + "%").join(", ")) : null,
    h("td", { class: "r num" }, money(line.amount_minor, inv.currency))));
  const taxNames = new Map();
  for (const line of inv.lines) for (const t of line.taxes || []) taxNames.set(t.name + " " + (t.rate_ppm / 10000) + "%", (taxNames.get(t.name + " " + (t.rate_ppm / 10000) + "%") || 0) + t.amount_minor);
  const totals = h("div", { class: "totals" },
    h("div", {}, h("span", {}, "Subtotal"), h("span", { class: "num" }, money(inv.subtotal_minor, inv.currency))),
    inv.discount_minor ? h("div", {}, h("span", {}, "Discount"), h("span", { class: "num" }, "−" + money(inv.discount_minor, inv.currency))) : null,
    [...taxNames].map(([name, amount]) => h("div", {}, h("span", {}, name), h("span", { class: "num" }, money(amount, inv.currency)))),
    h("div", { class: "grand" }, h("span", {}, "Total"), h("span", { class: "num" }, money(inv.total_minor, inv.currency))),
    inv.status === "issued" && (inv.paid_minor || inv.credited_minor) ? [
      inv.paid_minor ? h("div", {}, h("span", {}, "Paid"), h("span", { class: "num" }, "−" + money(inv.paid_minor, inv.currency))) : null,
      inv.credited_minor ? h("div", {}, h("span", {}, "Credited"), h("span", { class: "num" }, "−" + money(inv.credited_minor, inv.currency))) : null,
      h("div", { class: "grand" }, h("span", {}, "Balance due"), h("span", { class: "num" }, money(inv.balance_minor, inv.currency)))] : null);
  const notes = [...new Set(inv.lines.map(l => l.tax).filter(t => t && t.treatment !== "taxable").map(t => (TREATMENTS[t.treatment] || t.treatment) + ". " + t.reason))];
  const doc = h("article", { class: "doc", "aria-label": title(inv) },
    h("div", { class: "row" }, h("div", { class: "grow" }, h("h1", {}, b.name)), h("div", { class: "eyebrow" }, inv.status === "void" ? "VOID" : inv.display_number ? "INVOICE" : "DRAFT")),
    h("div", { class: "parties" },
      h("div", {}, h("div", { class: "label" }, "From"), h("div", { class: "pre" }, b.billing_address || b.name),
        regs.map(r => h("div", { class: "sub" }, "Tax ID " + r.number + " (" + r.jurisdiction + ")"))),
      meta),
    h("div", { class: "billto" }, h("div", { class: "label" }, "Bill to"), h("div", { class: "name" }, c.name),
      c.billing_address ? h("div", { class: "pre sub" }, c.billing_address) : null,
      c.email ? h("div", { class: "sub" }, c.email) : null,
      (c.tax_ids || []).map(t => h("div", { class: "sub" }, "Tax ID " + t))),
    h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Description"), taxed ? h("th", { class: "r" }, "Tax") : null, h("th", { class: "r" }, "Amount"))), h("tbody", {}, rows)),
    totals,
    h("div", { class: "foot" },
      notes.map(n => h("div", {}, n)),
      inv.note ? h("div", { class: "pre" }, inv.note) : null,
      prefs.payment_instructions ? h("div", {}, h("div", { class: "label" }, "How to pay"), h("div", { class: "pre" }, prefs.payment_instructions)) : null,
      demo ? h("div", { class: "muted" }, "Demo account: Northstar Studio's records are fictional.") : null));
  return doc;
}

function draw() {
  app.replaceChildren();
  if (!payload || payload.ok === false) {
    app.append(h("div", { class: "card" }, h("p", { class: "error" }, (payload && payload.message) || "Otis could not load this invoice.")));
    return;
  }
  const inv = payload.data, demo = payload.demo === true;
  const today = G.today(payload);
  if (window.OTIS_DOCUMENT) { document.documentElement.dataset.mode = "fullscreen"; app.append(documentView(inv, demo)); return; }
  if (otis.context.displayMode === "fullscreen") {
    app.append(h("div", { class: "actions", style: "max-width:820px;margin:0 auto 12px" },
      h("button", { type: "button", onclick: () => otis.fullscreen(false).catch(() => {}) }, "Back to the chat")), documentView(inv, demo));
    return;
  }
  app.append(summary(inv, today, demo));
  if (expanded) app.append(documentView(inv, demo));
}
// estimate_to_invoice answers with the estimate's id and the draft it became.
otis.onResult(p => { payload = p && p.data && p.data.invoice ? Object.assign({}, p, { data: p.data.invoice }) : p; draw(); });
otis.onContext(() => { if (payload) draw(); });
`;

export const invoiceView = (version: string) => viewDocument("Invoice", version, documentStyles + gridStyles + ".tot{margin-top:0}", script);

type Loose = Record<string, any>;
const only = (from: Loose | undefined, keys: string[]) => Object.fromEntries(keys.filter(k => from?.[k] !== undefined).map(k => [k, from![k]]));
/**
 * What the printed page shows, and nothing else. The file goes to the client, so it must not carry what only the
 * business may know: the cost of an expense billed on, profile notes, other preferences, record ids or evidence.
 */
export function printedInvoice(invoice: Loose): Loose {
  const business = invoice.business_snapshot ?? {}, client = invoice.client_snapshot ?? {};
  return {
    ...only(invoice, ["status", "display_number", "currency", "issued_at", "issued_on", "supply_date", "due_date", "subtotal_minor", "discount_minor", "total_minor", "paid_minor", "credited_minor", "balance_minor", "note"]),
    business_snapshot: { ...only(business, ["name", "billing_address"]), invoice_preferences: only(business.invoice_preferences, ["payment_instructions"]),
      tax_profile: { registrations: (business.tax_profile?.registrations ?? []).map((r: Loose) => only(r, ["number", "jurisdiction"])) } },
    client_snapshot: only(client, ["name", "billing_address", "email", "tax_ids"]),
    lines: (invoice.lines ?? []).map((line: Loose) => ({ ...only(line, ["amount_minor", "line_discount_minor"]),
      taxes: (line.taxes ?? []).map((t: Loose) => only(t, ["name", "rate_ppm", "amount_minor"])), ...(line.tax ? { tax: only(line.tax, ["treatment", "reason"]) } : {}),
      source_snapshot: only(line.source_snapshot, ["kind", "description", "quantity", "unit", "amount_minor", "rate_minor", "currency"]) })),
  };
}

/** The invoice as a standalone print-ready page (invoice_document): the same document view, drawn at once from the embedded result. */
export function invoiceDocument(version: string, payload: { ok: true; data: object; demo?: boolean }): string {
  const data = JSON.stringify({ ...payload, data: printedInvoice(payload.data) }).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return viewDocument("Invoice", version, documentStyles + ":root{color-scheme:light}", script + `\nwindow.OTIS_DOCUMENT = true; window.otisRender(${data});`);
}
