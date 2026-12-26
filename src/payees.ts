import type { Expense } from "./models";
import { maySameName } from "./names";

/*
 * Who the business paid, from its recorded expenses: totals per vendor, and for a US business the payees a year's
 * Forms 1099-NEC and 1099-MISC may be due for. These lists are candidates to check with an accountant, never a filing
 * and never a decision that a form is or isn't due. A fact nobody recorded is named as missing, not assumed.
 *
 * The lines come from the IRS, by the year the payment was made (read 2026-12-25):
 * - Instructions for Forms 1099-MISC and 1099-NEC, Rev. December 2026 (services, attorneys' fees and rent 2,000;
 *   gross proceeds paid to an attorney stay at 600; card and network payments are left to the processor's 1099-K).
 * - Publication 15 (2027), What's New: 2,000 or more for payments made in 2026, 2,100 or more for 2027.
 */
const IRS_1099 = { url: "https://www.irs.gov/instructions/i1099mec", title: "Instructions for Forms 1099-MISC and 1099-NEC (Rev. December 2026)" };
const PUB_15 = { url: "https://www.irs.gov/publications/p15", title: "Publication 15 (2027)" };
const LINES = [
  { year: 2025, general_minor: 60_000, attorney_proceeds_minor: 60_000, sources: [IRS_1099] },
  { year: 2026, general_minor: 200_000, attorney_proceeds_minor: 60_000, sources: [IRS_1099, PUB_15] },
  { year: 2027, general_minor: 210_000, attorney_proceeds_minor: 60_000, sources: [PUB_15, IRS_1099] },
];
const CHECKED_ON = "2026-12-25";

const PROCESSORS = new Set(["card", "paypal", "stripe"]);
export const vendorKey = (vendor: string) => vendor.trim().toLowerCase().replace(/\s+/g, " ");
const total = (list: Expense[]) => list.reduce((sum, e) => sum + e.cost_minor, 0);

/** The day an expense was paid: the recorded day, else the day it was incurred unless it is marked unpaid. */
export const paidDay = (e: Expense): string | undefined => e.unpaid ? undefined : e.paid_on ?? e.incurred_on;

export type Vendor = { key: string; name: string; entity: string; w9: string; expenses: Expense[] };
/** Expenses by vendor, whatever the capitals or spaces, with the latest details recorded for each. */
export function vendors(expenses: Expense[]): Vendor[] {
  const map = new Map<string, Vendor>();
  for (const e of expenses) {
    const key = vendorKey(e.vendor), row = map.get(key) ?? { key, name: e.vendor.trim(), entity: "unknown", w9: "unknown", expenses: [] };
    row.expenses.push(e);
    if (e.vendor_details?.entity) row.entity = e.vendor_details.entity;
    if (e.vendor_details?.w9) row.w9 = e.vendor_details.w9;
    map.set(key, row);
  }
  return [...map.values()];
}

/** Vendor spellings that may be one payee. Their totals stay apart until the user says so, which can hide a payee over a 1099 line. */
export function similarVendors(names: string[], name?: string): string[][] {
  const unique = [...new Map(names.map(n => [vendorKey(n), n.trim()])).values()];
  if (name !== undefined) { const found = unique.filter(n => vendorKey(n) !== vendorKey(name) && maySameName(n, name)); return found.length ? [found] : []; }
  const groups: string[][] = [];
  for (const n of [...unique].sort((a, b) => a.length - b.length)) {
    const group = groups.find(g => maySameName(g[0], n));
    if (group) group.push(n); else groups.push([n]);
  }
  return groups.filter(g => g.length > 1);
}

/** What was paid to each vendor in a window, by how it was paid, with what is still unpaid today. */
export function vendorTotals(all: Expense[], shown: Expense[]) {
  const details = new Map(vendors(all).map(v => [v.key, v]));
  return vendors(shown).map(v => {
    const paid = v.expenses.filter(e => !e.unpaid);
    return {
      vendor: v.name, entity: details.get(v.key)!.entity, w9: details.get(v.key)!.w9, cost_minor: total(v.expenses),
      paid_directly_minor: total(paid.filter(e => e.payment_method && !PROCESSORS.has(e.payment_method))),
      paid_by_card_or_processor_minor: total(paid.filter(e => e.payment_method && PROCESSORS.has(e.payment_method))),
      paid_method_unknown_minor: total(paid.filter(e => !e.payment_method)),
      unpaid_minor: total(v.expenses.filter(e => e.unpaid)),
      paid_for: [...new Set(v.expenses.flatMap(e => e.paid_for ? [e.paid_for] : []))]
    };
  }).sort((a, b) => b.cost_minor - a.cost_minor || a.vendor.localeCompare(b.vendor));
}

