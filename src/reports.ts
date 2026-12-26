import { schemas, type Billable, type ClientRecord, type Credit, type CreditNote, type Expense, type Invoice, type InvoiceEvent, type Payment, type Refund, type Timer } from "./models";
import type { z } from "zod";
import { candidates1099, paidDay, possibleDuplicates, similarVendors, vendorKey, vendorTotals } from "./payees";
import { addDays } from "./projects";

/*
 * Receivables, reports and search, computed from a business's records. One set of functions serves the private
 * BusinessStore and the demo account, so both answer alike. Reports read every record of the kinds they need; Otis
 * businesses are small enough for that. All money is in the business currency's minor units.
 *
 * Dates: invoices count on the day they were issued, payments on the day received, expenses on the day incurred and
 * work on the day it was done (`worked_on`, when given) or else the day it was recorded (`recorded_at`, set since 1.1;
 * older items have neither and are counted in totals but in no period, which the report notes).
 */

export type Books = {
  currency: string; today: string; business_name: string;
  clients: ClientRecord[]; billables: Billable[]; expenses: Expense[]; invoices: Invoice[]; payments: Payment[]; timers: Timer[];
  /** Since 1.1: credit notes, and what reduces an invoice besides payments (credit notes and applied client credit). Reversed payments are left out by the caller. */
  credit_notes?: CreditNote[]; settlements?: Settlement[]; credits?: Credit[]; refunds?: Refund[];
  /** Recorded sends and reminders, and the country in the business's tax profile. */
  invoice_events?: InvoiceEvent[]; country?: string;
};
export type Settlement = { invoice_id: string; amount_minor: number; date: string; reference: string; kind: "credit_note" | "credit" };

type Period = "month" | "quarter" | "year";
export type Metric = { key: string; label: string; unit: "money" | "hours" | "count" | "percent" };
export type Report = {
  report: string; title: string; currency: string; from: string; to: string; period: Period;
  metrics: Metric[]; totals: Record<string, number>;
  periods: { period: string; values: Record<string, number> }[];
  rows_label: string; rows: { key: string; label: string; values: Record<string, number> }[];
  notes: string[];
};

const day = (iso: string) => iso.slice(0, 10);
/** The day an invoice or credit note was issued, where the business is. Before 1.3.1 only the moment was kept: those stay on its day in UTC. */
const issuedOn = (record: { issued_on?: string; issued_at?: string }) => record.issued_on ?? day(record.issued_at!);
const nameOf = (books: Books, id?: string) => books.clients.find(client => client.id === id)?.name ?? (id ? "Unknown client" : "No client");
const paidOn = (books: Books, invoiceId: string) => books.payments.filter(p => p.invoice_id === invoiceId).reduce((sum, p) => sum + p.amount_minor, 0)
  + (books.settlements ?? []).filter(s => s.invoice_id === invoiceId).reduce((sum, s) => sum + s.amount_minor, 0);
const creditNotes = (books: Books, r: { from: string; to: string }, input: { client_id?: string }) => (books.credit_notes ?? []).filter(n => within(issuedOn(n), r) && forClient(input, n.client_id));
const issued = (books: Books) => books.invoices.filter(invoice => invoice.status === "issued");
const hoursOf = (item: Billable) => item.kind === "time" && /^(hours?|hrs?|h)$/i.test(item.unit.trim()) ? Number(item.quantity) : 0;
const round2 = (n: number) => Math.round(n * 100) / 100;
/** The day work counts on: the day it was done if given, else the day it was recorded. */
export const workDay = (b: Billable) => b.worked_on ?? b.recorded_on ?? (b.recorded_at ? day(b.recorded_at) : undefined);

