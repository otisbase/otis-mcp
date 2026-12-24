import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { privateOperation } from "../src/mcp";
import { eu } from "../src/regions";
import type { DomainResult, Operation } from "../src/models";
import { rid } from "./auth-fixture";

/*
 * One test per finding of the 1.1 tool review (critical, high and medium), so each fix stays fixed.
 */
const value = <T = any>(r: DomainResult): T => { if (!r.ok) throw new Error(`${r.code}: ${r.message} ${JSON.stringify((r as any).details ?? "").slice(0, 400)}`); return r.data as T; };
const code = (r: DomainResult) => (r.ok ? "ok" : r.code);
const none = { treatment: "not_registered", jurisdiction: "CA", reason: "Fictional test facts", service_category: "consulting" };
const gstPst = { treatment: "taxable", jurisdiction: "CA-BC", reason: "Fictional test facts", service_category: "consulting",
  components: [{ name: "GST", rate_ppm: 50000 }, { name: "PST", rate_ppm: 70000 }] };

async function setup(currency = "CAD", registered = false) {
  const owner = { userId: rid() };
  const call = (op: Operation, input: Record<string, unknown> = {}) => privateOperation(env, owner, op, input);
  const business_id = value(await call("business_set", { request_id: rid(), name: "Review QA", currency, billing_address: "1 Test Street" })).business_id as string;
  value(await call("tax_profile_set", { request_id: rid(), profile: { country: "CA", region: "BC", registration_status: registered ? "registered" : "not_registered",
    registrations: registered ? [{ jurisdiction: "CA-BC", number: "FICTIONAL", effective_from: "2026-01-01" }] : [], reviewed_on: "2026-10-21", notes: "Fictional" } }));
  const client = value(await call("client_save", { request_id: rid(), name: "Client A", customer_type: "business", country: "CA", region: "BC", billing_address: "2 Client Road" }));
  const work = async (amount = 10000, extra: object = {}) => value(await call("billable_record", { request_id: rid(), client_id: client.id, kind: "time", quantity: "1", unit: "hour", amount_minor: amount, description: "Work", ...extra }));
  const invoice = async (amount = 10000, tax: object = none) => {
    const item = await work(amount);
    const draft = value(await call("invoice_draft", { request_id: rid(), client_id: client.id, supply_date: "2026-10-21", due_date: "2026-11-21", lines: [{ item_id: item.id, amount_minor: amount, tax }] }));
    return value(await call("invoice_issue", { request_id: rid(), invoice_id: draft.id, expected_total_minor: draft.total_minor, confirmed: true }));
  };
  const store = () => eu(env.BUSINESSES).getByName(business_id);
  return { call, business_id, client, work, invoice, store };
}