type Payee = { payee: string; paid_for: string; total_minor: number; by_card_or_processor_minor: number; entity: string; w9: string; missing?: string[]; payments?: Payment[]; more_payments?: number };
type Payment = { paid_on: string; billed_on: string; cost_minor: number };
const SHOWN = 24;

/** The payments a total counts, by the day paid, so it can be checked against the bills. A long list shows the latest ones. */
function counted(list: Expense[]): Pick<Payee, "payments" | "more_payments"> {
  const payments = list.map(e => ({ paid_on: paidDay(e)!, billed_on: e.incurred_on, cost_minor: e.cost_minor })).sort((a, b) => a.paid_on.localeCompare(b.paid_on));
  return { payments: payments.slice(-SHOWN), ...(payments.length > SHOWN ? { more_payments: payments.length - SHOWN } : {}) };
}

/** The payees of one calendar year sorted for Forms 1099, from payments made up to `through`. */
export function candidates1099(expenses: Expense[], through: string) {
  const year = Number(through.slice(0, 4)), line = LINES.find(l => l.year === year);
  if (!line) return { year, through, available: false as const, notice: `Otis holds the IRS lines for payments made in ${LINES.map(l => l.year).join(", ")}. Check ${IRS_1099.url} for ${year}.` };
  const nec: Payee[] = [], misc: (Payee & { box: string })[] = [], corporations: Payee[] = [], processor: Payee[] = [], below: Payee[] = [], check: Payee[] = [];
  const paidOf = (list: Expense[]) => list.filter(e => { const day = paidDay(e); return day !== undefined && day >= `${year}-01-01` && day <= through; });

  for (const v of vendors(expenses)) {
    const paid = paidOf(v.expenses);
    if (!paid.length) continue;
    const direct = (e: Expense) => !!e.payment_method && !PROCESSORS.has(e.payment_method);
    const settled = new Set<string>();
    const groups = [
      { what: "services", kinds: ["services", "attorney_fees"], line: line.general_minor },
      { what: "rent", kinds: ["rent"], line: line.general_minor },
      { what: "attorney_settlement", kinds: ["attorney_settlement"], line: line.attorney_proceeds_minor },
    ];
    for (const g of groups) {
      const list = paid.filter(e => e.paid_for && g.kinds.includes(e.paid_for));
      if (!list.length) continue;
      settled.add(g.what);
      const row: Payee = { payee: v.name, paid_for: list.some(e => e.paid_for === "attorney_fees") ? "attorney_fees" : g.what, total_minor: total(list.filter(direct)),
        by_card_or_processor_minor: total(list.filter(e => e.payment_method && PROCESSORS.has(e.payment_method))), entity: v.entity, w9: v.w9 };
      // What is missing matters only when it could carry the payee over the line.
      const noMethod = total(list.filter(e => !e.payment_method)), noKind = total(paid.filter(e => !e.paid_for && (direct(e) || !e.payment_method)));
      if (row.total_minor < g.line) {
        if (row.total_minor + noMethod + noKind >= g.line) check.push({ ...row, total_minor: row.total_minor + noMethod + noKind, missing: [...(noMethod ? ["payment_method"] : []), ...(noKind ? ["paid_for"] : [])] });
        else if (row.total_minor + row.by_card_or_processor_minor >= g.line) processor.push(row);
        else if (row.total_minor > 0) below.push(row);
        continue;
      }
      Object.assign(row, counted(list.filter(direct)));
      // Attorneys are reported even when incorporated: their fees on 1099-NEC, gross proceeds on 1099-MISC.
      const attorneyOnly = g.what === "attorney_settlement" || (g.what === "services" && total(list.filter(e => e.paid_for === "attorney_fees" && direct(e))) >= g.line);
      if (!attorneyOnly && ["corporation", "llc_corporation"].includes(v.entity)) corporations.push(row);
      else if (g.what === "services") nec.push(row);
      else misc.push({ ...row, box: g.what === "rent" ? "1 Rents" : "10 Gross proceeds paid to an attorney" });
    }
    // Nothing says what these payments were for: name the vendor only when they could reach the line.
    if (!settled.size) {
      const open = paid.filter(e => !e.paid_for && (direct(e) || !e.payment_method));
      if (total(open) >= line.general_minor) check.push({ payee: v.name, paid_for: "unknown", total_minor: total(open), by_card_or_processor_minor: total(paid.filter(e => !e.paid_for && e.payment_method && PROCESSORS.has(e.payment_method))),
        entity: v.entity, w9: v.w9, missing: ["paid_for", ...(open.some(e => !e.payment_method) ? ["payment_method"] : [])] });
    }
  }
  const order = <T extends Payee>(list: T[]) => list.sort((a, b) => b.total_minor - a.total_minor || a.payee.localeCompare(b.payee));
  const assumed = paidOf(expenses).filter(e => !e.paid_on).length;
  return {
    year, through, available: true as const,
    lines: { services_minor: line.general_minor, attorney_fees_minor: line.general_minor, rent_minor: line.general_minor, attorney_settlement_minor: line.attorney_proceeds_minor },
    form_1099_nec: order(nec), form_1099_misc: order(misc), corporations_to_confirm: order(corporations), card_or_processor_only: order(processor), below_the_line: order(below), needs_a_fact: order(check),
    checked_on: CHECKED_ON, sources: line.sources,
    notice: [`For payments made in ${year}, the federal line is $${line.general_minor / 100} for services and rent${year > 2025 ? "; the older $600 line no longer applies to them" : ""}. Payees in below_the_line are under it and need no federal form for these payments.`,
      "Candidates to check with an accountant, not tax advice or a filing. Totals count payments made in the year outside cards, PayPal and Stripe, which their processors report on Form 1099-K. payments lists what a total counts, by the day paid: a bill from an earlier year counts in the year it was paid.",
      "Corporations are usually exempt, except for payments to attorneys and for medical care. Royalties, prizes, medical payments, rent paid through a property manager and vendors outside the US follow rules this list does not sort. A state may use a lower line.",
      ...(assumed ? [`${assumed} payment${assumed === 1 ? " has" : "s have"} no recorded payment day and count${assumed === 1 ? "s" : ""} on the day of the bill.`] : [])].join(" ")
  };
}