function periodKey(date: string, period: Period): string {
  if (period === "year") return date.slice(0, 4);
  if (period === "quarter") return `${date.slice(0, 4)}-Q${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}`;
  return date.slice(0, 7);
}
/** Every period key from `from` to `to`, so empty months still show. */
function periodKeys(from: string, to: string, period: Period): string[] {
  const keys: string[] = [];
  const cursor = new Date(`${from.slice(0, 7)}-01T00:00:00Z`), end = new Date(`${to}T00:00:00Z`);
  while (cursor <= end && keys.length < 400) {
    const key = periodKey(cursor.toISOString().slice(0, 10), period);
    if (keys[keys.length - 1] !== key) keys.push(key);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return keys;
}
/** The report window: the given dates, or the last twelve months to today. */
export function range(input: { from?: string; to?: string }, today: string): { from: string; to: string } {
  const to = input.to ?? today;
  if (input.from) return { from: input.from, to };
  const start = new Date(`${to.slice(0, 7)}-01T00:00:00Z`); start.setUTCMonth(start.getUTCMonth() - 11);
  return { from: start.toISOString().slice(0, 10), to };
}
const within = (date: string | undefined, r: { from: string; to: string }) => !!date && date >= r.from && date <= r.to;

function build(report: string, title: string, books: Books, r: { from: string; to: string }, period: Period, metrics: Metric[], rowsLabel: string,
  entries: { date?: string; row: string; rowLabel: string; values: Record<string, number>; rowValues?: Record<string, number>; totalValues?: Record<string, number> }[], notes: string[] = []): Report {
  const zero = () => Object.fromEntries(metrics.map(m => [m.key, 0]));
  const totals = zero();
  const periods = new Map(periodKeys(r.from, r.to, period).map(key => [key, zero()]));
  const rows = new Map<string, { key: string; label: string; values: Record<string, number> }>();
  let undated = 0;
  for (const entry of entries) {
    const row = rows.get(entry.row) ?? { key: entry.row, label: entry.rowLabel, values: zero() };
    const bucket = entry.date ? periods.get(periodKey(entry.date, period)) : undefined;
    if (!entry.date) undated++;
    for (const [key, value] of Object.entries(entry.values)) {
      totals[key] += value; row.values[key] += value;
      if (bucket) bucket[key] += value;
    }
    // rowValues count on the row only, totalValues in the totals and periods only: a line taxed by two components
    // shows its net amount on both tax rows but counts it once overall.
    for (const [key, value] of Object.entries(entry.rowValues ?? {})) row.values[key] += value;
    for (const [key, value] of Object.entries(entry.totalValues ?? {})) { totals[key] += value; if (bucket) bucket[key] += value; }
    rows.set(entry.row, row);
  }
  const tidy = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, metrics.find(m => m.key === k)?.unit === "hours" ? round2(v) : v]));
  const first = metrics[0].key;
  return { report, title, currency: books.currency, from: r.from, to: r.to, period, metrics, totals: tidy(totals),
    periods: [...periods].map(([key, values]) => ({ period: key, values: tidy(values) })),
    rows_label: rowsLabel, rows: [...rows.values()].map(row => ({ ...row, values: tidy(row.values) })).sort((a, b) => b.values[first] - a.values[first] || a.label.localeCompare(b.label)),
    notes: [...notes, ...(undated ? [`${undated} item${undated === 1 ? " has" : "s have"} no recorded date (recorded before Otis 1.1): counted in the totals, not in any period.`] : [])] };
}

type ReportInput = { from?: string; to?: string; period?: Period; client_id?: string };
const forClient = (input: ReportInput, clientId?: string) => !input.client_id || input.client_id === clientId;

export function revenueReport(books: Books, input: ReportInput): Report {
  const r = range(input, books.today), period = input.period ?? "month";
  const entries = [
    ...issued(books).filter(i => within(issuedOn(i), r) && forClient(input, i.client_id))
      .map(i => ({ date: issuedOn(i), row: i.client_id, rowLabel: nameOf(books, i.client_id), values: { invoiced: i.total_minor, net: i.net_minor, tax: i.tax_minor } })),
    ...books.payments.filter(p => within(p.received_on, r)).map(p => ({ p, invoice: books.invoices.find(i => i.id === p.invoice_id) }))
      .filter(({ invoice }) => forClient(input, invoice?.client_id))
      .map(({ p, invoice }) => ({ date: p.received_on, row: invoice?.client_id ?? "", rowLabel: nameOf(books, invoice?.client_id), values: { paid: p.amount_minor } })),
    ...creditNotes(books, r, input).map(n => ({ date: issuedOn(n), row: n.client_id, rowLabel: nameOf(books, n.client_id), values: { invoiced: -n.amount_minor, net: -n.net_minor, tax: -n.tax_minor } })),
  ];
  return build("revenue", "Revenue", books, r, period, [
    { key: "invoiced", label: "Invoiced", unit: "money" }, { key: "paid", label: "Paid", unit: "money" },
    { key: "net", label: "Invoiced before tax", unit: "money" }, { key: "tax", label: "Tax invoiced", unit: "money" }], "Client", entries,
    ["Invoiced counts issued invoices on their issue day, less credit notes on theirs; paid counts reported payments on the day received. Void invoices are left out.",
      ...((books.credits ?? []).some(c => c.source !== "credit_note" && within(c.received_on, r) && forClient(input, c.client_id)) ? ["Paid leaves out money received as client credit, such as deposits and overpayments, also once it is applied to an invoice. cash_report counts all money received."] : [])]);
}

export function cashReport(books: Books, input: ReportInput): Report {
  const r = range(input, books.today), period = input.period ?? "month";
  const entries = books.payments.filter(p => within(p.received_on, r)).map(p => ({ p, invoice: books.invoices.find(i => i.id === p.invoice_id) }))
    .filter(({ invoice }) => forClient(input, invoice?.client_id))
    .map(({ p, invoice }) => ({ date: p.received_on, row: invoice?.client_id ?? "", rowLabel: nameOf(books, invoice?.client_id), values: { received: p.amount_minor, payments: 1 } }))
    .concat((books.credits ?? []).filter(c => c.source !== "credit_note" && within(c.received_on, r) && forClient(input, c.client_id))
      .map(c => ({ date: c.received_on, row: c.client_id, rowLabel: nameOf(books, c.client_id), values: { received: c.amount_minor, payments: 1 } })))
    .concat((books.refunds ?? []).filter(f => within(f.refunded_on, r) && forClient(input, f.client_id))
      .map(f => ({ date: f.refunded_on, row: f.client_id, rowLabel: nameOf(books, f.client_id), values: { received: -f.amount_minor, payments: 0 } })));
  return build("cash", "Payments received", books, r, period, [{ key: "received", label: "Received", unit: "money" }, { key: "payments", label: "Payments", unit: "count" }], "Client", entries,
    ["Reported payments and client credit received, less refunds; not verified bank activity."]);
}

