import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { demoResult } from "../src/demo";
import type { DomainResult, Expense, Operation } from "../src/models";
import { privateOperation } from "../src/mcp";
import { candidates1099, keepPaymentFacts, possibleDuplicates } from "../src/payees";
import { rid } from "./auth-fixture";

const value = <T = any>(r: DomainResult): T => { if (!r.ok) throw new Error(`${r.code}: ${r.message}`); return r.data as T; };
let n = 0;
const expense = (vendor: string, cost: number, more: Partial<Expense> = {}): Expense =>
  ({ id: `e${++n}`, currency: "USD", vendor, category: "Contractors", description: "Work", incurred_on: "2026-05-01", paid_on: "2026-05-10", payment_method: "check", paid_for: "services", cost_minor: cost, ...more });
const of = (list: Expense[], through = "2026-12-31") => { const r = candidates1099(list, through); if (!r.available) throw new Error("no lines"); return r; };
const names = (list: { payee: string }[]) => list.map(x => x.payee);

describe("Form 1099 candidates", () => {
  it("uses the line of the year the money was paid", () => {
    const at = (cost: number, year: number) => names(of([expense("Ana", cost, { incurred_on: `${year}-03-01`, paid_on: `${year}-03-02` })], `${year}-12-31`).form_1099_nec);
    expect([at(59_999, 2025), at(60_000, 2025)]).toEqual([[], ["Ana"]]);
    expect([at(199_999, 2026), at(200_000, 2026)]).toEqual([[], ["Ana"]]);
    expect([at(209_999, 2027), at(210_000, 2027)]).toEqual([[], ["Ana"]]);
    expect(candidates1099([], "2031-12-31")).toMatchObject({ available: false });
    expect(names(of([expense("Ana", 300_000, { incurred_on: "2025-12-20", paid_on: "2026-01-05" }), expense("Ben", 300_000, { incurred_on: "2026-12-20", paid_on: "2027-01-05" })]).form_1099_nec)).toEqual(["Ana"]);
  });
  it("lists the payments a total counts, by the day paid", () => {
    const [row] = of([expense("Ana", 150_000, { incurred_on: "2025-12-20", paid_on: "2026-01-05" }), expense("Ana", 100_000), expense("Ana", 70_000, { payment_method: "card" }), expense("Ana", 5_000, { paid_on: undefined, unpaid: true })]).form_1099_nec;
    expect(row).toMatchObject({ total_minor: 250_000, payments: [{ paid_on: "2026-01-05", billed_on: "2025-12-20", cost_minor: 150_000 }, { paid_on: "2026-05-10", billed_on: "2026-05-01", cost_minor: 100_000 }] });
    const [many] = of(Array.from({ length: 30 }, () => expense("Ben", 10_000))).form_1099_nec;
    expect([many!.payments!.length, many!.more_payments]).toEqual([24, 6]);
  });
  it("leaves card and processor payments to the processor", () => {
    const r = of([expense("Ana", 150_000), expense("ana ", 100_000, { payment_method: "card" }), expense("Ben", 500_000, { payment_method: "paypal" }), expense("Cy", 250_000), expense("Cy", 50_000, { payment_method: "stripe" })]);
    expect(r.card_or_processor_only).toMatchObject([{ payee: "Ana", total_minor: 150_000, by_card_or_processor_minor: 100_000 }, { payee: "Ben", total_minor: 0 }]);
    expect(r.form_1099_nec).toMatchObject([{ payee: "Cy", total_minor: 250_000, by_card_or_processor_minor: 50_000 }]);
  });
  it("sets corporations aside, except for attorneys, whose settlement proceeds keep the 600 line", () => {
    const inc = { vendor_details: { entity: "corporation" as const } };
    const r = of([expense("Big Inc", 900_000, inc), expense("Law PC", 200_000, { ...inc, paid_for: "attorney_fees" }), expense("Settle PC", 60_000, { ...inc, paid_for: "attorney_settlement" }),
      expense("Landlord", 1_200_000, { paid_for: "rent" }), expense("Rent Corp", 1_200_000, { ...inc, paid_for: "rent" })]);
    expect(names(r.corporations_to_confirm)).toEqual(["Rent Corp", "Big Inc"]);
    expect(names(r.form_1099_nec)).toEqual(["Law PC"]);
    expect(r.form_1099_misc.map(x => [x.payee, x.box])).toEqual([["Landlord", "1 Rents"], ["Settle PC", "10 Gross proceeds paid to an attorney"]]);
  });
  it("names a missing fact only when it could matter, and never counts goods or unpaid bills", () => {
    const r = of([expense("No method", 250_000, { payment_method: undefined }), expense("Small", 5_000, { payment_method: undefined, paid_for: undefined }), expense("Nothing known", 250_000, { payment_method: undefined, paid_for: undefined }),
      expense("Shop", 900_000, { paid_for: "goods" }), expense("Later", 900_000, { paid_on: undefined, unpaid: true }), expense("Near", 199_900), expense("Card, purpose unknown", 900_000, { payment_method: "card", paid_for: undefined })]);
    expect(r.needs_a_fact.map(x => [x.payee, x.missing])).toEqual([["No method", ["payment_method"]], ["Nothing known", ["paid_for", "payment_method"]]]);
    expect(names(r.below_the_line)).toEqual(["Near"]);
    expect(r.form_1099_nec).toEqual([]);
  });
  it("finds the same bill entered twice within five days", () => {
    expect(possibleDuplicates([expense("Ana", 100, { incurred_on: "2026-05-01" }), expense("ANA", 100, { incurred_on: "2026-05-06" }), expense("Ana", 100, { incurred_on: "2026-05-12" }), expense("Ben", 100)]))
      .toMatchObject([{ vendor: "Ana", incurred_on: ["2026-05-01", "2026-05-06"] }]);
  });
  it("keeps payment facts an edit does not mention, and forgets them when they stop being true", () => {
    const old = expense("Ana", 100, { vendor_details: { entity: "llc", w9: "missing" } }), { paid_on, payment_method, paid_for, vendor_details, ...plain } = old;
    expect(keepPaymentFacts(old, plain)).toEqual(old);
    expect(keepPaymentFacts(old, { ...plain, vendor_details: { w9: "on_file" } }).vendor_details).toEqual({ entity: "llc", w9: "on_file" });
    expect(keepPaymentFacts(old, { ...plain, vendor: "Ben" }).vendor_details).toBeUndefined();
    const unpaid = keepPaymentFacts(old, { ...plain, unpaid: true });
    expect([unpaid.paid_on, unpaid.payment_method, unpaid.unpaid]).toEqual([undefined, undefined, true]);
    expect(keepPaymentFacts(unpaid, { ...plain, paid_on: "2026-06-01" })).not.toHaveProperty("unpaid");
    expect(keepPaymentFacts(unpaid, { ...plain, unpaid: false })).not.toHaveProperty("unpaid");
  });
});

