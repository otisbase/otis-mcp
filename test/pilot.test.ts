import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { termsNotice } from "../src/calendar";
import type { DomainResult, Operation } from "../src/models";
import { privateOperation } from "../src/mcp";
import { easyToMixUp, maySameName } from "../src/names";
import { similarVendors } from "../src/payees";
import { notInTheSum } from "../src/summaries";
import { rid } from "./auth-fixture";

/** What a month of role-played owners and assistants found in Otis (2026-12-26). */
const value = <T = any>(r: DomainResult): T => { if (!r.ok) throw new Error(`${r.code}: ${r.message}`); return r.data as T; };
const tax = { treatment: "not_registered", jurisdiction: "US-OH", reason: "Not registered", service_category: "Design" };
async function setup() {
  const owner = { userId: rid() }, call = async (op: Operation, input: Record<string, unknown> = {}) => value(await privateOperation(env, owner, op, input));
  const write = (op: Operation, input: Record<string, unknown>) => call(op, { request_id: rid(), ...input });
  await write("business_set", { name: "Pilot QA", currency: "USD", time_zone: "America/New_York" });
  await write("tax_profile_set", { profile: { country: "US", region: "OH", registration_status: "not_registered", reviewed_on: "2026-12-01", notes: "Test" } });
  const client = await write("client_save", { name: "Vista Dental Care", country: "US", region: "OH", customer_type: "business" });
  const work = (amount: number, more: object = {}) => write("billable_record", { client_id: client.id, kind: "fee", description: "Website", quantity: "1", unit: "job", amount_minor: amount, ...more });
  const today = (await call("dashboard_summary")).as_of as string;
  const invoice = async (item: string, amount: number) => { const d = await write("invoice_draft", { client_id: client.id, supply_date: today, due_date: today, lines: [{ item_id: item, amount_minor: amount, tax }] }); return write("invoice_issue", { invoice_id: d.id, expected_total_minor: d.total_minor, confirmed: true }); };
  return { owner, call, write, client, work, invoice, today };
}

describe("names", () => {
  it("sees one vendor behind two spellings, and two clients that are easy to mix up", () => {
    expect([maySameName("Priya", "Priya Nair"), maySameName("Brightline Video", "Brightline Video, Inc."), maySameName("The Paper Co", "paper")]).toEqual([true, true, true]);
    expect([maySameName("Priya Nair", "Priya Shah"), maySameName("Ann", "Anna Bell"), maySameName("", "Anna")]).toEqual([false, false, false]);
    expect([easyToMixUp("Vista Dental Care", "Vista Dental Group"), easyToMixUp("Harbor Cafe", "Vista Cafe")]).toEqual([true, false]);
    expect(similarVendors(["Priya", "priya ", "Priya Nair", "Adobe"])).toEqual([["priya", "Priya Nair"]]);
    expect(similarVendors(["Priya Nair", "Adobe"], "Priya")).toEqual([["Priya Nair"]]);
  });
});

describe("terms notice", () => {
  it("speaks up only when the due date no longer fits the saved terms", () => {
    expect(termsNotice({ due_date: "2026-12-31" }, "2026-12-17", 14)).toEqual({});
    expect(termsNotice({ due_date: "2026-12-31" }, "2026-12-17")).toEqual({});
    expect(termsNotice({ due_date: "2026-12-25" }, "2026-12-17", 14).terms_notice).toContain("set due_date 2026-12-31");
  });
});