type ExpenseInput = ReportInput & { category?: string; group_by?: "category" | "vendor"; basis?: "incurred" | "paid" };
export function expenseReport(books: Books, input: ExpenseInput) {
  const r = range(input, books.today), period = input.period ?? "month", byVendor = input.group_by === "vendor", paid = input.basis === "paid";
  const asked = books.expenses.filter(e => forClient(input, e.client_id) && (!input.category || e.category.toLowerCase() === input.category.toLowerCase()));
  const on = (e: Expense) => paid ? paidDay(e) : e.incurred_on, shown = asked.filter(e => within(on(e), r));
  const unpaid = asked.filter(e => e.unpaid && (paid ? e.incurred_on <= r.to : within(e.incurred_on, r))), assumed = shown.filter(e => paid && !e.paid_on).length;
  const report = build(byVendor ? "expenses_by_vendor" : paid ? "expenses_paid" : "expenses", byVendor ? "Expenses by vendor" : paid ? "Expenses paid" : "Expenses", books, r, period,
    [{ key: "cost", label: "Cost", unit: "money" }, { key: "billable", label: "Billed to clients", unit: "money" }, { key: "expenses", label: "Expenses", unit: "count" }], byVendor ? "Vendor" : "Category",
    shown.map(e => ({ date: on(e), row: byVendor ? vendorKey(e.vendor) : e.category.toLowerCase(), rowLabel: byVendor ? e.vendor.trim() : e.category, values: { cost: e.cost_minor, billable: e.billable_amount_minor ?? 0, expenses: 1 } })), [
      ...(paid ? ["Counted on the day paid. Unpaid bills are left out."] : []),
      ...(assumed ? [`${assumed} expense${assumed === 1 ? " has" : "s have"} no recorded payment day and count${assumed === 1 ? "s" : ""} on the day of the bill.`] : [])]);
  const duplicates = possibleDuplicates(shown), alike = byVendor ? similarVendors(books.expenses.map(e => e.vendor)) : [];
  return { ...report, basis: paid ? "paid" as const : "incurred" as const,
    ...(unpaid.length ? { unpaid: { total_minor: unpaid.reduce((s, e) => s + e.cost_minor, 0), bills: unpaid.slice(0, 50).map(e => ({ expense_id: e.id, vendor: e.vendor, cost_minor: e.cost_minor, incurred_on: e.incurred_on, due_on: e.due_on ?? null })), more_bills: Math.max(0, unpaid.length - 50) } } : {}),
    ...(duplicates.length ? { possible_duplicates: duplicates } : {}),
    ...(alike.length ? { possible_same_vendor: alike, possible_same_vendor_notice: "These names may be one vendor, and their totals are counted apart. Ask the user; if they are one, save the expenses again under one name before relying on the totals or the 1099 lists." } : {}),
    // Everything a payee was paid counts for Forms 1099, so these lists ignore a client or category filter by leaving themselves out.
    ...(byVendor ? { vendors: vendorTotals(books.expenses, shown), ...(books.country === "US" && !input.client_id && !input.category ? { us_1099: candidates1099(books.expenses, r.to) } : {}) } : {}) };
}

export function timeReport(books: Books, input: ReportInput): Report {
  const r = range(input, books.today), period = input.period ?? "month";
  const entries = books.billables.filter(b => hoursOf(b) > 0 && forClient(input, b.client_id) && (!workDay(b) || within(workDay(b), r)))
    .map(b => {
      const hours = hoursOf(b), share = b.amount_minor ? b.remaining_minor / b.amount_minor : 0;
      return { date: workDay(b), row: b.client_id, rowLabel: nameOf(books, b.client_id),
        values: { hours, unbilled_hours: hours * share, amount: b.amount_minor, unbilled: b.remaining_minor } };
    });
  return build("time", "Time", books, r, period, [{ key: "hours", label: "Hours", unit: "hours" }, { key: "unbilled_hours", label: "Hours not yet invoiced", unit: "hours" },
    { key: "amount", label: "Value", unit: "money" }, { key: "unbilled", label: "Not yet invoiced", unit: "money" }], "Client", entries,
    ["Hours count time items recorded in hours, including timers. Partly invoiced items count their remaining share as not yet invoiced."]);
}

export function aiUsageReport(books: Books, input: ReportInput): Report {
  const r = range(input, books.today), period = input.period ?? "month";
  const entries = books.billables.filter(b => b.kind === "ai_usage" && forClient(input, b.client_id) && (!workDay(b) || within(workDay(b), r)))
    .map(b => ({ date: workDay(b), row: b.client_id, rowLabel: nameOf(books, b.client_id),
      values: { cost: b.cost_minor ?? 0, billed: b.amount_minor, remaining: b.remaining_minor, measured: b.measurement === "measured" ? 1 : 0, estimated: b.measurement === "estimated" ? 1 : 0 } }));
  return build("ai_usage", "AI usage", books, r, period, [{ key: "billed", label: "Price to clients", unit: "money" }, { key: "cost", label: "Cost", unit: "money" },
    { key: "remaining", label: "Not yet invoiced", unit: "money" }, { key: "measured", label: "Measured items", unit: "count" }, { key: "estimated", label: "Estimated items", unit: "count" }], "Client", entries);
}