describe("1.1 review fixes", () => {
  it("never issues a number twice: voiding every invoice does not unlock the starting number", async () => {
    const t = await setup();
    const first = await t.invoice();
    value(await t.call("invoice_void", { request_id: rid(), invoice_id: first.id, reason: "Mistake", confirmed: true }));
    expect(code(await t.call("business_set", { request_id: rid(), name: "Review QA", currency: "CAD", invoice_preferences: { starting_number: 2 } }))).toBe("NUMBERING_LOCKED");
    expect((await t.invoice()).number).toBe(first.number + 1);
  });

  it("merges preferences: changing the prefix keeps the starting number, note and payment instructions", async () => {
    const t = await setup();
    value(await t.call("business_set", { request_id: rid(), name: "Review QA", currency: "CAD", invoice_preferences: { prefix: "INV-", starting_number: 1000, payment_instructions: "Pay by transfer" } }));
    const business = value(await t.call("business_set", { request_id: rid(), name: "Review QA", currency: "CAD", invoice_preferences: { prefix: "N-" } }));
    expect(business.invoice_preferences).toEqual({ prefix: "N-", starting_number: 1000, payment_instructions: "Pay by transfer" });
    expect((await t.invoice()).display_number).toBe("N-1000");
    // After issuing, a prefix change still works; only the starting number is locked.
    expect(code(await t.call("business_set", { request_id: rid(), name: "Review QA", currency: "CAD", invoice_preferences: { prefix: "M-" } }))).toBe("ok");
  });

  it("locks the estimate starting number once an estimate has a number, and honours it before", async () => {
    const t = await setup();
    value(await t.call("business_set", { request_id: rid(), name: "Review QA", currency: "CAD", estimate_preferences: { starting_number: 50 } }));
    const est = value(await t.call("estimate_draft", { request_id: rid(), client_id: t.client.id, valid_until: "2026-12-31", lines: [{ description: "Quote", quantity: "1", unit: "item", amount_minor: 500 }] }));
    expect(value(await t.call("estimate_issue", { request_id: rid(), estimate_id: est.id, expected_total_minor: 500, confirmed: true })).display_number).toBe("EST-50");
    expect(code(await t.call("business_set", { request_id: rid(), name: "Review QA", currency: "CAD", estimate_preferences: { starting_number: 1 } }))).toBe("NUMBERING_LOCKED");
  });

  it("counts a line's net amount once in the tax report, and splits credit notes over the invoice's taxes", async () => {
    const t = await setup("CAD", true);
    const inv = await t.invoice(10000, gstPst);
    expect(inv.total_minor).toBe(11200);
    let report = value(await t.call("tax_report", { from: "2026-01-01", to: "2026-12-31" }));
    expect(report.totals).toMatchObject({ tax: 1200, taxable: 10000 });
    expect(report.rows.map((r: any) => [r.label, r.values.taxable, r.values.tax])).toEqual([["PST 7% (CA-BC)", 10000, 700], ["GST 5% (CA-BC)", 10000, 500]]);
    value(await t.call("credit_note_issue", { request_id: rid(), invoice_id: inv.id, amount_minor: 1120, expected_amount_minor: 1120, reason: "Discount", confirmed: true }));
    report = value(await t.call("tax_report", { from: "2026-01-01", to: "2026-12-31" }));
    expect(report.totals).toMatchObject({ tax: 1080, taxable: 9000 });
    expect(report.rows.map((r: any) => [r.values.taxable, r.values.tax])).toEqual([[9000, 630], [9000, 450]]);
  });

  it("never credits more tax than the invoice had, however the credit notes are split", async () => {
    const t = await setup("CAD", true);
    const inv = await t.invoice(17, { ...gstPst, components: [{ name: "GST", rate_ppm: 50000 }] }); // 17 + 1 tax = 18
    expect(inv.tax_minor).toBe(1);
    for (let i = 0; i < 6; i++) value(await t.call("credit_note_issue", { request_id: rid(), invoice_id: inv.id, amount_minor: 3, expected_amount_minor: 3, reason: "Piece", confirmed: true }));
    const notes = value(await t.call("credit_notes_list", { invoice_id: inv.id })).records;
    expect(notes.reduce((s: number, n: any) => s + n.tax_minor, 0)).toBe(1);
  });

  it("refuses to re-record a reversed payment instead of reporting a success", async () => {
    const t = await setup();
    const inv = await t.invoice();
    const reference = `BANK-${rid()}`, payment = { invoice_id: inv.id, amount_minor: 5000, received_on: "2026-10-22", reference };
    const pay = value(await t.call("payment_record", { request_id: rid(), ...payment }));
    value(await t.call("payment_reverse", { request_id: rid(), payment_id: pay.id, reversed_on: "2026-10-23", reason: "Bounced" }));
    expect(code(await t.call("payment_record", { request_id: rid(), ...payment }))).toBe("PAYMENT_REVERSED");
  });

  it("checks estimate and recurring lines when they are saved, not when they are invoiced", async () => {
    const t = await setup();
    const bad = { description: "x", quantity: "2", unit: "hour", rate_minor: 100, amount_minor: 150 };
    expect(code(await t.call("estimate_draft", { request_id: rid(), client_id: t.client.id, valid_until: "2026-12-31", lines: [bad] }))).toBe("AMOUNT_MISMATCH");
    expect(code(await t.call("estimate_draft", { request_id: rid(), client_id: t.client.id, valid_until: "2026-12-31", lines: [{ ...bad, rate_minor: undefined, kind: "ai_usage" }] }))).toBe("MEASUREMENT_REQUIRED");
    expect(code(await t.call("recurring_invoice_save", { request_id: rid(), client_id: t.client.id, name: "R", frequency: "monthly", next_date: "2027-01-01", lines: [bad] }))).toBe("AMOUNT_MISMATCH");
    // Any line with a rate must add up, not only time: the estimate or invoice shows the rate.
    expect(code(await t.call("recurring_invoice_save", { request_id: rid(), client_id: t.client.id, name: "R", frequency: "monthly", next_date: "2027-01-01", lines: [{ ...bad, kind: "fee", unit: "month" }] }))).toBe("AMOUNT_MISMATCH");
    expect(code(await t.call("recurring_invoice_save", { request_id: rid(), client_id: t.client.id, name: "R", frequency: "monthly", next_date: "2027-01-01", lines: [{ ...bad, service_id: "missing", rate_minor: 75 }] }))).toBe("NOT_FOUND");
    // A measured AI usage line goes all the way to a draft.
    const ok = value(await t.call("estimate_draft", { request_id: rid(), client_id: t.client.id, valid_until: "2026-12-31", lines: [{ ...bad, rate_minor: undefined, kind: "ai_usage", measurement: "measured" }] }));
    value(await t.call("estimate_issue", { request_id: rid(), estimate_id: ok.id, expected_total_minor: 150, confirmed: true }));
    value(await t.call("estimate_accept_record", { request_id: rid(), estimate_id: ok.id, accepted: true, on: "2026-10-22" }));
    const drafted = value(await t.call("estimate_to_invoice", { request_id: rid(), estimate_id: ok.id, supply_date: "2026-10-22", due_date: "2026-11-22" }));
    // Cancelling that draft lets the estimate be drafted again.
    value(await t.call("invoice_cancel_draft", { request_id: rid(), invoice_id: drafted.invoice.id, reason: "Redo" }));
    expect(code(await t.call("estimate_to_invoice", { request_id: rid(), estimate_id: ok.id, supply_date: "2026-10-22", due_date: "2026-11-22" }))).toBe("ok");
  });

  it("locks the currency once client credit, an estimate or a schedule exists", async () => {
    for (const make of [
      (t: any) => t.call("credit_record", { request_id: rid(), client_id: t.client.id, amount_minor: 100, received_on: "2026-10-22", reference: rid() }),
      (t: any) => t.call("estimate_draft", { request_id: rid(), client_id: t.client.id, valid_until: "2026-12-31", lines: [{ description: "x", quantity: "1", unit: "item", amount_minor: 100 }] }),
      (t: any) => t.call("recurring_invoice_save", { request_id: rid(), client_id: t.client.id, name: "R", frequency: "monthly", next_date: "2027-01-01", lines: [{ description: "x", quantity: "1", unit: "item", amount_minor: 100 }] }),
    ]) {
      const t = await setup("AUD");
      value(await make(t));
      expect(code(await t.call("business_set", { request_id: rid(), name: "Review QA", currency: "JPY" }))).toBe("CURRENCY_LOCKED");
    }
  });

  it("keeps a credit note's reference out of reach of credit_record", async () => {
    const t = await setup();
    const inv = await t.invoice(1000);
    value(await t.call("payment_record", { request_id: rid(), invoice_id: inv.id, amount_minor: 600, received_on: "2026-10-22", reference: rid() }));
    const note = value(await t.call("credit_note_issue", { request_id: rid(), invoice_id: inv.id, amount_minor: 1000, expected_amount_minor: 1000, reason: "Full", confirmed: true }));
    expect(note.credit_id).toBeTruthy(); // 600 beyond the balance became client credit, under the note's number
    expect(code(await t.call("credit_record", { request_id: rid(), client_id: t.client.id, amount_minor: 600, received_on: note.issued_at.slice(0, 10), reference: note.display_number }))).toBe("PAYMENT_REFERENCE_CONFLICT");
  });

  it("does not bill work twice when a cancelled draft is duplicated, and keeps project and reference", async () => {
    const t = await setup();
    const project = value(await t.call("project_save", { request_id: rid(), client_id: t.client.id, name: "P" }));
    const item = await t.work(4000, { project_id: project.id, reference: "PO-7" });
    const draft = value(await t.call("invoice_draft", { request_id: rid(), client_id: t.client.id, supply_date: "2026-10-21", due_date: "2026-11-21", lines: [{ item_id: item.id, amount_minor: 4000, tax: none }] }));
    value(await t.call("invoice_cancel_draft", { request_id: rid(), invoice_id: draft.id, reason: "Redo" }));
    value(await t.call("invoice_duplicate", { request_id: rid(), invoice_id: draft.id, supply_date: "2026-10-22", due_date: "2026-11-22" }));
    expect(value(await t.call("unbilled_summary")).total_minor).toBe(0);
    expect(value(await t.call("project_get", { project_id: project.id })).used.on_drafts_minor).toBe(4000);
  });

  it("keeps a monthly schedule's day when it is edited later", async () => {
    const t = await setup();
    const line = { description: "Retainer", kind: "fee", quantity: "1", unit: "month", amount_minor: 1000 };
    const s = value(await t.call("recurring_invoice_save", { request_id: rid(), client_id: t.client.id, name: "R", frequency: "monthly", next_date: "2027-01-31", lines: [line] }));
    await t.store().runRecurring("2027-02-01");
    const moved = value(await t.call("recurring_invoices_list")).records[0];
    expect(moved.next_date).toBe("2027-02-28");
    value(await t.call("recurring_invoice_save", { request_id: rid(), recurring_id: s.id, client_id: t.client.id, name: "R renamed", frequency: "monthly", next_date: moved.next_date, lines: [line] }));
    await t.store().runRecurring("2027-03-01");
    expect(value(await t.call("recurring_invoices_list")).records[0].next_date).toBe("2027-03-31");
    value(await t.call("recurring_invoice_pause", { request_id: rid(), recurring_id: s.id, action: "end" }));
    expect(code(await t.call("recurring_invoice_save", { request_id: rid(), recurring_id: s.id, client_id: t.client.id, name: "R", frequency: "monthly", next_date: "2027-04-30", lines: [line] }))).toBe("SCHEDULE_ENDED");
  });

  it("keeps archived clients and closed projects free of new timers and billed expenses", async () => {
    const t = await setup();
    const project = value(await t.call("project_save", { request_id: rid(), client_id: t.client.id, name: "P" }));
    const timer = value(await t.call("timer_start", { request_id: rid(), client_id: t.client.id, project_id: project.id, description: "Work" }));
    value(await t.call("timer_stop", { request_id: rid(), timer_id: timer.id }));
    value(await t.call("project_close", { request_id: rid(), project_id: project.id }));
    expect(code(await t.call("timer_resume", { request_id: rid(), timer_id: timer.id }))).toBe("PROJECT_CLOSED");
    // Moving the timer to another client takes it off the first client's project.
    const other = value(await t.call("client_save", { request_id: rid(), name: "Client B", customer_type: "business" }));
    expect(value(await t.call("timer_update", { request_id: rid(), timer_id: timer.id, client_id: other.id })).timer?.project_id ?? null).toBeNull();
    value(await t.call("client_archive", { request_id: rid(), client_id: t.client.id }));
    expect(code(await t.call("expense_record", { request_id: rid(), vendor: "V", category: "Travel", description: "Taxi", incurred_on: "2026-10-22", cost_minor: 100, client_id: t.client.id, billable_amount_minor: 100 }))).toBe("CLIENT_ARCHIVED");
  });

  it("imports the valid rows and reports the rows that break a business rule", async () => {
    const t = await setup();
    const rows = [{ client_id: t.client.id, kind: "time", description: "Good", quantity: "2", unit: "hour", amount_minor: 200, rate_minor: 100 },
      { client_id: t.client.id, kind: "time", description: "Bad maths", quantity: "2", unit: "hour", amount_minor: 250, rate_minor: 100 }];
    const preview = value(await t.call("import_preview", { kind: "work", rows }));
    expect([preview.new, preview.invalid]).toEqual([1, 1]);
    const done = value(await t.call("import_commit", { request_id: rid(), kind: "work", rows }));
    expect(done.saved).toHaveLength(1);
    expect(done.invalid[0].row).toBe(2);
  });

  it("lets a client be archived at the record limit", async () => {
    const t = await setup();
    await runInDurableObject(t.store(), (_i, state) => state.storage.sql.exec("UPDATE counters SET value = 1000 WHERE name LIKE 'created:%'"));
    expect(code(await t.call("client_archive", { request_id: rid(), client_id: t.client.id }))).toBe("ok");
  });

  it("shows client credit on the statement and agrees between the dashboard and the reports", async () => {
    const t = await setup();
    const inv = await t.invoice(5000);
    value(await t.call("credit_record", { request_id: rid(), client_id: t.client.id, amount_minor: 6500, received_on: "2026-10-22", reference: rid() }));
    expect(value(await t.call("client_statement", { client_id: t.client.id, from: "2026-01-01" })).closing_balance_minor).toBe(-1500);
    value(await t.call("credit_note_issue", { request_id: rid(), invoice_id: inv.id, amount_minor: 1000, expected_amount_minor: 1000, reason: "Goodwill", confirmed: true }));
    const today = new Date().toISOString().slice(0, 10), month = { from: `${today.slice(0, 7)}-01`, to: today };
    const dash = value(await t.call("dashboard_summary"));
    expect(dash.invoiced_this_month_minor).toBe(value(await t.call("revenue_report", month)).totals.invoiced);
    expect(dash.received_this_month_minor).toBe(value(await t.call("cash_report", month)).totals.received);
  });

  it("pauses and resumes a timer in place, and never starts two clocks for the same work", async () => {
    const t = await setup();
    const started = value(await t.call("timer_start", { request_id: rid(), client_id: t.client.id, description: "Design", started_at: new Date(Date.now() - 90 * 60_000).toISOString() }));
    const id = started.id;
    value(await t.call("timer_stop", { request_id: rid(), timer_id: id })); // pause after 90 minutes
    const resumed = await Promise.all([1, 2, 3].map(() => t.call("timer_resume", { request_id: rid(), timer_id: id })));
    expect(resumed.map(r => value(r).id)).toEqual([id, id, id]);
    expect(value(await t.call("timers_list", { state: "running" })).records).toHaveLength(1);
    expect(value(await t.call("timer_get", { timer_id: id })).elapsed_minutes).toBe(90);
    const done = value(await t.call("timer_stop", { request_id: rid(), timer_id: id, rate_minor: 6000 }));
    expect([done.timer.minutes, done.billable.amount_minor]).toEqual([90, 9000]);
    // A recorded timer resumes once, as a new timer; resuming it again returns that one.
    const next = value(await t.call("timer_resume", { request_id: rid(), timer_id: id }));
    expect(next.id).not.toBe(id);
    expect(value(await t.call("timer_resume", { request_id: rid(), timer_id: id })).id).toBe(next.id);
    expect(value(await t.call("timers_list", { state: "running" })).records).toHaveLength(1);
  });

  it("says an invoice is already issued when it is issued twice", async () => {
    const t = await setup();
    const inv = await t.invoice();
    const again = await t.call("invoice_issue", { request_id: rid(), invoice_id: inv.id, expected_total_minor: inv.total_minor, confirmed: true });
    expect(again).toMatchObject({ ok: false, code: "DRAFT_REQUIRED", details: { display_number: inv.display_number } });
  });

  it("shows the last 30 days of a statement by default and the whole account on request", async () => {
    const t = await setup();
    const old = await t.work(5000);
    const draft = value(await t.call("invoice_draft", { request_id: rid(), client_id: t.client.id, supply_date: "2026-01-10", due_date: "2026-02-10", lines: [{ item_id: old.id, amount_minor: 5000, tax: none }] }));
    const inv = value(await t.call("invoice_issue", { request_id: rid(), invoice_id: draft.id, expected_total_minor: 5000, confirmed: true }));
    const today = new Date().toISOString().slice(0, 10), longAgo = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
    value(await t.call("payment_record", { request_id: rid(), invoice_id: inv.id, amount_minor: 2000, received_on: longAgo, reference: rid() }));
    const recent = value(await t.call("client_statement", { client_id: t.client.id }));
    // The invoice is issued today; the payment was reported as received 90 days ago, so it is in the opening balance.
    expect(recent).toMatchObject({ window: "last_30_days", to: today, opening_balance_minor: -2000, closing_balance_minor: 3000 });
    expect(recent.offer).toContain("full_history");
    expect(recent.entries.filter((e: any) => e.kind === "payment")).toHaveLength(0);
    const whole = value(await t.call("client_statement", { client_id: t.client.id, full_history: true }));
    expect(whole).toMatchObject({ window: "full_history", opening_balance_minor: 0, closing_balance_minor: 3000 });
    expect(whole.entries.map((e: any) => e.kind)).toEqual(["payment", "invoice"]);
    expect(whole.from <= longAgo).toBe(true);
  });
});
