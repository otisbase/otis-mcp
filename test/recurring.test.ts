import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { privateOperation } from "../src/mcp";
import { eu } from "../src/regions";
import { advanceDate } from "../src/projects";
import type { DomainResult, Operation } from "../src/models";
import { rid } from "./auth-fixture";

const value = <T = any>(r: DomainResult): T => { if (!r.ok) throw new Error(`${r.code}: ${r.message}`); return r.data as T; };
const tax = { treatment: "not_registered", jurisdiction: "AU", reason: "Fictional test facts", service_category: "consulting" };

describe("recurring invoices", () => {
  it("keeps the anchor day across short months", () => {
    expect(advanceDate("2027-01-31", "monthly", 1, 31)).toBe("2027-02-28");
    expect(advanceDate("2027-02-28", "monthly", 1, 31)).toBe("2027-03-31");
    expect(advanceDate("2027-01-15", "quarterly", 1, 15)).toBe("2027-04-15");
    expect(advanceDate("2027-01-01", "weekly", 2, 1)).toBe("2027-01-15");
  });
  it("prepares every due draft, never issues, and pauses a schedule it cannot fill", async () => {
    const owner = { userId: rid() };
    const call = (op: Operation, input: Record<string, unknown> = {}) => privateOperation(env, owner, op, input);
    const business_id = value(await call("business_set", { request_id: rid(), name: "Recurring QA", currency: "AUD" })).business_id as string;
    const client = value(await call("client_save", { request_id: rid(), name: "Retainer client", customer_type: "business", country: "AU" }));
    const schedule = value(await call("recurring_invoice_save", { request_id: rid(), client_id: client.id, name: "Retainer", frequency: "monthly", next_date: "2027-01-31", payment_days: 14,
      ends_on: "2027-03-31", lines: [{ description: "Monthly retainer", kind: "fee", quantity: "1", unit: "month", amount_minor: 100000, tax }] }));
    const store = eu(env.BUSINESSES).getByName(business_id);
    expect(JSON.parse(await store.runRecurring("2027-01-30")).prepared).toHaveLength(0);
    expect(JSON.parse(await store.runRecurring("2027-03-01")).prepared).toHaveLength(2);
    const drafts = value(await call("invoices_list", { status: "draft" })).records;
    expect(drafts.map((i: any) => [i.supply_date, i.due_date, i.total_minor, i.recurring_id])).toEqual([["2027-01-31", "2027-02-14", 100000, schedule.id], ["2027-02-28", "2027-03-14", 100000, schedule.id]]);
    expect(value(await call("recurring_invoices_list")).records[0]).toMatchObject({ next_date: "2027-03-31", status: "active" });
    value(await call("client_archive", { request_id: rid(), client_id: client.id }));
    await store.runRecurring("2027-04-01");
    expect(value(await call("recurring_invoices_list")).records[0]).toMatchObject({ status: "paused", next_date: "2027-03-31", last_error: { code: "CLIENT_ARCHIVED" } });
    value(await call("client_archive", { request_id: rid(), client_id: client.id, archived: false }));
    value(await call("recurring_invoice_pause", { request_id: rid(), recurring_id: schedule.id, action: "resume" }));
    await store.runRecurring("2027-04-01");
    expect(value(await call("recurring_invoices_list")).records[0]).toMatchObject({ status: "ended", drafts: [{}, {}, { supply_date: "2027-03-31" }] });
    expect(value(await call("record_history", { record_id: schedule.id })).records.some((r: any) => r.actor_id === "system:recurring")).toBe(true);
  });
});