export function profitabilityReport(books: Books, input: ReportInput): Report {
  const r = range(input, books.today), period = input.period ?? "month";
  const revenue = issued(books).filter(i => within(issuedOn(i), r) && forClient(input, i.client_id)).flatMap(i => [
    { date: issuedOn(i), row: i.client_id, rowLabel: nameOf(books, i.client_id), values: { revenue: i.net_minor, costs: 0, profit: i.net_minor } },
    // Recorded costs of billed AI usage are direct costs of that revenue. Billed-back expenses count below, once.
    ...i.lines.filter(l => l.source_snapshot.kind === "ai_usage" && l.source_snapshot.cost_minor)
      .map(l => { const cost = Math.round((l.source_snapshot.cost_minor ?? 0) * l.amount_minor / (l.source_snapshot.amount_minor || 1));
        return { date: issuedOn(i), row: i.client_id, rowLabel: nameOf(books, i.client_id), values: { revenue: 0, costs: cost, profit: -cost } }; })]);
  revenue.push(...creditNotes(books, r, input).map(n => ({ date: issuedOn(n), row: n.client_id, rowLabel: nameOf(books, n.client_id), values: { revenue: -n.net_minor, costs: 0, profit: -n.net_minor } })));
  const costs = books.expenses.filter(e => e.client_id && within(e.incurred_on, r) && forClient(input, e.client_id))
    .map(e => ({ date: e.incurred_on, row: e.client_id!, rowLabel: nameOf(books, e.client_id), values: { revenue: 0, costs: e.cost_minor, profit: -e.cost_minor } }));
  const report = build("profitability", "Profitability", books, r, period, [{ key: "revenue", label: "Revenue before tax", unit: "money" },
    { key: "costs", label: "Direct costs", unit: "money" }, { key: "profit", label: "Profit", unit: "money" }], "Client", [...revenue, ...costs],
    ["Revenue is issued invoices before tax. Direct costs are client expenses and the recorded cost of billed AI usage. Your own time is not a cost here."]);
  const margin = (v: Record<string, number>) => v.revenue ? Math.round(v.profit * 1000 / v.revenue) / 10 : 0;
  report.metrics.push({ key: "margin", label: "Margin", unit: "percent" });
  report.totals.margin = margin(report.totals);
  for (const row of [...report.rows, ...report.periods]) row.values.margin = margin(row.values);
  return report;
}

/**
 * The whole business: all income less all expenses. Issued basis counts invoices before tax on their issue day and
 * expenses on the bill's day. Cash basis counts money on the day it moved: each payment without the share of sales tax
 * inside it, client credit when received, refunds when paid, and expenses when paid.
 */
export function businessProfitReport(books: Books, input: ReportInput & { basis?: "issued" | "cash" }): Report & { basis: "issued" | "cash" } {
  const r = range(input, books.today), period = input.period ?? "month", cash = input.basis === "cash";
  const income = (date: string, amount: number, tax: number) => ({ date, row: "income", rowLabel: "Income", values: { revenue: amount, costs: 0, profit: amount, sales_tax: tax } });
  const cost = (date: string, e: Expense) => ({ date, row: `expense:${e.category.toLowerCase()}`, rowLabel: e.category, values: { revenue: 0, costs: e.cost_minor, profit: -e.cost_minor, sales_tax: 0 } });
  const invoices = new Map(books.invoices.map(i => [i.id, i]));
  // Half up on whole numbers: amount and tax can multiply past what a double holds exactly.
  const taxInside = (amount: number, i?: Invoice) => i && i.total_minor > 0 ? Number((2n * BigInt(amount) * BigInt(i.tax_minor) + BigInt(i.total_minor)) / (2n * BigInt(i.total_minor))) : 0;
  const entries = cash ? [
    ...books.payments.filter(p => within(p.received_on, r)).map(p => { const tax = taxInside(p.amount_minor, invoices.get(p.invoice_id)); return income(p.received_on, p.amount_minor - tax, tax); }),
    ...(books.credits ?? []).filter(c => c.source !== "credit_note" && within(c.received_on, r)).map(c => income(c.received_on, c.amount_minor, 0)),
    ...(books.refunds ?? []).filter(f => within(f.refunded_on, r)).map(f => income(f.refunded_on, -f.amount_minor, 0)),
  ] : [
    ...issued(books).filter(i => within(issuedOn(i), r)).map(i => income(issuedOn(i), i.net_minor, i.tax_minor)),
    ...creditNotes(books, r, {}).map(n => income(issuedOn(n), -n.net_minor, -n.tax_minor)),
  ];
  const on = (e: Expense) => cash ? paidDay(e) : e.incurred_on, spent = books.expenses.filter(e => within(on(e), r));
  const assumed = cash ? spent.filter(e => !e.paid_on).length : 0, aiCost = books.billables.some(b => b.kind === "ai_usage" && b.cost_minor);
  const report = build("business_profit", cash ? "Business profit, cash basis" : "Business profit", books, r, period, [{ key: "revenue", label: "Income", unit: "money" }, { key: "costs", label: "Expenses", unit: "money" },
    { key: "profit", label: "Net profit", unit: "money" }, { key: "sales_tax", label: cash ? "Sales tax collected" : "Sales tax invoiced", unit: "money" }], "Income and expenses", [...entries, ...spent.map(e => cost(on(e)!, e))], [
    cash ? "Income is money received, less the sales tax inside it and refunds. Expenses count on the day paid; unpaid bills are left out." : "Income is issued invoices before tax, less credit notes. Expenses count on the day of the bill, paid or not.",
    "Only what is recorded in Otis: not depreciation, mileage, your own pay or income tax.",
    ...(cash && (books.credits ?? []).some(c => c.source !== "credit_note" && within(c.received_on, r)) ? ["Prepayments and deposits count in full when received; any sales tax in them is not taken out."] : []),
    ...(assumed ? [`${assumed} expense${assumed === 1 ? " has" : "s have"} no recorded payment day and count${assumed === 1 ? "s" : ""} on the day of the bill.`] : []),
    ...(aiCost ? ["The recorded cost of AI usage counts only when it is also saved as an expense."] : [])]);
  return { ...report, basis: cash ? "cash" : "issued" };
}