describe("whole-business reports on saved records", () => {
  it("answers cash and issued profit, unpaid bills, vendors, payment history and filters", async () => {
    const owner = { userId: rid() }, today = new Date().toISOString().slice(0, 10), year = today.slice(0, 4), before = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const call = async (op: Operation, input: Record<string, unknown> = {}) => value(await privateOperation(env, owner, op, input));
    const save = (op: Operation, input: Record<string, unknown> = {}) => call(op, { request_id: rid(), ...input });
    await save("business_set", { name: "Payees QA", currency: "USD" });
    await save("tax_profile_set", { profile: { country: "US", region: "TX", registration_status: "registered", registrations: [{ jurisdiction: "US-TX", number: "on file", effective_from: "2020-01-01" }], reviewed_on: today, notes: "QA" } });
    const client = await save("client_save", { name: "Taxed", email: "pay@example.com", country: "US", region: "TX", customer_type: "business" });
    const issue = async (amount_minor: number) => {
      const item = await save("billable_record", { client_id: client.id, kind: "time", description: "Work", quantity: "1", unit: "fixed price", amount_minor });
      const draft = await save("invoice_draft", { client_id: client.id, supply_date: today, due_date: today, lines: [{ item_id: item.id, amount_minor, tax: { treatment: "taxable", jurisdiction: "US-TX", reason: "Taxable", service_category: "services", components: [{ name: "Sales tax", rate_ppm: 82_500 }] } }] });
      return save("invoice_issue", { invoice_id: draft.id, expected_total_minor: draft.total_minor, confirmed: true });
    };
    const first = await issue(100_000), second = await issue(40_000);
    expect(first.total_minor).toBe(108_250);
    await save("payment_record", { invoice_id: first.id, amount_minor: 108_250, received_on: today, reference: "bank 1" });
    await save("payment_record", { invoice_id: second.id, amount_minor: 21_650, received_on: today, reference: "bank 2" });
    await save("invoice_reminder_record", { invoice_id: second.id, sent_on: today, method: "email" });
    const bill = { vendor: "Ana", category: "Contractors", description: "Design", incurred_on: before(40), cost_minor: 210_000 };
    const paid = await save("expense_record", { ...bill, paid_on: today, payment_method: "bank", paid_for: "services", vendor_details: { entity: "individual", w9: "missing" } });
    await save("expense_record", { ...bill, vendor: "Ben", cost_minor: 5_000, incurred_on: today, unpaid: true, due_on: today });
    expect(await privateOperation(env, owner, "expense_record", { request_id: rid(), ...bill, paid_on: today, unpaid: true })).toMatchObject({ ok: false, code: "PAID_AND_UNPAID" });
    // An assistant that only knows the 1.3.0 fields edits the bill: the facts stay.
    expect(await save("expense_record", { expense_id: paid.id, ...bill, description: "Logo design" })).toMatchObject({ paid_on: today, paid_for: "services", vendor_details: { w9: "missing" } });

    const window = { from: today, to: today, scope: "business" };
    expect((await call("profitability_report", { ...window, basis: "cash" })).totals).toEqual({ revenue: 120_000, costs: 210_000, profit: -90_000, sales_tax: 9_900 });
    expect((await call("profitability_report", window)).totals).toEqual({ revenue: 140_000, costs: 5_000, profit: 135_000, sales_tax: 11_550 });
    const report = await call("expense_report", { from: today, to: today, group_by: "vendor", basis: "paid" });
    expect(report).toMatchObject({ basis: "paid", totals: { cost: 210_000 }, unpaid: { total_minor: 5_000, bills: [{ vendor: "Ben", due_on: today }] }, vendors: [{ vendor: "Ana", paid_directly_minor: 210_000, w9: "missing" }] });
    expect(report.us_1099.year).toBe(Number(year));
    expect((await call("expense_report", { category: "Contractors", group_by: "vendor" })).us_1099).toBeUndefined();
    expect((await call("expense_report")).vendors).toBeUndefined();

    const owed = await call("receivables_summary", { limit: 1 });
    expect(owed).toMatchObject({ outstanding_minor: 21_650, next_offset: null, invoices: [{ client_email: "pay@example.com", reminders: 1, last_reminder_on: today }], payment_history: [{ paid_invoices: 1, paid_late: 0, average_days_to_pay: 0 }] });
    expect((await call("dashboard_summary")).unpaid_bills_minor).toBe(5_000);
    expect((await call("expenses_list", { unpaid: true })).records.map((e: any) => e.vendor)).toEqual(["Ben"]);
    expect((await call("expenses_list", { unpaid: false, to: before(30) })).records.map((e: any) => e.vendor)).toEqual(["Ana"]);
    expect((await call("invoices_list", { from: today, to: today, client_id: client.id })).records).toHaveLength(2);
    expect((await call("invoices_list", { to: before(1) })).records).toHaveLength(0);
    expect((await call("payments_list", { from: today })).records).toHaveLength(2);
    expect((await call("payments_list", { to: before(1) })).records).toHaveLength(0);
  });
  it("pages open invoices and answers the same new filters on the demo account", () => {
    const data = (op: Operation, input: Record<string, unknown> = {}) => (demoResult(op, input) as any).data;
    expect(data("receivables_summary", { limit: 1 }).next_offset).toBe(1);
    expect(data("receivables_summary", { limit: 1, offset: 1 }).invoices[0].display_number).toBe("NS-1042");
    const all = data("payments_list").records, day = all[0].received_on;
    expect(data("payments_list", { from: day, to: day }).records).toEqual(all.filter((p: any) => p.received_on === day));
    const profit = data("profitability_report", { scope: "business" });
    expect(profit.totals.profit).toBe(profit.totals.revenue - profit.totals.costs);
  });
});
