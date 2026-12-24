import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { privateOperation } from "../src/mcp";
import { eu } from "../src/regions";
import type { DomainResult, Operation } from "../src/models";
import { rid } from "./auth-fixture";

/*
 * Stress test: one business pushed through a busy, messy two years with time sped up. Hundreds of clients and
 * thousands of work items arrive by import; timers run for minutes or for weeks; invoices are drafted, edited,
 * issued, paid, part-paid, reversed, re-paid, voided, credited and duplicated; estimates are won and lost; recurring
 * schedules catch up month by month through archived clients, closed projects and plan limits. After every phase
 * the books must still agree with themselves: numbering, allocations, balances, receivables, statements, reports
 * and the dashboard. Plan-limit counters are reset between phases, as the month rollover would.
 */
const value = <T = any>(r: DomainResult): T => { if (!r.ok) throw new Error(`${r.code}: ${r.message} ${JSON.stringify((r as any).details ?? "").slice(0, 300)}`); return r.data as T; };
const none = { treatment: "not_registered", jurisdiction: "CA-BC", reason: "Fictional stress facts", service_category: "consulting" };
const gstPst = { treatment: "taxable", jurisdiction: "CA-BC", reason: "Fictional stress facts", service_category: "consulting", components: [{ name: "GST", rate_ppm: 50000 }, { name: "PST", rate_ppm: 70000 }] };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
// A small deterministic random source, so a failure can be replayed.
let seed = 20261220;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

