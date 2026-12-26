import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { calendarOf, dayIn, zoneName } from "../src/calendar";
import type { Business, DomainResult, Operation } from "../src/models";
import { privateOperation } from "../src/mcp";
import { runInDurableObject } from "cloudflare:test";
import { eu } from "../src/regions";
import { rid } from "./auth-fixture";

const value = <T = any>(r: DomainResult): T => { if (!r.ok) throw new Error(`${r.code}: ${r.message}`); return r.data as T; };
const profile = (country: string, region?: string) => ({ country, ...(region ? { region } : {}), registration_status: "not_registered" as const, registrations: [], reviewed_on: "2026-12-01", notes: "Fictional test facts" });
const zone = (country: string, region?: string) => calendarOf({ tax_profile: profile(country, region) } as unknown as Business);

describe("the business's calendar", () => {
  it("finds the zone of a state or province however it is written", () => {
    for (const region of ["NY", "New York", "ny", "US-NY", "Buffalo, NY", "New York State"]) expect(zone("US", region), region).toEqual({ time_zone: "America/New_York", source: "tax_profile" });
    expect(zone("US", "Portland, OR").time_zone).toBe("America/Los_Angeles");
    expect(zone("US", "West Virginia").time_zone).toBe("America/New_York");
    expect(zone("US", "Washington").time_zone).toBe("America/Los_Angeles");
    expect(zone("US", "Washington, D.C.").time_zone).toBe("America/New_York");
    expect(zone("US", "Arkansas").time_zone).toBe("America/Chicago");
    expect(zone("US", "Hawaii").time_zone).toBe("Pacific/Honolulu");
    expect(zone("CA", "Québec").time_zone).toBe("America/Toronto");
    expect(zone("CA", "Newfoundland and Labrador").time_zone).toBe("America/St_Johns");
    expect(zone("AU", "WA").time_zone).toBe("Australia/Perth");
  });
  it("knows every US state, DC and Canadian province by code", () => {
    const codes = { US: "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY", CA: "AB BC MB NB NL NS NT NU ON PE QC SK YT", AU: "ACT NSW NT QLD SA TAS VIC WA" };
    for (const [country, list] of Object.entries(codes)) for (const code of list.split(" ")) {
      const found = zone(country, code);
      expect(found.source, `${country}-${code}`).toBe("tax_profile"); expect(zoneName(found.time_zone), code).not.toBeNull();
    }
  });
  it("uses a country with one zone, says when it guesses, and falls back to UTC", () => {
    expect(zone("GB")).toEqual({ time_zone: "Europe/London", source: "tax_profile" });
    expect(zone("RO", "Bucharest")).toEqual({ time_zone: "Europe/Bucharest", source: "tax_profile" });
    expect(zone("DE").time_zone).toBe("Europe/Berlin");
    for (const country of ["AR", "CL", "CN", "CY", "ES", "MY", "NZ", "PT", "UA"]) expect(zoneName(zone(country).time_zone), country).not.toBeNull();
    for (const country of ["AU", "BR", "ID", "KZ", "MX", "RU", "US", "CA"]) { expect(zone(country).source, country).toBe("assumed"); expect(zoneName(zone(country).time_zone), country).not.toBeNull(); }
    expect(zone("US", "somewhere")).toEqual({ time_zone: "America/New_York", source: "assumed" });
    expect(calendarOf(null)).toEqual({ time_zone: "UTC", source: "utc" });
    expect(calendarOf({ time_zone: "Asia/Tokyo", tax_profile: profile("US", "NY") }).time_zone).toBe("Asia/Tokyo");
  });
  it("accepts IANA names only, in any case", () => {
    expect(zoneName("america/new_york")).toBe("America/New_York"); expect(zoneName("UTC")).toBe("UTC");
    for (const bad of ["EST", "+02:00", "GMT+2", "Mars/Olympus", "", "New York"]) expect(zoneName(bad), bad).toBeNull();
  });
  it("gives the day in the zone, on both sides of UTC and across summer time", () => {
    const at = Date.parse("2027-01-01T01:30:00Z");
    expect([dayIn("UTC", at), dayIn("America/New_York", at), dayIn("America/Los_Angeles", at), dayIn("Asia/Tokyo", at)]).toEqual(["2027-01-01", "2026-12-31", "2026-12-31", "2027-01-01"]);
    expect(dayIn("Europe/Bucharest", Date.parse("2026-12-31T22:30:00Z"))).toBe("2027-01-01");
    expect(dayIn("America/New_York", Date.parse("2027-07-01T03:59:00Z"))).toBe("2027-06-30");
    expect(dayIn("America/New_York", Date.parse("2027-07-01T04:00:00Z"))).toBe("2027-07-01");
  });
});