/** Expenses that look entered twice: one vendor, one cost, bill days at most five days apart. */
export function possibleDuplicates(expenses: Expense[]) {
  const found: { vendor: string; cost_minor: number; expense_ids: string[]; incurred_on: string[] }[] = [];
  for (const v of vendors(expenses)) {
    const list = [...v.expenses].sort((a, b) => a.incurred_on.localeCompare(b.incurred_on));
    list.forEach((a, n) => list.slice(n + 1).forEach(b => {
      if (a.cost_minor === b.cost_minor && a.cost_minor > 0 && Date.parse(b.incurred_on) - Date.parse(a.incurred_on) <= 5 * 86_400_000)
        found.push({ vendor: v.name, cost_minor: a.cost_minor, expense_ids: [a.id, b.id], incurred_on: [a.incurred_on, b.incurred_on] });
    }));
  }
  return found;
}

const FACTS = ["due_on", "paid_on", "unpaid", "payment_method", "paid_for", "vendor_details"] as const;
type Facts = Pick<Expense, typeof FACTS[number]>;
/** An expense being replaced keeps the payment facts the new version doesn't mention, so an older assistant can't erase them. */
export function keepPaymentFacts<T extends Omit<Facts, "payment_method"> & { payment_method?: Facts["payment_method"] | null; vendor: string }>(old: Expense | null, next: T): Omit<T, "payment_method"> & Facts {
  const { unpaid, ...rest } = next, sameVendor = !!old && vendorKey(old.vendor) === vendorKey(next.vendor);
  const details = { ...(sameVendor ? old.vendor_details : {}), ...next.vendor_details };
  const open = unpaid ?? (next.paid_on ? false : old?.unpaid ?? false);
  const kept: Facts = { due_on: next.due_on ?? old?.due_on, paid_for: next.paid_for ?? old?.paid_for,
    payment_method: next.payment_method === null ? undefined : next.payment_method ?? (open && !old?.unpaid ? undefined : old?.payment_method),
    paid_on: open ? undefined : next.paid_on ?? old?.paid_on, unpaid: open || undefined, vendor_details: Object.keys(details).length ? details : undefined };
  const result: Record<string, unknown> = { ...rest };
  for (const key of FACTS) if (kept[key] === undefined) delete result[key]; else result[key] = kept[key];
  return result as Omit<T, "payment_method"> & Facts;
}

/** What a US business should still ask about someone it pays for services or rent, while the owner is talking about them. */
export function payeeQuestions(business: { tax_profile?: { country?: string } }, expense: Expense, all: Expense[]): string | undefined {
  if (business.tax_profile?.country !== "US" || !["services", "rent", "attorney_fees", "attorney_settlement"].includes(expense.paid_for ?? "")) return undefined;
  const payee = vendors([...all.filter(e => e.id !== expense.id), expense]).find(v => v.key === vendorKey(expense.vendor))!;
  const missing = [...(payee.entity === "unknown" ? ["what kind of business they are (individual, LLC, corporation)"] : []), ...(payee.w9 === "unknown" ? ["whether their W-9 is on file"] : [])];
  return missing.length ? `Not recorded for ${payee.name}: ${missing.join(" and ")}. The 1099 list needs it. Ask once, and save the answer with this expense (vendor_details).` : undefined;
}