describe("what the pilot found", () => {
  it("names a similar vendor when an expense is saved and beside the vendor totals, and lets a wrong payment method go", async () => {
    const t = await setup(), pay = (vendor: string, more: object = {}) => t.write("expense_record", { vendor, category: "Design", description: "Mockups", incurred_on: t.today, cost_minor: 110_000, payment_method: "check", paid_for: "services", ...more });
    expect(await pay("Priya Nair")).not.toHaveProperty("similar_vendors");
    const short = await pay("Priya");
    expect(short.similar_vendors).toEqual(["Priya Nair"]);
    expect((await t.call("expense_report", { group_by: "vendor" })).possible_same_vendor).toEqual([["Priya", "Priya Nair"]]);
    expect(await pay("Priya Nair", { expense_id: short.id, cost_minor: 110_000 })).not.toHaveProperty("similar_vendors");
    expect(await t.call("expense_report", { group_by: "vendor" })).not.toHaveProperty("possible_same_vendor");
    expect((await pay("Priya Nair", { expense_id: short.id, payment_method: undefined })).payment_method).toBe("check");
    expect(await pay("Priya Nair", { expense_id: short.id, payment_method: null })).not.toHaveProperty("payment_method");
  });

  it("bills a fixed job in parts from one item, warns when a part is recorded again, and drops a rest nobody will bill", async () => {
    const t = await setup(), job = await t.work(640_000);
    expect(job).toMatchObject({ client_name: "Vista Dental Care" });
    expect(job).not.toHaveProperty("notices");
    await expect(t.write("billable_delete", { item_id: job.id, remainder: true })).rejects.toThrow("NOT_INVOICED");
    const issued = await t.invoice(job.id, 320_000);
    const again = await t.work(320_000, { description: "Second half" });
    expect(again.notices[0]).toContain(job.id);
    await t.write("billable_delete", { item_id: again.id });
    expect(await t.write("billable_delete", { item_id: job.id, remainder: true })).toMatchObject({ dropped_minor: 320_000, item: { amount_minor: 320_000, remaining_minor: 0, invoiced_minor: 320_000, state: "invoiced", dropped_minor: 320_000 } });
    expect((await t.call("unbilled_summary")).total_minor).toBe(0);
    await expect(t.write("billable_delete", { item_id: job.id, remainder: true })).rejects.toThrow("NOTHING_LEFT");
    // Voiding the invoice brings back only what was invoiced, not the part the user let go.
    await t.write("invoice_void", { invoice_id: issued.id, reason: "Mistake", confirmed: true });
    expect((await t.call("unbilled_summary")).total_minor).toBe(320_000);
  });

  it("says which client was used when two are easy to mix up, and when a project passes its price", async () => {
    const t = await setup(); await t.write("client_save", { name: "Vista Dental Group", customer_type: "business" });
    const project = await t.write("project_save", { client_id: t.client.id, name: "Site", budget_minor: 100_000 });
    const saved = await t.work(60_000, { project_id: project.id });
    expect(saved.notices).toHaveLength(1); expect(saved.notices[0]).toContain("Vista Dental Group");
    expect((await t.call("unbilled_summary")).budgets_not_recorded).toMatchObject([{ project: "Site", budget_minor: 100_000, recorded_minor: 60_000, not_recorded_minor: 40_000 }]);
    expect((await t.work(60_000, { project_id: project.id })).notices.join(" ")).toContain("more than its budget");
    expect(await t.call("unbilled_summary")).not.toHaveProperty("budgets_not_recorded");
  });

  it("gives the invoice's new balance with a payment, also when the same payment is reported twice", async () => {
    const t = await setup(), invoice = await t.invoice((await t.work(50_000)).id, 50_000), payment = { invoice_id: invoice.id, amount_minor: 20_000, received_on: t.today, reference: rid() };
    expect((await t.write("payment_record", payment)).invoice_after).toMatchObject({ total_minor: 50_000, paid_minor: 20_000, balance_minor: 30_000 });
    expect((await t.write("payment_record", payment)).invoice_after.balance_minor).toBe(30_000);
  });

  it("notices terms on a waiting draft and points a missing tax to the saved profile", async () => {
    const t = await setup(), item = await t.work(50_000); await t.write("client_terms_set", { client_id: t.client.id, payment_days: 14 });
    const draft = await t.write("invoice_draft", { client_id: t.client.id, supply_date: t.today, due_date: t.today, lines: [{ item_id: item.id, amount_minor: 50_000 }] });
    expect(draft.readiness.terms_notice).toContain("14 days");
    expect(draft.readiness.blockers).toMatchObject([{ next_tool: "invoice_update_draft", message: expect.stringContaining("already says that the business is not registered") }]);
  });

  it("dates a timer's work on the day it was worked and names stopped time without a rate", async () => {
    const t = await setup(), hours = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    const timer = await t.write("timer_start", { client_id: t.client.id, description: "Layout", started_at: hours(50) });
    await t.write("timer_stop", { timer_id: timer.id, stopped_at: hours(48) });
    const summary = await t.call("unbilled_summary");
    expect(summary).toMatchObject({ total_minor: 0, timers_not_recorded: [{ timer_id: timer.id, name: "Vista Dental Care", hours: "2" }] });
    expect((await t.call("dashboard_summary")).stopped_timers_not_recorded).toBe(1);
    const recorded = await t.write("timer_stop", { timer_id: timer.id, rate_minor: 10_000 });
    expect(recorded.billable.worked_on).toBe(summary.timers_not_recorded[0].worked_on);
    expect(recorded.billable.worked_on < t.today).toBe(true);
    expect(await t.call("unbilled_summary")).not.toHaveProperty("timers_not_recorded");
  });

  it("leaves closed projects and projects without a price out", () => {
    const project = { id: "p", client_id: "c", name: "P", currency: "USD", status: "closed" as const, budget_minor: 5 };
    expect(notInTheSum([], [project, { ...project, status: "open", budget_minor: undefined }], [], [], m => m)).toEqual({});
  });

  it("says why paid can differ from money received", async () => {
    const t = await setup(); expect((await t.call("revenue_report")).notes.join(" ")).not.toContain("client credit");
    await t.write("credit_record", { client_id: t.client.id, amount_minor: 30_000, received_on: t.today, reference: rid() });
    expect((await t.call("revenue_report")).notes.join(" ")).toContain("client credit");
  });

  it("says that a new account is not set up yet instead of refusing access", async () => {
    expect(await privateOperation(env, { userId: rid() }, "client_save", { request_id: rid(), name: "First" })).toMatchObject({ ok: false, code: "BUSINESS_NOT_SET_UP", details: { next_tool: "business_set" } });
  });

  it("notices work recorded again in a later chat, and not two different jobs", async () => {
    const t = await setup(), first = await t.work(50_000);
    expect((await t.work(50_000)).notices.join(" ")).toContain(first.id);
    expect(await t.work(70_000)).not.toHaveProperty("notices");
  });

  it("asks once for the facts a 1099 list needs, for services and rent only", async () => {
    const t = await setup(), pay = (more: object) => t.write("expense_record", { vendor: "Ana Ruiz", category: "Design", description: "Mockups", incurred_on: t.today, cost_minor: 90_000, payment_method: "check", paid_for: "services", ...more });
    expect((await pay({})).payee_facts_missing).toContain("W-9");
    expect(await pay({ vendor_details: { entity: "individual", w9: "on_file" } })).not.toHaveProperty("payee_facts_missing");
    expect(await pay({ description: "More" })).not.toHaveProperty("payee_facts_missing");
    expect(await pay({ vendor: "Paper Shop", paid_for: "goods" })).not.toHaveProperty("payee_facts_missing");
  });

  it("asks to show each version of a draft, and sets expenses paid beside expenses by bill day", async () => {
    const t = await setup(), item = await t.work(50_000), draft = await t.write("invoice_draft", { client_id: t.client.id, supply_date: t.today, due_date: t.today, lines: [{ item_id: item.id, amount_minor: 50_000, tax }] });
    expect(draft.before_issue).toContain("wait for a yes");
    expect((await t.write("invoice_update_draft", { invoice_id: draft.id, discount: { kind: "fixed", amount_minor: 5_000 } })).before_issue).toContain("before this change");
    await t.write("expense_record", { vendor: "Print Co", category: "Print", description: "Cards", incurred_on: t.today, cost_minor: 8_000, unpaid: true });
    expect(await t.call("dashboard_summary")).toMatchObject({ expenses_this_month_minor: 8_000, expenses_paid_this_month_minor: 0, unpaid_bills_minor: 8_000 });
  });
});