const tax = { treatment: "not_registered", jurisdiction: "US-NY", reason: "Fictional test facts", service_category: "consulting" };
async function studio(country = "US", region: string | undefined = "NY") {
  const owner = { userId: rid() };
  const call = (op: Operation, input: Record<string, unknown> = {}) => privateOperation(env, owner, op, input);
  const business = value(await call("business_set", { request_id: rid(), name: "Year End QA", currency: "USD", billing_address: "1 Test Street" }));
  if (country) value(await call("tax_profile_set", { request_id: rid(), profile: profile(country, region) }));
  const client = value(await call("client_save", { request_id: rid(), name: "Client", customer_type: "business", country: "US", region: "NY" }));
  const work = async (amount_minor = 10000) => value(await call("billable_record", { request_id: rid(), client_id: client.id, kind: "time", description: "Advice", quantity: "1", unit: "hours", amount_minor }));
  const draft = async (item?: any, due_date = "2027-01-30") => { item ??= await work(); return value(await call("invoice_draft", { request_id: rid(), client_id: client.id, supply_date: "2026-12-31", due_date, lines: [{ item_id: item.id, amount_minor: item.amount_minor, tax }] })); };
  const issue = async (invoice: any) => value(await call("invoice_issue", { request_id: rid(), invoice_id: invoice.id, expected_total_minor: invoice.total_minor, confirmed: true }));
  return { call, business, client, work, draft, issue };
}
/** 8:30 pm on 31 December in New York; 1 January in UTC. */
const EVENING = "2027-01-01T01:30:00Z";
const year = (y: number) => ({ from: `${y}-01-01`, to: `${y}-12-31`, period: "year" });

