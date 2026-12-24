import { describe, expect, it } from "vitest";
import { demoResult } from "../src/demo";
import { range } from "../src/reports";

const data = (op: Parameters<typeof demoResult>[0], args: Record<string, unknown> = {}) => (demoResult(op, args) as any).data;

describe("receivables and reports on the demo account", () => {
  it("ages open balances as of the demo day, most overdue first", () => {
    const r = data("receivables_summary");
    expect(r).toMatchObject({ outstanding_minor: 142400, overdue_minor: 60000, open_invoices: 2, overdue_invoices: 1 });
    expect(r.invoices.map((i: any) => [i.display_number, i.days_overdue, i.bucket])).toEqual([["NS-1041", 19, "1_30"], ["NS-1042", 0, "current"]]);
    expect(data("aging_report").clients.find((c: any) => c.client_id === "fernhill-coffee").buckets["1_30"]).toBe(60000);
    expect(data("receivables_summary", { limit: 1 })).toMatchObject({ more_invoices: 1, outstanding_minor: 142400 });
  });
  it("keeps a running balance on a client statement", () => {
    const s = data("client_statement", { client_id: "harbor-pine", from: "2026-09-01" });
    expect(s.opening_balance_minor).toBe(228000);
    expect(s.entries.map((e: any) => e.balance_minor)).toEqual([0, 162400, 82400]);
    expect(s.closing_balance_minor).toBe(82400);
    expect(demoResult("client_statement", { client_id: "nobody" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
  it("buckets revenue by quarter with empty quarters kept, and computes margin", () => {
    // A window that ends before it starts is refused, never answered with zeros.
    for (const tool of ["revenue_report", "expense_report", "profitability_report", "ai_usage_report", "tax_report"] as const)
      expect(demoResult(tool, { from: "2026-10-01", to: "2026-01-01" }), tool).toMatchObject({ ok: false, code: "INVALID_DATES" });
    const revenue = data("revenue_report", { period: "quarter" });
    expect(revenue.periods.map((p: any) => p.period)).toEqual(["2025-Q4", "2026-Q1", "2026-Q2", "2026-Q3", "2026-Q4"]);
    expect(revenue.totals).toMatchObject({ invoiced: 794000, net: 794000, paid: 656100 });
    const profit = data("profitability_report", { period: "year" });
    expect(profit.totals.profit).toBe(profit.totals.revenue - profit.totals.costs);
    expect(profit.totals.margin).toBe(96.5); // 766300 profit on 794000 after the CN-1 credit note
  });
  it("counts hours only from time recorded in hours", () => {
    expect(data("time_report", { client_id: "kestrel-labs" }).totals).toMatchObject({ hours: 12.75, unbilled_hours: 4.75 });
  });
  it("defaults to the last twelve months and searches every word", () => {
    expect(range({}, "2026-10-20")).toEqual({ from: "2025-11-01", to: "2026-10-20" });
    expect(data("records_search", { query: "brand workshop" }).records.map((r: any) => r.id)).toEqual(["fernhill-workshop-facilitation", "timer-fernhill-workshop"]);
    expect(data("dashboard_summary")).toMatchObject({ unbilled_minor: 162450, outstanding_minor: 142400, running_timers: 1 });
  });
});