describe("stress: two busy years with time sped up", () => {
  it("keeps every total consistent through bulk data, edits, voids, credits, reversals and recurring catch-up", async () => {
    const owner = { userId: rid() };
    const call = (op: Operation, input: Record<string, unknown> = {}) => privateOperation(env, owner, op, input);
    const ok = async <T = any>(op: Operation, input: Record<string, unknown> = {}) => value<T>(await call(op, input));
    const codeOf = async (op: Operation, input: Record<string, unknown>) => { const r = await call(op, input); return r.ok ? "ok" : r.code; };
    const business_id = (await ok("business_set", { request_id: rid(), name: "Stress Studio", currency: "CAD", billing_address: "1 Stress Way, Vancouver",
      invoice_preferences: { prefix: "S-", number_padding: 5, starting_number: 1000 } })).business_id as string;
    await ok("tax_profile_set", { request_id: rid(), profile: { country: "CA", region: "BC", registration_status: "registered",
      registrations: [{ jurisdiction: "CA-BC", number: "FICTIONAL", effective_from: "2020-01-01" }], reviewed_on: "2026-10-21", notes: "Fictional" } });
    const store = () => eu(env.BUSINESSES).getByName(business_id);
    const newMonth = () => runInDurableObject(store(), (_i, state) => state.storage.sql.exec("DELETE FROM counters WHERE name GLOB '*:*'"));
    const all = async (op: Operation, extra: Record<string, unknown> = {}) => {
      const records: any[] = [];
      for (let offset = 0; ; offset += 100) { const page = await ok(op, { ...extra, limit: 100, offset }); records.push(...page.records); if (page.next_offset === null) return records; }
    };

    // The invariants, checked after every phase.
    const check = async (phase: string) => {
      const invoices = await all("invoices_list"), billables = await all("billables_list");
      const numbered = invoices.filter(i => i.number !== undefined).map(i => i.number).sort((a, b) => a - b);
      expect(new Set(numbered).size, `${phase}: invoice numbers unique`).toBe(numbered.length);
      numbered.forEach((n, i) => expect(n, `${phase}: invoice numbers consecutive from 1000`).toBe(1000 + i));
      for (const b of billables) {
        expect(b.reserved_minor + b.invoiced_minor + b.remaining_minor, `${phase}: allocation of ${b.id}`).toBe(b.amount_minor);
        expect(Math.min(b.reserved_minor, b.invoiced_minor, b.remaining_minor), `${phase}: no negative allocation`).toBeGreaterThanOrEqual(0);
      }
      const unbilled = await ok("unbilled_summary");
      expect(unbilled.total_minor, `${phase}: unbilled`).toBe(sum(billables.map(b => b.remaining_minor)));
      const issued = invoices.filter(i => i.status === "issued");
      for (const i of issued) expect(i.balance_minor, `${phase}: balance of ${i.display_number}`).toBeGreaterThanOrEqual(0);
      const rec = await ok("receivables_summary");
      expect(rec.outstanding_minor, `${phase}: receivables`).toBe(sum(issued.map(i => i.balance_minor)));
      const credits = await all("credits_list");
      // Each client's statement is the full account: what they owe less the credit they hold.
      const clients = [...new Set(invoices.map(i => i.client_id).concat(credits.map(c => c.client_id)))].slice(0, 25);
      for (const client_id of clients) {
        const st = await ok("client_statement", { client_id, from: "2000-01-01", to: "2030-12-31" });
        const owed = sum(issued.filter(i => i.client_id === client_id).map(i => i.balance_minor)), held = sum(credits.filter(c => c.client_id === client_id).map(c => c.remaining_minor));
        expect(st.closing_balance_minor, `${phase}: statement of ${client_id}`).toBe(owed - held);
      }
      const window = { from: "2000-01-01", to: "2030-12-31", period: "year" };
      const notes = await all("credit_notes_list");
      const revenue = await ok("revenue_report", window);
      expect(revenue.totals.invoiced, `${phase}: revenue`).toBe(sum(issued.map(i => i.total_minor)) + sum(invoices.filter(i => i.status === "void").map(() => 0)) - sum(notes.map(n => n.amount_minor)));
      const tax = await ok("tax_report", { ...window, period: "year" });
      expect(tax.totals.tax, `${phase}: tax`).toBe(sum(issued.map(i => i.tax_minor)) - sum(notes.map(n => n.tax_minor)));
      expect(tax.totals.taxable, `${phase}: taxable`).toBe(sum(issued.map(i => i.net_minor)) - sum(notes.map(n => n.net_minor)));
      for (const n of notes) expect(n.tax_minor, `${phase}: credit note tax`).toBeGreaterThanOrEqual(0);
      const dash = await ok("dashboard_summary");
      expect([dash.unbilled_minor, dash.outstanding_minor], `${phase}: dashboard`).toEqual([unbilled.total_minor, rec.outstanding_minor]);
      return { invoices, billables, issued, credits };
    };

    // Phase 1: 300 clients and 1,600 work items by import, with duplicates and bad rows mixed in.
    const names = Array.from({ length: 300 }, (_, i) => `Client ${String(i).padStart(3, "0")} ${pick(["Studio", "Labs", "& Partners", "Holdings Ltd", "Société Générale de Conseil"])}`);
    for (let i = 0; i < 300; i += 150) {
      const rows = names.slice(i, i + 150).map(name => ({ name, customer_type: "business", country: "CA", region: "BC", billing_address: "Somewhere 1" }));
      rows.push({ ...rows[0] }, { name: "", customer_type: "business", country: "CA", region: "BC", billing_address: "x" });
      const done = await ok("import_commit", { request_id: rid(), kind: "clients", rows });
      expect([done.saved.length, done.skipped.length, done.invalid.length]).toEqual([150, 1, 1]);
    }
    await newMonth();
    const clients = await all("clients_list");
    expect(clients).toHaveLength(300);
    for (let batch = 0; batch < 8; batch++) {
      const rows = Array.from({ length: 200 }, (_, n) => {
        const hours = 1 + Math.floor(rand() * 40), rate = pick([8500, 12000, 15050, 99999]);
        return { client_id: clients[(batch * 37 + n) % 60].id, kind: "time", description: `Work ${batch}-${n}`, quantity: String(hours), unit: "hour", rate_minor: rate, amount_minor: hours * rate };
      });
      rows[7] = { ...rows[7], amount_minor: rows[7].amount_minor + 1 }; // a row that breaks the arithmetic rule
      const done = await ok("import_commit", { request_id: rid(), kind: "work", rows });
      expect(done.saved.length + done.invalid.length).toBe(200);
      expect(done.invalid.map((r: any) => r.row)).toContain(8);
      await newMonth();
    }
    await check("after imports");

    // Phase 2: timers, from a few minutes to a forgotten week, corrected, paused, resumed and recorded.
    const sixDaysAgo = new Date(Date.now() - 6 * 86400000).toISOString();
    for (let n = 0; n < 40; n++) {
      const client = clients[n % 20];
      const timer = await ok("timer_start", { request_id: rid(), client_id: client.id, description: `Timer ${n}`, ...(n % 4 === 0 ? { started_at: sixDaysAgo } : {}) });
      if (n % 5 === 0) { await ok("timer_stop", { request_id: rid(), timer_id: timer.id }); await ok("timer_resume", { request_id: rid(), timer_id: timer.id }); continue; }
      const stopped = await ok("timer_stop", { request_id: rid(), timer_id: timer.id, rate_minor: 12000 });
      if (n % 4 === 0) expect(stopped.warning).toBeTruthy();
    }
    expect((await all("timers_list", { state: "running" })).length).toBe(8);
    await newMonth();
    await check("after timers");

    // Phase 3: 150 invoices over many months of numbering, some taxed, some part-allocated, drafts edited.
    const { billables } = await check("before invoicing");
    const free = billables.filter(b => b.remaining_minor > 0);
    const byClient = new Map<string, any[]>();
    for (const b of free) byClient.set(b.client_id, [...(byClient.get(b.client_id) ?? []), b]);
    const issuedIds: string[] = [];
    let made = 0;
    for (const [client_id, items] of byClient) {
      for (let k = 0; k + 2 <= items.length && made < 150; k += 3, made++) {
        const lines = items.slice(k, k + 2).map((b, j) => ({ item_id: b.id, amount_minor: j === 0 && made % 3 === 0 ? Math.floor(b.remaining_minor / 2) : b.remaining_minor, tax: made % 2 ? gstPst : none }));
        let draft = await ok("invoice_draft", { request_id: rid(), client_id, supply_date: "2026-10-01", due_date: "2026-10-31", lines, ...(made % 7 === 0 ? { discount: { kind: "percent", rate_ppm: 100000 } } : {}) });
        if (made % 10 === 0) draft = await ok("invoice_update_draft", { request_id: rid(), invoice_id: draft.id, supply_date: "2026-10-02", due_date: "2026-11-01", lines: lines.slice(0, 1) });
        if (made % 13 === 0) { await ok("invoice_cancel_draft", { request_id: rid(), invoice_id: draft.id, reason: "Changed mind" }); continue; }
        const issued = await ok("invoice_issue", { request_id: rid(), invoice_id: draft.id, expected_total_minor: draft.total_minor, confirmed: true });
        issuedIds.push(issued.id);
        if (made % 45 === 44) await newMonth(); // 50 issued a month
      }
    }
    await newMonth();
    expect(issuedIds.length).toBeGreaterThan(100);
    await check("after invoicing");

    // Phase 4: payments, overpayments as credit, reversals, re-payments with a new reference, voids and credit notes.
    let state = await check("before payments");
    for (const [n, id] of issuedIds.entries()) {
      const inv = state.invoices.find(i => i.id === id)!;
      if (n % 9 === 0) { await ok("invoice_void", { request_id: rid(), invoice_id: id, reason: "Issued in error", confirmed: true }); continue; }
      if (n % 6 === 0) {
        const amount = Math.max(1, Math.floor(inv.total_minor / 3));
        await ok("credit_note_issue", { request_id: rid(), invoice_id: id, amount_minor: amount, expected_amount_minor: amount, reason: "Goodwill", confirmed: true });
      }
      const reference = `BANK-${n}`;
      const current = await ok("invoice_get", { invoice_id: id });
      if (current.balance_minor <= 0) continue;
      const pay = await ok("payment_record", { request_id: rid(), invoice_id: id, amount_minor: n % 4 === 0 ? Math.ceil(current.balance_minor / 2) : current.balance_minor, received_on: "2026-11-05", reference });
      expect(await codeOf("payment_record", { request_id: rid(), invoice_id: id, amount_minor: pay.amount_minor, received_on: "2026-11-05", reference })).toBe("ok"); // an honest retry
      if (n % 8 === 0) {
        await ok("payment_reverse", { request_id: rid(), payment_id: pay.id, reversed_on: "2026-11-07", reason: "Bounced" });
        expect(await codeOf("payment_record", { request_id: rid(), invoice_id: id, amount_minor: pay.amount_minor, received_on: "2026-11-05", reference })).toBe("PAYMENT_REVERSED");
        await ok("payment_record", { request_id: rid(), invoice_id: id, amount_minor: pay.amount_minor, received_on: "2026-11-10", reference: `${reference}-AGAIN` });
      }
      if (n % 11 === 0) {
        const credit = await ok("credit_record", { request_id: rid(), client_id: inv.client_id, amount_minor: 5000, received_on: "2026-11-12", reference: `PRE-${n}` });
        if (n % 22 === 0) await ok("refund_record", { request_id: rid(), credit_id: credit.id, amount_minor: 2000, refunded_on: "2026-11-15", reference: `REF-${n}` });
      }
    }
    // A void invoice cannot be voided again or paid; a paid one cannot be voided; numbering cannot restart.
    const voided = issuedIds[0], paidOne = issuedIds[1];
    expect(await codeOf("payment_record", { request_id: rid(), invoice_id: voided, amount_minor: 1, received_on: "2026-11-05", reference: "LATE" })).toBe("ISSUED_REQUIRED");
    expect(await codeOf("invoice_void", { request_id: rid(), invoice_id: paidOne, reason: "x", confirmed: true })).not.toBe("ok");
    expect(await codeOf("business_set", { request_id: rid(), name: "Stress Studio", currency: "CAD", invoice_preferences: { starting_number: 1 } })).toBe("NUMBERING_LOCKED");
    expect(await codeOf("business_set", { request_id: rid(), name: "Stress Studio", currency: "USD" })).toBe("CURRENCY_LOCKED");
    await newMonth();
    state = await check("after payments, voids and credits");
    // Duplicating a void invoice re-uses its released work, so nothing is billed twice.
    const before = (await ok("unbilled_summary")).total_minor;
    const copy = await ok("invoice_duplicate", { request_id: rid(), invoice_id: voided, supply_date: "2026-12-01", due_date: "2026-12-31" });
    expect((await ok("unbilled_summary")).total_minor).toBe(before - sum(copy.lines.map((l: any) => l.amount_minor)));
    await check("after duplicating a void invoice");

    // Phase 5: estimates won, lost, expired and re-drafted.
    for (let n = 0; n < 20; n++) {
      const est = await ok("estimate_draft", { request_id: rid(), client_id: clients[100 + n].id, valid_until: "2027-01-31",
        lines: [{ description: "Phase one", quantity: "10", unit: "hour", rate_minor: 15000, amount_minor: 150000, tax: n % 2 ? gstPst : none }, { description: "AI research", kind: "ai_usage", measurement: "measured", quantity: "1", unit: "run", amount_minor: 4200, tax: none }] });
      const issued = await ok("estimate_issue", { request_id: rid(), estimate_id: est.id, expected_total_minor: est.total_minor, confirmed: true });
      expect(issued.display_number).toBe(`EST-${n + 1}`);
      if (n % 3 === 0) { await ok("estimate_accept_record", { request_id: rid(), estimate_id: est.id, accepted: false, on: "2026-11-20" }); continue; }
      await ok("estimate_accept_record", { request_id: rid(), estimate_id: est.id, accepted: true, on: "2026-11-20" });
      const draft = (await ok("estimate_to_invoice", { request_id: rid(), estimate_id: est.id, supply_date: "2026-11-21", due_date: "2026-12-21" })).invoice;
      expect(draft.readiness.ready).toBe(true);
      if (n % 4 === 0) { await ok("invoice_cancel_draft", { request_id: rid(), invoice_id: draft.id, reason: "Redo" }); await ok("estimate_to_invoice", { request_id: rid(), estimate_id: est.id, supply_date: "2026-11-22", due_date: "2026-12-22" }); }
    }
    await newMonth();
    await check("after estimates");

    // Phase 6: recurring schedules caught up month by month for two years, through an archived client, a closed
    // project, a pause and the plan limit.
    const project = await ok("project_save", { request_id: rid(), client_id: clients[200].id, name: "Retainer project", budget_hours: "100" });
    const schedules: any[] = [];
    for (let n = 0; n < 10; n++) {
      schedules.push(await ok("recurring_invoice_save", { request_id: rid(), client_id: clients[200 + n].id, ...(n === 0 ? { project_id: project.id } : {}), name: `Retainer ${n}`,
        frequency: pick(["monthly", "monthly", "quarterly", "weekly"]), next_date: pick(["2027-01-31", "2027-01-15", "2027-02-28"]),
        lines: [{ description: "Retainer", kind: "fee", quantity: "1", unit: "month", amount_minor: 250000 + n, tax: n % 2 ? gstPst : none }] }));
    }
    await ok("client_archive", { request_id: rid(), client_id: clients[201].id });
    let day = new Date("2027-01-01T00:00:00Z");
    for (let month = 0; month < 24; month++) {
      day = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1));
      if (month === 3) await ok("project_close", { request_id: rid(), project_id: project.id });
      if (month === 6) { await ok("client_archive", { request_id: rid(), client_id: clients[201].id, archived: false }); await ok("recurring_invoice_pause", { request_id: rid(), recurring_id: schedules[1].id, action: "resume" }); }
      if (month === 8) await ok("recurring_invoice_pause", { request_id: rid(), recurring_id: schedules[2].id, action: "pause" });
      await store().runRecurring(day.toISOString().slice(0, 10));
      await newMonth();
    }
    const after = await all("recurring_invoices_list");
    expect(after.find(s => s.id === schedules[0].id)).toMatchObject({ status: "paused", last_error: { code: "PROJECT_CLOSED" } });
    expect(after.find(s => s.id === schedules[2].id).status).toBe("paused");
    expect(after.find(s => s.id === schedules[1].id).status).toBe("active");
    const drafts = (await all("invoices_list", { status: "draft" })).filter(i => i.recurring_id);
    expect(drafts.length).toBeGreaterThan(80);
    for (const s of after) {
      const own = drafts.filter(d => d.recurring_id === s.id).map(d => d.supply_date);
      expect(new Set(own).size, `schedule ${s.name}: one draft per period`).toBe(own.length);
    }
    // A monthly schedule anchored on the 31st keeps landing on the last day of short months.
    for (const s of after.filter(s => s.frequency === "monthly" && s.anchor_day === 31)) {
      for (const d of drafts.filter(d => d.recurring_id === s.id)) expect(new Date(`${d.supply_date}T00:00:00Z`).getUTCDate()).toBeGreaterThanOrEqual(28);
    }
    await check("after two years of recurring drafts");

    // Phase 7: settings edits that must keep everything else: prefix changes after issuing, other series.
    const prefs = (await ok("business_set", { request_id: rid(), name: "Stress Studio", currency: "CAD", invoice_preferences: { prefix: "ST-" } })).invoice_preferences;
    expect(prefs).toMatchObject({ prefix: "ST-", number_padding: 5, starting_number: 1000 });
    const last = await check("final");
    const export_ = await all("records_export", { kind: "invoice" });
    expect(export_.length).toBe(last.invoices.length);
  }, 600_000);
});