describe("the evening of 31 December", () => {
  afterEach(() => vi.useRealTimers());
  const at = (iso: string) => vi.useFakeTimers({ now: Date.parse(iso), toFake: ["Date"] });

  it("dates an invoice, its work and the reports in the old year, with no setting made", async () => {
    at(EVENING);
    const t = await studio(), draft = await t.draft();
    expect(value(await t.call("invoice_check", { invoice_id: draft.id }))).toMatchObject({ ready: true, issue_date: "2026-12-31", time_zone: "America/New_York" });
    expect(value(await t.call("invoice_check", { invoice_id: draft.id })).time_zone_notice).toBeUndefined();
    const invoice = await t.issue(draft);
    expect(invoice).toMatchObject({ issued_on: "2026-12-31", issued_at: "2027-01-01T01:30:00.000Z" });
    for (const [report, metric] of [["revenue_report", "invoiced"], ["tax_report", "taxable"], ["profitability_report", "revenue"], ["time_report", "amount"]] as const) {
      expect(value(await t.call(report, year(2026))).totals[metric], report).toBe(10000);
      expect(value(await t.call(report, year(2027))).totals[metric], report).toBe(0);
      const byDefault = value(await t.call(report)); expect([byDefault.to, byDefault.totals[metric]], report).toEqual(["2026-12-31", 10000]);
    }
    expect(value(await t.call("profitability_report", { ...year(2026), scope: "business", basis: "issued" })).totals.revenue).toBe(10000);
    expect(value(await t.call("profitability_report", { ...year(2027), scope: "business", basis: "issued" })).totals.revenue).toBe(0);
    expect(value(await t.call("invoices_list", { from: "2026-12-31", to: "2026-12-31" })).records).toMatchObject([{ id: invoice.id }]);
    expect(value(await t.call("invoices_list", { from: "2027-01-01" })).records).toEqual([]);
    expect(value(await t.call("dashboard_summary"))).toMatchObject({ as_of: "2026-12-31", invoiced_this_month_minor: 10000 });
    expect(value(await t.call("receivables_summary"))).toMatchObject({ as_of: "2026-12-31", invoices: [{ issued_on: "2026-12-31" }] });
    expect(value(await t.call("client_statement", { client_id: t.client.id })).entries).toMatchObject([{ date: "2026-12-31" }]);
    const note = value(await t.call("credit_note_issue", { request_id: rid(), invoice_id: invoice.id, amount_minor: 1000, expected_amount_minor: 1000, reason: "QA", confirmed: true }));
    expect(note.issued_on).toBe("2026-12-31");
    expect(value(await t.call("revenue_report", year(2026))).totals.invoiced).toBe(9000);
    // Hours later it is a new year there too.
    at("2027-01-01T05:00:00Z");
    expect(await t.issue(await t.draft())).toMatchObject({ issued_on: "2027-01-01" });
    expect(value(await t.call("revenue_report", year(2027))).totals.invoiced).toBe(10000);
  });
  it("dates an invoice in the new year where it has begun before UTC", async () => {
    at("2026-12-31T22:30:00Z");
    const t = await studio("RO", undefined);
    expect(await t.issue(await t.draft())).toMatchObject({ issued_on: "2027-01-01" });
    expect(value(await t.call("revenue_report", year(2026))).totals.invoiced).toBe(0);
  });
  it("does not call an invoice overdue before its due day is over there", async () => {
    at(EVENING);
    const t = await studio(), invoice = await t.issue(await t.draft(undefined, "2026-12-31"));
    expect(value(await t.call("receivables_summary")).overdue_invoices).toBe(0);
    expect(await t.call("late_fee_add", { request_id: rid(), invoice_id: invoice.id, amount_minor: 500 })).toMatchObject({ code: "NOT_OVERDUE" });
    at("2027-01-01T05:00:00Z");
    expect(value(await t.call("receivables_summary")).overdue_invoices).toBe(1);
  });
  it("points out a due date already past or a supply date in another year, without blocking", async () => {
    at(EVENING);
    const t = await studio(), slip = value(await t.call("invoice_check", { invoice_id: (await t.draft(undefined, "2026-01-30")).id }));
    expect(slip).toMatchObject({ ready: true, issue_date: "2026-12-31" }); expect(slip.date_notice).toContain("2026-01-30");
    const draft = await t.draft(undefined, "2026-12-31");
    expect(value(await t.call("invoice_check", { invoice_id: draft.id })).date_notice).toBeUndefined();
    value(await t.call("invoice_update_draft", { request_id: rid(), invoice_id: draft.id, supply_date: "2025-12-31" }));
    expect(value(await t.call("invoice_check", { invoice_id: draft.id })).date_notice).toContain("2025-12-31");
  });
  it("keeps issued dates and open drafts when the zone changes, and warns while the zone is a guess", async () => {
    at(EVENING);
    const t = await studio("BR", undefined), first = await t.issue(await t.draft()), draft = await t.draft();
    expect(value(await t.call("business_get")).calendar).toEqual({ time_zone: "America/Sao_Paulo", source: "assumed" });
    expect(value(await t.call("invoice_check", { invoice_id: draft.id })).time_zone_notice).toContain("2026-12-31");
    const facts = { name: "Year End QA", currency: "USD", billing_address: "1 Test Street" };
    expect(value(await t.call("business_set", { request_id: rid(), ...facts, time_zone: "asia/tokyo" }))).toMatchObject({ time_zone: "Asia/Tokyo", calendar: { source: "set" } });
    const check = value(await t.call("invoice_check", { invoice_id: draft.id }));
    expect(check).toMatchObject({ ready: true, issue_date: "2027-01-01" }); expect(check.time_zone_notice).toBeUndefined();
    const second = await t.issue(draft);
    expect(second.issued_on).toBe("2027-01-01"); expect(second.business_snapshot.time_zone).toBeUndefined();
    expect(value(await t.call("invoice_get", { invoice_id: first.id })).issued_on).toBe("2026-12-31");
    // Left out, it stays; a zone that does not exist is refused.
    expect(value(await t.call("business_set", { request_id: rid(), ...facts })).time_zone).toBe("Asia/Tokyo");
    await expect(t.call("business_set", { request_id: rid(), ...facts, time_zone: "EST" })).rejects.toThrow("IANA time zone");
  });
  it("leaves invoices and work from before this version on their day in UTC", async () => {
    at(EVENING);
    const t = await studio(), invoice = await t.issue(await t.draft());
    await runInDurableObject(eu(env.BUSINESSES).getByName(t.business.business_id), (_, state) => {
      state.storage.sql.exec("UPDATE records SET data = json_remove(data, '$.issued_on', '$.recorded_on')");
    });
    expect(value(await t.call("invoice_get", { invoice_id: invoice.id })).issued_on).toBeUndefined();
    expect(value(await t.call("revenue_report", year(2027))).totals.invoiced).toBe(10000);
    expect(value(await t.call("time_report", year(2027))).totals.amount).toBe(10000);
  });
});