/** Splits `total` over `weights` in proportion, largest remainder first, so the parts add up exactly. */
function apportion(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map((_, i) => i === 0 ? total : 0);
  const exact = weights.map(w => total * w / sum), parts = exact.map(Math.trunc);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [Math.abs(x - parts[i]), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) { if (!left) break; const step = Math.sign(left); parts[i] += step; left -= step; }
  return parts;
}

/** A credit note's reductions per tax row: its net shared over the invoice's lines (each line's share reduces every
 * row that line's base appears on), its tax shared over the invoice's tax components. */
function creditTaxRows(invoice: Invoice, net: number, tax: number) {
  const rows = new Map<string, { row: string; rowLabel: string; taxable: number; tax: number }>();
  const add = (row: string, rowLabel: string, taxable: number, amount: number) => { const x = rows.get(row) ?? { row, rowLabel, taxable: 0, tax: 0 }; x.taxable += taxable; x.tax += amount; rows.set(row, x); };
  const netShares = apportion(net, invoice.lines.map(l => l.net_minor));
  const components = invoice.lines.flatMap(l => l.taxes.map(t => ({ line: l, t })));
  const taxShares = apportion(tax, components.map(c => c.t.amount_minor));
  invoice.lines.forEach((line, n) => {
    if (!line.taxes.length) add(`untaxed:${line.tax?.treatment ?? "none"}`, `No tax charged (${(line.tax?.treatment ?? "no treatment").replaceAll("_", " ")})`, netShares[n], 0);
    else for (const t of line.taxes) add(`${line.tax?.jurisdiction}:${t.name}:${t.rate_ppm}`, `${t.name} ${t.rate_ppm / 10_000}% (${line.tax?.jurisdiction})`, Math.round(netShares[n] * t.taxable_fraction_ppm / 1_000_000), 0);
  });
  components.forEach(({ line, t }, n) => add(`${line.tax?.jurisdiction}:${t.name}:${t.rate_ppm}`, `${t.name} ${t.rate_ppm / 10_000}% (${line.tax?.jurisdiction})`, 0, taxShares[n]));
  return [...rows.values()];
}

export function taxReport(books: Books, input: ReportInput): Report {
  const r = range(input, books.today), period = input.period ?? "quarter";
  type Entry = Parameters<typeof build>[7][number];
  const entries: Entry[] = issued(books).filter(i => within(issuedOn(i), r) && forClient(input, i.client_id)).flatMap(i => i.lines.flatMap((line): Entry[] => {
    if (!line.taxes.length) return [{ date: issuedOn(i), row: `untaxed:${line.tax?.treatment ?? "none"}`, rowLabel: `No tax charged (${(line.tax?.treatment ?? "no treatment").replaceAll("_", " ")})`, values: { taxable: line.net_minor, tax: 0 } }];
    return line.taxes.map((t, n) => ({ date: issuedOn(i), row: `${line.tax?.jurisdiction}:${t.name}:${t.rate_ppm}`, rowLabel: `${t.name} ${t.rate_ppm / 10_000}% (${line.tax?.jurisdiction})`,
      values: { tax: t.amount_minor }, rowValues: { taxable: Math.round(line.net_minor * t.taxable_fraction_ppm / 1_000_000) }, totalValues: { taxable: n === 0 ? line.net_minor : 0 } }));
  }));
  // A credit note reduces the rows of the invoice it corrects, in proportion: its tax over the invoice's tax components,
  // its net over the invoice's rows by their net.
  for (const note of creditNotes(books, r, input)) {
    const invoice = books.invoices.find(i => i.id === note.invoice_id), rows = invoice ? creditTaxRows(invoice, note.net_minor, note.tax_minor) : [];
    if (!rows.length) { entries.push({ date: issuedOn(note), row: "credit_notes", rowLabel: "Credit notes", values: { taxable: -note.net_minor, tax: -note.tax_minor } }); continue; }
    rows.forEach(x => entries.push({ date: issuedOn(note), row: x.row, rowLabel: x.rowLabel, values: { tax: -x.tax }, rowValues: { taxable: -x.taxable } }));
    entries.push({ date: issuedOn(note), row: rows[0].row, rowLabel: rows[0].rowLabel, values: {}, totalValues: { taxable: -note.net_minor } });
  }
  return build("tax", "Tax invoiced", books, r, period, [{ key: "tax", label: "Tax", unit: "money" }, { key: "taxable", label: "Net amount", unit: "money" }], "Tax", entries,
    ["From issued invoices on their issue day. This is what Otis recorded, not a tax return; check it with your accountant."]);
}

// Receivables ---------------------------------------------------------------------------------------------------

const BUCKETS = [
  { key: "current", label: "Not yet due", max: 0 }, { key: "1_30", label: "1–30 days overdue", max: 30 },
  { key: "31_60", label: "31–60 days overdue", max: 60 }, { key: "61_90", label: "61–90 days overdue", max: 90 },
  { key: "90_plus", label: "More than 90 days overdue", max: Infinity }];
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

const reminders = (events: InvoiceEvent[] = []) => {
  const list = events.filter(e => e.kind === "reminder"), last = list.map(e => e.on).sort().at(-1);
  return last ? { reminders: list.length, last_reminder_on: last } : {};
};
/** How each client has paid before: invoices paid in full, late ones, and the mean days from issue to the last payment. */
function paymentHistory(books: Books, input: { client_id?: string }) {
  const rows = new Map<string, { client_id: string; name: string; paid_invoices: number; paid_late: number; days: number; last_payment_on: string }>();
  for (const i of issued(books)) {
    if (!forClient(input, i.client_id) || paidOn(books, i.id) < i.total_minor) continue;
    const settled = [...books.payments.filter(p => p.invoice_id === i.id).map(p => p.received_on), ...(books.settlements ?? []).filter(s => s.invoice_id === i.id && s.kind === "credit").map(s => s.date)].sort().at(-1);
    if (!settled) continue;
    const row = rows.get(i.client_id) ?? { client_id: i.client_id, name: nameOf(books, i.client_id), paid_invoices: 0, paid_late: 0, days: 0, last_payment_on: settled };
    row.paid_invoices++; row.days += daysBetween(issuedOn(i), settled); if (settled > i.due_date) row.paid_late++; if (settled > row.last_payment_on) row.last_payment_on = settled;
    rows.set(i.client_id, row);
  }
  return [...rows.values()].sort((a, b) => b.paid_invoices - a.paid_invoices || a.name.localeCompare(b.name)).slice(0, 100)
    .map(({ days, ...row }) => ({ ...row, average_days_to_pay: Math.round(days * 10 / row.paid_invoices) / 10 }));
}

export function receivables(books: Books, input: { client_id?: string; limit?: number; offset?: number }) {
  const sent = new Map<string, InvoiceEvent[]>();
  for (const e of books.invoice_events ?? []) sent.set(e.invoice_id, [...(sent.get(e.invoice_id) ?? []), e]);
  const emails = new Map(books.clients.map(c => [c.id, c.email ?? null]));
  const open = issued(books).filter(i => forClient(input, i.client_id)).map(i => {
    const paid = paidOn(books, i.id), balance = i.total_minor - paid, overdue = Math.max(0, daysBetween(i.due_date, books.today));
    return { invoice_id: i.id, display_number: i.display_number ?? null, client_id: i.client_id, client_name: nameOf(books, i.client_id), total_minor: i.total_minor,
      paid_minor: paid, balance_minor: balance, issued_on: issuedOn(i), due_date: i.due_date, days_overdue: overdue,
      bucket: BUCKETS.find(b => overdue <= b.max)!.key, client_email: emails.get(i.client_id) ?? null, ...reminders(sent.get(i.id)) };
  }).filter(i => i.balance_minor > 0).sort((a, b) => b.days_overdue - a.days_overdue || b.balance_minor - a.balance_minor);
  const clients = new Map<string, { client_id: string; name: string; outstanding_minor: number; overdue_minor: number; invoices: number; oldest_days_overdue: number }>();
  for (const i of open) {
    const row = clients.get(i.client_id) ?? { client_id: i.client_id, name: i.client_name, outstanding_minor: 0, overdue_minor: 0, invoices: 0, oldest_days_overdue: 0 };
    row.outstanding_minor += i.balance_minor; row.invoices++;
    if (i.days_overdue > 0) row.overdue_minor += i.balance_minor;
    row.oldest_days_overdue = Math.max(row.oldest_days_overdue, i.days_overdue);
    clients.set(i.client_id, row);
  }
  const offset = input.offset ?? 0, limit = input.limit ?? open.length, next = offset + limit;
  return {
    currency: books.currency, as_of: books.today,
    outstanding_minor: open.reduce((s, i) => s + i.balance_minor, 0),
    overdue_minor: open.filter(i => i.days_overdue > 0).reduce((s, i) => s + i.balance_minor, 0),
    open_invoices: open.length, overdue_invoices: open.filter(i => i.days_overdue > 0).length,
    buckets: BUCKETS.map(b => ({ key: b.key, label: b.label, amount_minor: open.filter(i => i.bucket === b.key).reduce((s, i) => s + i.balance_minor, 0), invoices: open.filter(i => i.bucket === b.key).length })),
    clients: [...clients.values()].sort((a, b) => b.overdue_minor - a.overdue_minor || b.outstanding_minor - a.outstanding_minor),
    invoices: open.slice(offset, next), more_invoices: Math.max(0, open.length - next), next_offset: next < open.length ? next : null,
    payment_history: paymentHistory(books, input),
    notice: "Balances reflect reported payments, not verified bank activity."
  };
}

export function clientStatement(books: Books, input: { client_id: string; from?: string; to?: string; full_history?: boolean }) {
  const client = books.clients.find(c => c.id === input.client_id);
  if (!client) return null;
  // Default to the last 30 days; the assistant offers the full history, from the first entry.
  const to = input.to ?? books.today, window = input.from ? "custom" : input.full_history ? "full_history" : "last_30_days";
  const r = { from: input.from ?? (input.full_history ? "0000-01-01" : addDays(to, -29)), to };
  const events = [
    ...issued(books).filter(i => i.client_id === client.id).map(i => ({ date: issuedOn(i), kind: "invoice" as const, reference: i.display_number ?? i.id, invoice_id: i.id,
      description: `Invoice ${i.display_number ?? ""}, due ${i.due_date}`.replace("  ", " "), amount_minor: i.total_minor })),
    ...books.payments.filter(p => books.invoices.find(i => i.id === p.invoice_id)?.client_id === client.id)
      .map(p => { const invoice = books.invoices.find(i => i.id === p.invoice_id)!;
        return { date: p.received_on, kind: "payment" as const, reference: p.reference, invoice_id: p.invoice_id, description: `Payment for ${invoice.display_number ?? "invoice"}`, amount_minor: -p.amount_minor }; }),
    // The full account: a credit note counts in full (any excess becomes client credit), credit received counts when
    // received and a refund adds back. Applying credit to an invoice only moves money inside the account, so it is not an entry.
    ...(books.credit_notes ?? []).filter(n => n.client_id === client.id).map(n => ({ date: issuedOn(n), kind: "credit_note" as const, reference: n.display_number, invoice_id: n.invoice_id,
      description: `Credit note for ${n.invoice_display_number ?? "invoice"}`, amount_minor: -n.amount_minor })),
    ...(books.credits ?? []).filter(c => c.client_id === client.id && c.source !== "credit_note").map(c => ({ date: c.received_on, kind: "credit" as const, reference: c.reference, invoice_id: null,
      description: c.source === "deposit" ? "Deposit received" : "Payment received as credit", amount_minor: -c.amount_minor })),
    ...(books.refunds ?? []).filter(f => f.client_id === client.id).map(f => ({ date: f.refunded_on, kind: "refund" as const, reference: f.reference, invoice_id: null,
      description: "Refund of client credit", amount_minor: f.amount_minor })),
  ].sort((a, b) => a.date.localeCompare(b.date) || Number(b.kind === "invoice") - Number(a.kind === "invoice"));
  const opening = events.filter(e => e.date < r.from).reduce((s, e) => s + e.amount_minor, 0);
  let balance = opening;
  const entries = events.filter(e => within(e.date, r)).map(e => ({ ...e, balance_minor: (balance += e.amount_minor) }));
  if (window === "full_history") r.from = events[0]?.date ?? to;
  return { window, ...(window === "last_30_days" ? { offer: "This shows the last 30 days. Ask whether the user wants the client's entire account history (full_history: true)." } : {}), client: { id: client.id, name: client.name, email: client.email ?? null, billing_address: client.billing_address ?? null }, business_name: books.business_name,
    currency: books.currency, from: r.from, to: r.to, opening_balance_minor: opening, entries, closing_balance_minor: balance,
    notice: balance < 0 ? "A negative balance is client credit: money the client has paid ahead. Balances reflect reported payments, not verified bank activity." : "Balances reflect reported payments, not verified bank activity." };
}

export function dashboard(books: Books) {
  // The month figures come from the revenue, cash and expense reports, so the dashboard and the reports always agree.
  const month = books.today.slice(0, 7), open = receivables(books, {}), thisMonth = { from: `${month}-01`, to: books.today, period: "month" as const };
  return {
    currency: books.currency, as_of: books.today,
    unbilled_minor: books.billables.reduce((s, b) => s + b.remaining_minor, 0),
    on_drafts_minor: books.billables.reduce((s, b) => s + b.reserved_minor, 0),
    open_drafts: books.invoices.filter(i => i.status === "draft").length,
    outstanding_minor: open.outstanding_minor, overdue_minor: open.overdue_minor, overdue_invoices: open.overdue_invoices,
    invoiced_this_month_minor: revenueReport(books, thisMonth).totals.invoiced,
    received_this_month_minor: cashReport(books, thisMonth).totals.received,
    expenses_this_month_minor: books.expenses.filter(e => e.incurred_on.startsWith(month)).reduce((s, e) => s + e.cost_minor, 0),
    expenses_paid_this_month_minor: books.expenses.filter(e => paidDay(e)?.startsWith(month)).reduce((s, e) => s + e.cost_minor, 0),
    unpaid_bills_minor: books.expenses.filter(e => e.unpaid).reduce((s, e) => s + e.cost_minor, 0),
    running_timers: books.timers.filter(t => t.state === "running").length,
    stopped_timers_not_recorded: books.timers.filter(t => t.state === "stopped" && (t.minutes ?? 0) > 0).length,
    clients: books.clients.length
  };
}

// Search --------------------------------------------------------------------------------------------------------

type SearchKind = z.infer<typeof schemas.records_search>["kinds"][number];
export function search(books: Books, input: z.infer<typeof schemas.records_search>) {
  const words = input.query.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (...texts: (string | undefined | null)[]) => { const hay = texts.filter(Boolean).join(" ").toLowerCase(); return words.every(w => hay.includes(w)); };
  const kinds = new Set<SearchKind>(input.kinds.length ? input.kinds : ["client", "billable", "expense", "invoice", "payment", "timer"]);
  const results: { kind: SearchKind; id: string; label: string; detail: string }[] = [];
  if (kinds.has("client")) for (const c of books.clients) if (hit(c.name, c.email, c.billing_address, ...c.tax_ids)) results.push({ kind: "client", id: c.id, label: c.name, detail: c.email ?? "" });
  if (kinds.has("billable")) for (const b of books.billables) if (hit(b.description, b.reference, nameOf(books, b.client_id))) results.push({ kind: "billable", id: b.id, label: b.description, detail: `${nameOf(books, b.client_id)} · ${b.quantity} ${b.unit} · ${b.state}` });
  if (kinds.has("expense")) for (const e of books.expenses) if (hit(e.vendor, e.description, e.category, e.reference)) results.push({ kind: "expense", id: e.id, label: `${e.vendor}: ${e.description}`, detail: `${e.incurred_on} · ${e.category}` });
  if (kinds.has("invoice")) for (const i of books.invoices) if (hit(i.display_number, i.client_snapshot.name, i.note, ...i.lines.map(l => l.source_snapshot.description))) results.push({ kind: "invoice", id: i.id, label: i.display_number ? `Invoice ${i.display_number}` : `${i.status} invoice`, detail: `${i.client_snapshot.name} · due ${i.due_date}` });
  if (kinds.has("payment")) for (const p of books.payments) if (hit(p.reference)) results.push({ kind: "payment", id: p.id, label: p.reference, detail: `${p.received_on} · invoice ${books.invoices.find(i => i.id === p.invoice_id)?.display_number ?? p.invoice_id}` });
  if (kinds.has("timer")) for (const t of books.timers) if (hit(t.description, nameOf(books, t.client_id))) results.push({ kind: "timer", id: t.id, label: t.description, detail: `${nameOf(books, t.client_id)} · ${t.state}` });
  return { query: input.query, records: results.slice(0, input.limit), more: Math.max(0, results.length - input.limit) };
}

// Dispatch ------------------------------------------------------------------------------------------------------

export const REPORT_OPERATIONS = ["receivables_summary", "aging_report", "client_statement", "revenue_report", "cash_report", "expense_report", "time_report",
  "ai_usage_report", "profitability_report", "tax_report", "dashboard_summary", "records_search"] as const;
export type ReportOperation = typeof REPORT_OPERATIONS[number];
export const isReport = (operation: string): operation is ReportOperation => (REPORT_OPERATIONS as readonly string[]).includes(operation);

/** What to say when a report is asked for a window that ends before it starts: an answer of zeros would read as fact. */
export function backwards(input: { from?: string; to?: string }, today: string): string | null {
  const to = input.to ?? today;
  if (!input.from || input.from <= to) return null;
  return `\`from\` (${input.from}) is after \`to\` (${to}${input.to ? "" : ", today, because `to` was left out"}). Give a first day on or before the last day.`;
}

/** Runs a report operation over already-parsed input. Returns null when the named client does not exist. */
export function runReport(operation: ReportOperation, input: any, books: Books): unknown {
  if (input.client_id && !books.clients.some(c => c.id === input.client_id)) return null;
  switch (operation) {
    case "receivables_summary": return receivables(books, input);
    case "aging_report": { const { invoices, more_invoices, next_offset, payment_history, ...aging } = receivables(books, { client_id: input.client_id });
      return { ...aging, clients: aging.clients.map(c => ({ ...c, buckets: Object.fromEntries(BUCKETS.map(b => [b.key, invoices.filter(i => i.client_id === c.client_id && i.bucket === b.key).reduce((s, i) => s + i.balance_minor, 0)])) })) }; }
    case "client_statement": return clientStatement(books, input);
    case "revenue_report": return revenueReport(books, input);
    case "cash_report": return cashReport(books, input);
    case "expense_report": return expenseReport(books, input);
    case "time_report": return timeReport(books, input);
    case "ai_usage_report": return aiUsageReport(books, input);
    case "profitability_report": return input.scope === "business" ? businessProfitReport(books, input) : profitabilityReport(books, input);
    case "tax_report": return taxReport(books, input);
    case "dashboard_summary": return dashboard(books);
    case "records_search": return search(books, input);
  }
}

/** Expense categories in use, case-insensitively merged, most used first. */
export function expenseCategories(expenses: Expense[]) {
  const map = new Map<string, { category: string; expenses: number; cost_minor: number; last_used: string }>();
  for (const e of expenses) {
    const key = e.category.trim().toLowerCase(), row = map.get(key) ?? { category: e.category.trim(), expenses: 0, cost_minor: 0, last_used: e.incurred_on };
    row.expenses++; row.cost_minor += e.cost_minor; if (e.incurred_on > row.last_used) row.last_used = e.incurred_on;
    map.set(key, row);
  }
  return { categories: [...map.values()].sort((a, b) => b.expenses - a.expenses || a.category.localeCompare(b.category)) };
}
