import { DurableObject } from "cloudflare:workers";
import { businessFacts, calendarOf, dayIn, dateNotice, issueDate, termsNotice, withCalendar, zoneName } from "./calendar";
import { addDays, advanceDate, priceEstimate, projectDetail } from "./projects";
import { invoiceDocument } from "./views/invoice";
import { VERSION } from "./releases";
import { checkImport, importOperation } from "./imports";
import { keepPaymentFacts, payeeQuestions, similarVendors, vendorKey } from "./payees";
import { expenseCategories } from "./reports";
import { clientDetail, profileId, rateId } from "./clients";
import { backwards, runReport, type Books } from "./reports";
import { z } from "zod";
import { schemas, READ_OPERATIONS, FREE_PLAN, TEAM_OPERATIONS, canonical, DomainError, fail,
  type Operation, type Business, type ClientRecord, type Recurring, type Project, type Service, type Estimate, type Credit, type CreditNote, type CreditApplication, type Refund, type DepositRequest, type InvoiceEvent, type Discount, type Tax, type ClientProfile, type Contact, type ClientRate, type ClientNote, type Billable, type DomainResult, type Invoice, type Payment, type Actor, type Member, type Expense, type Timer } from "./models";
import { calculate, round, taxBlockers } from "./billing";
import { easyToMixUp } from "./names";
import { notInTheSum, summarizeUnbilled } from "./summaries";

/** What one operation did, reported to the Worker for usage events. */
export type Usage = { created: Record<string, number>; issued?: { currency: string; total_minor: number }; limit?: string };

type PricedLine = { kind: Billable["kind"]; quantity: string; amount_minor: number; rate_minor?: number; measurement?: "measured" | "estimated"; service_id?: string };
/** The checks every piece of work passes: AI usage says how it was measured, and a rate multiplies out to the amount. */
function checkWork(details: { kind: Billable["kind"]; measurement?: string; quantity: string; amount_minor: number; rate_minor?: number }) {
  if (details.kind === "ai_usage" && !details.measurement) fail("MEASUREMENT_REQUIRED", "AI usage must be labelled measured or estimated.");
  if (details.rate_minor !== undefined) {
    const [whole, fraction = ""] = details.quantity.split(".");
    if (round(BigInt(whole + fraction) * BigInt(details.rate_minor), 10n ** BigInt(fraction.length)) !== details.amount_minor) fail("AMOUNT_MISMATCH", "amount_minor must match quantity × rate_minor, rounded half up.");
  }
}

/** Comes with every new or changed draft: owners say yes before they have seen it, and that yes is for making the draft. */
const SHOW_DRAFT = "Show the user this version, with its lines, tax, total and due date, and wait for a yes to it. A yes given before they saw it, or before this change, covers the draft and not issuing it.";

export class BusinessStore extends DurableObject<Env> {
  // Business records created by the current operation; invoices and the audit trail are not counted.
  private created = 0;
  // What the current operation did, for usage events (src/usage.ts): new records by kind, an issued invoice, a limit hit.
  private tracked: Usage = { created: {} };
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => this.schema());
  }
  private schema(): void {
    this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS records (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)));
        CREATE INDEX IF NOT EXISTS records_by_kind ON records(kind, sequence);
        CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, operation TEXT NOT NULL, input TEXT NOT NULL, result TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
        INSERT OR IGNORE INTO counters(name, value) VALUES ('invoice', 0);
        CREATE TABLE IF NOT EXISTS payment_references (reference TEXT PRIMARY KEY, payment_id TEXT NOT NULL);
      `);
  }
  /** Account deletion (admin_account_delete): every record, the audit history and the counters. The object stays usable, empty. */
  async erase(): Promise<void> { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); this.schema(); }

  /*
   * Recurring invoices. The object's alarm fires at 06:00 UTC on the earliest next date of an active schedule and
   * prepares every due draft. A draft is never issued here. Each schedule's draft is one transaction; if one cannot
   * be prepared (an archived client, a closed project, the free plan limit), that schedule pauses with the reason,
   * so no period is skipped silently.
   */
  async alarm(): Promise<void> { this.runRecurring(); }
  /** Prepares every draft due on or before `today` (UTC). Public for tests; the alarm calls it. */
  runRecurring(today = dayIn("UTC")): string {
    const due = this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM records WHERE kind = 'recurring' AND json_extract(data, '$.status') = 'active' AND json_extract(data, '$.next_date') <= ? ORDER BY sequence", today)
      .toArray().map(row => JSON.parse(row.data) as Recurring);
    const prepared: string[] = [];
    try {
      for (const schedule of due) {
        for (let n = 0; n < 24 && schedule.status === "active" && schedule.next_date <= today; n++) {
          try {
            // The draft and the schedule's next date are saved together, or not at all.
            prepared.push(this.ctx.storage.transactionSync(() => { const id = this.prepareRecurring({ ...schedule, drafts: [...schedule.drafts] }); return id; }));
            Object.assign(schedule, this.get<Recurring>("recurring", schedule.id));
          } catch (e) {
            // Any failure pauses only this schedule, with the reason; the others still run.
            const code = e instanceof DomainError ? e.code : "INTERNAL_ERROR", message = e instanceof DomainError ? e.message : "Otis could not prepare this draft. Resume the schedule to try again.";
            const stored = this.get<Recurring>("recurring", schedule.id);
            Object.assign(schedule, stored, { status: "paused", last_error: { on: today, code, message } });
            this.put("recurring", schedule);
          }
        }
      }
    } finally {
      this.setRecurringAlarm();
    }
    return JSON.stringify({ prepared });
  }
  private prepareRecurring(schedule: Recurring): string {
    this.tracked = { created: {} }; this.created = 0;
    const business = this.get<Business>("business", "business"), client = this.activeClient(schedule.client_id);
    this.openProject(schedule.project_id, schedule.client_id);
    const supply = schedule.next_date;
    const items = schedule.lines.map(line => this.saveBillable({ client_id: schedule.client_id, kind: line.kind, description: line.description, quantity: line.quantity, unit: line.unit,
      amount_minor: line.amount_minor, ...(line.rate_minor !== undefined ? { rate_minor: line.rate_minor } : {}), ...(line.measurement ? { measurement: line.measurement } : {}), reference: `${schedule.name} ${supply}`,
      ...(schedule.project_id ? { project_id: schedule.project_id } : {}) }, undefined, dayIn("UTC")));
    const lines = this.reserveLines(schedule.client_id, items.map((item, i) => ({ item_id: item.id, amount_minor: item.amount_minor,
      ...(schedule.lines[i].discount ? { discount: schedule.lines[i].discount } : {}), ...(schedule.lines[i].tax ? { tax: schedule.lines[i].tax } : {}) })));
    const invoice: Invoice = { id: crypto.randomUUID(), client_id: schedule.client_id, status: "draft", currency: business.currency, ...calculate(lines, schedule.discount),
      ...(schedule.discount ? { discount: schedule.discount } : {}), supply_date: supply, due_date: addDays(supply, schedule.payment_days),
      ...(schedule.note ?? business.invoice_preferences?.default_note ? { note: schedule.note ?? business.invoice_preferences?.default_note } : {}), recurring_id: schedule.id,
      business_snapshot: businessFacts(business), client_snapshot: client };
    this.put("invoice", invoice);
    if (this.created) this.meterCreated(this.created);
    schedule.drafts = [...schedule.drafts, { invoice_id: invoice.id, supply_date: supply, prepared_at: new Date().toISOString() }].slice(-24);
    schedule.next_date = advanceDate(supply, schedule.frequency, schedule.interval, schedule.anchor_day);
    if (schedule.ends_on && schedule.next_date > schedule.ends_on) schedule.status = "ended";
    delete schedule.last_error;
    this.put("recurring", schedule);
    this.put("audit", { id: crypto.randomUUID(), ...{ actor_id: "system:recurring", operation: "recurring_invoice_prepare", request_id: `recurring-${schedule.id}-${supply}`,
      occurred_at: new Date().toISOString(), input: { recurring_id: schedule.id, supply_date: supply }, result: { invoice_id: invoice.id } } });
    return invoice.id;
  }
  private setRecurringAlarm() {
    const next = this.ctx.storage.sql.exec<{ next: string | null }>("SELECT MIN(json_extract(data, '$.next_date')) AS next FROM records WHERE kind = 'recurring' AND json_extract(data, '$.status') = 'active'").one().next;
    if (!next) { void this.ctx.storage.deleteAlarm(); return; }
    void this.ctx.storage.setAlarm(Math.max(Date.parse(`${next}T06:00:00Z`), Date.now() + 1000));
  }
  private get<T>(kind: string, id: string): T {
    const row = this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM records WHERE kind = ? AND id = ?", kind, id).toArray()[0];
    if (!row) fail("NOT_FOUND", `${kind} record was not found in this business.`);
    return JSON.parse(row.data) as T;
  }
  private optional<T>(kind: string, id: string): T | null {
    try { return this.get<T>(kind, id); } catch (e) { if (e instanceof DomainError && e.code === "NOT_FOUND") return null; throw e; }
  }
  private put(kind: string, record: { id: string }): void {
    // Invoices are limited separately; the audit trail, a client's profile (archive and terms are edits) and invoice
    // events (sent, reminders) do not count as new records.
    if (!["audit", "invoice", "client_profile", "invoice_event"].includes(kind) && !this.ctx.storage.sql.exec("SELECT 1 FROM records WHERE id = ?", record.id).toArray().length) {
      this.created++;
      this.tracked.created[kind] = (this.tracked.created[kind] ?? 0) + 1;
    }
    this.ctx.storage.sql.exec("INSERT INTO records(id, kind, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data", record.id, kind, JSON.stringify(record));
  }
  private list(kind: string, limit: number, offset: number, filters: Record<string, unknown> = {}, more: { days?: [field: string, from?: string, to?: string, moment?: string]; flag?: [field: string, on?: boolean] } = {}) {
    let query = "SELECT data FROM records WHERE kind = ?";
    const bindings: (string | number)[] = [kind];
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined) { query += " AND json_extract(data, ?) = ?"; bindings.push(`$.${key}`, String(value)); }
    }
    // Records from before 1.3.1 have only the moment, so its UTC day stands in for the missing day.
    const [field, from, to, moment = field] = more.days ?? [], day = "COALESCE(json_extract(data, ?), substr(json_extract(data, ?), 1, 10))";
    if (from) { query += ` AND ${day} >= ?`; bindings.push(`$.${field}`, `$.${moment}`, from); }
    if (to) { query += ` AND ${day} <= ?`; bindings.push(`$.${field}`, `$.${moment}`, to); }
    if (more.flag?.[1] !== undefined) { query += ` AND COALESCE(json_extract(data, ?), 0) = ${more.flag[1] ? 1 : 0}`; bindings.push(`$.${more.flag[0]}`); }
    const rows = this.ctx.storage.sql.exec<{ data: string }>(query + " ORDER BY sequence LIMIT ? OFFSET ?", ...bindings, limit + 1, offset).toArray();
    return { records: rows.slice(0, limit).map(row => JSON.parse(row.data)), next_offset: rows.length > limit ? offset + limit : null };
  }
  // Discovery index is only a hint. Every read and write checks this authoritative membership.
  membership(userId: string) {
    const member = this.optional<Member>("member", `member:${userId}`);
    if (!member || member.status === "removed" || (member.status === "invited" && (member.expires_at ?? 0) <= Date.now())) return null;
    return { ...member, business_name: this.optional<Business>("business", "business")?.name };
  }
  private authorize(operation: Operation, actor: Actor) {
    if (!actor?.userId) fail("FORBIDDEN", "An authenticated identity is required.");
    const business = this.optional<Business>("business", "business");
    const member = this.membership(actor.userId);
    // Teams off: no team operations, and only the owner reaches the business (shared access is cut off).
    if (!actor.team) {
      if (TEAM_OPERATIONS.has(operation)) fail("NOT_AVAILABLE", "Team access is not available.");
      if (member && member.role !== "owner") fail("FORBIDDEN", "Shared access to this business is not available.");
    }
    if (!business && actor.home && ["business_get", "business_set"].includes(operation)) return;
    if (!business && actor.home) fail("BUSINESS_NOT_SET_UP", "This business is not set up yet, so nothing can be saved or read. Save its name and currency with business_set first, then try again. Signing in again does not help.", { next_tool: "business_set" });
    if (operation === "team_accept" && member && ["invited", "active"].includes(member.status)) return;
    if (!member || member.status !== "active") fail("FORBIDDEN", "You do not have access to this business. Ask its owner for an invitation.");
    if (["team_invite", "team_member_set", "business_set", "tax_profile_set"].includes(operation) && member.role !== "owner") fail("FORBIDDEN", "Only the business owner can change this setting.");
    if (!READ_OPERATIONS.has(operation) && member.role === "viewer") fail("FORBIDDEN", "Viewers cannot change business records.");
  }
  private counter(name: string): number {
    return this.ctx.storage.sql.exec<{ value: number }>("SELECT value FROM counters WHERE name = ?", name).toArray()[0]?.value ?? 0;
  }
  private bump(name: string, by: number): void {
    this.ctx.storage.sql.exec("INSERT INTO counters(name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = value + excluded.value", name, by);
  }
  // Request counters are keyed by UTC date and plan counters by UTC month; earlier periods are discarded as they end.
  private usage() {
    const now = new Date(), day = now.toISOString().slice(0, 10), month = day.slice(0, 7);
    const keys = { requests: `requests:${day}`, created: `created:${month}`, issued: `issued:${month}` };
    this.ctx.storage.sql.exec("DELETE FROM counters WHERE name GLOB '*:*' AND name NOT IN (?, ?, ?)", keys.requests, keys.created, keys.issued);
    return { ...keys,
      day_resets_at: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString(),
      month_resets_at: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString() };
  }
  private limitReached(limit: keyof typeof FREE_PLAN, used: number, resets_at: string, message: string): never {
    this.tracked.limit = limit;
    fail("PLAN_LIMIT", message, { limit, allowed: FREE_PLAN[limit], used, resets_at });
  }
  private meterRequest() {
    const usage = this.usage(), used = this.counter(usage.requests);
    if (used >= FREE_PLAN.requests_per_day) this.limitReached("requests_per_day", used, usage.day_resets_at, `This business has reached its limit of ${FREE_PLAN.requests_per_day.toLocaleString("en-US")} requests today. Otis accepts requests again after 00:00 UTC.`);
    this.bump(usage.requests, 1);
  }
  // Runs inside the operation's transaction, so a refusal also discards the records it would have created.
  private meterCreated(created: number) {
    const usage = this.usage(), used = this.counter(usage.created);
    if (used + created > FREE_PLAN.new_records_per_month) this.limitReached("new_records_per_month", used, usage.month_resets_at, `This business has reached the free plan limit of ${FREE_PLAN.new_records_per_month.toLocaleString("en-US")} new records this month. Reads, edits and invoices still work; new records can be saved again from 00:00 UTC on the 1st.`);
    this.bump(usage.created, created);
  }
  private meterIssued() {
    const usage = this.usage(), used = this.counter(usage.issued);
    if (used >= FREE_PLAN.issued_invoices_per_month) this.limitReached("issued_invoices_per_month", used, usage.month_resets_at, `This business has issued the free plan limit of ${FREE_PLAN.issued_invoices_per_month} invoices this month. Drafts stay saved and can be issued from 00:00 UTC on the 1st.`);
    this.bump(usage.issued, 1);
  }
  execute(operation: Operation, input: unknown, actor: Actor): string {
    return JSON.stringify(this.executeResult(operation, input, actor));
  }
  /**
   * Admin support reads (src/admin.ts): any read operation, without membership checks, request metering,
   * audit entries or saved requests. Writes are refused. Returns serialized JSON like execute.
   */
  adminRead(operation: Operation, input: unknown): string {
    if (!READ_OPERATIONS.has(operation)) return JSON.stringify({ ok: false, code: "FORBIDDEN", message: "Admin access is read-only." });
    try {
      const data = this.dispatch(operation, schemas[operation].parse(input ?? {}), { userId: "admin", home: true, team: true });
      return JSON.stringify({ ok: true, data });
    } catch (e) {
      if (e instanceof DomainError) return JSON.stringify({ ok: false, code: e.code, message: e.message });
      if (e instanceof z.ZodError) return JSON.stringify({ ok: false, code: "INVALID_INPUT", message: z.prettifyError(e) });
      throw e;
    }
  }
  /** The business, its stored records by kind and this period's plan counters, for the admin tools. */
  adminSummary(): string {
    const usage = this.usage();
    const counts = Object.fromEntries(this.ctx.storage.sql.exec<{ kind: string; n: number }>("SELECT kind, count(*) AS n FROM records GROUP BY kind").toArray().map(r => [r.kind, r.n]));
    const issued = this.ctx.storage.sql.exec<{ n: number }>("SELECT count(*) AS n FROM records WHERE kind = 'invoice' AND json_extract(data, '$.status') = 'issued'").one().n;
    return JSON.stringify({ business: this.optional<Business>("business", "business"), record_counts: counts, issued_invoices: issued,
      usage: { requests_today: this.counter(usage.requests), new_records_this_month: this.counter(usage.created), issued_invoices_this_month: this.counter(usage.issued) } });
  }
  /** Like execute, plus what the operation did for usage events. A replayed request reports nothing new. */
  executeTracked(operation: Operation, input: unknown, actor: Actor): string {
    const result = this.executeResult(operation, input, actor);
    return JSON.stringify({ result, usage: this.tracked });
  }
  private executeResult(operation: Operation, input: unknown, actor: Actor): DomainResult {
    this.tracked = { created: {} };
    if (!Object.hasOwn(schemas, operation)) return { ok: false, code: "UNKNOWN_OPERATION", message: "Unknown operation." };
    try {
      const parsed = schemas[operation].parse(input);
      // Every request from someone with access counts toward the daily limit, whether or not it succeeds.
      this.authorize(operation, actor);
      this.meterRequest();
      return this.ctx.storage.transactionSync(() => {
        const write = !READ_OPERATIONS.has(operation);
        const requestId = "request_id" in parsed ? String(parsed.request_id) : "";
        const key = `${actor.userId}:${requestId}`;
        const serialized = canonical(parsed);
        if (write) {
          const previous = this.ctx.storage.sql.exec<{ operation: string; input: string; result: string }>("SELECT operation, input, result FROM requests WHERE id = ?", key).toArray()[0];
          if (previous) {
            if (previous.operation !== operation || previous.input !== serialized) fail("IDEMPOTENCY_CONFLICT", "This request_id was used for a different action. Use a new ID.");
            return { ok: true, data: JSON.parse(previous.result) };
          }
        }
        this.created = 0;
        const data = this.dispatch(operation, parsed, actor);
        if (this.created) this.meterCreated(this.created);
        if (write) {
          this.put("audit", { id: crypto.randomUUID(), ...{ actor_id: actor.userId, operation, request_id: requestId, occurred_at: new Date().toISOString(), input: parsed, result: data } });
          this.ctx.storage.sql.exec("INSERT INTO requests(id, operation, input, result) VALUES (?, ?, ?, ?)", key, operation, serialized, JSON.stringify(data));
        }
        return { ok: true, data: JSON.parse(JSON.stringify(data)) };
      });
    } catch (e) {
      if (e instanceof DomainError) return { ok: false, code: e.code, message: e.message, ...(e.details ? { details: JSON.parse(JSON.stringify(e.details)) } : {}) };
      if (e instanceof z.ZodError) return { ok: false, code: "INVALID_INPUT", message: z.prettifyError(e) };
      throw e;
    }
  }
  private saveBillable(details: Omit<Billable, "id" | "currency" | "state" | "reserved_minor" | "invoiced_minor" | "remaining_minor" | "request_id" | "recorded_on">, existingId?: string, recordedOn = this.today()) {
    const business = this.get<Business>("business", "business");
    const existing = existingId ? this.get<Billable>("billable", existingId) : undefined;
    if (existing) {
      if (existing.reserved_minor > 0 || existing.invoiced_minor > 0) fail("ITEM_LOCKED", "Reserved or invoiced work cannot be edited. Cancel any drafts first; issued source facts remain immutable.");
    }
    this.get<ClientRecord>("client", details.client_id);
    checkWork(details);
    checkWorkedOn(details.worked_on);
    const item = { id: existingId ?? crypto.randomUUID(), ...details, recorded_at: existing?.recorded_at ?? new Date().toISOString(), ...(existing ? existing.recorded_on ? { recorded_on: existing.recorded_on } : {} : { recorded_on: recordedOn }), currency: business.currency, state: "unbilled" as const, reserved_minor: 0, invoiced_minor: 0, remaining_minor: details.amount_minor };
    this.put("billable", item);
    return item;
  }
  /** What to check with the user after saving work: a client that is easy to mix up, a fixed job already billed in part, a budget passed. */
  private workNotices(item: Billable, isNew: boolean) {
    const clients = this.all<ClientRecord>("client"), client = clients.find(c => c.id === item.client_id)!, notices: string[] = [];
    const alike = isNew ? clients.filter(c => c.id !== client.id && easyToMixUp(c.name, client.name)).map(c => c.name) : [];
    if (alike.length) notices.push(`Saved for ${client.name}. There is also ${alike.join(" and ")}: name the client to the user, and ask if they said only a short name.`);
    const open = isNew ? this.ofClient<Billable>("billable", client.id).filter(b => b.id !== item.id && b.invoiced_minor > 0 && b.remaining_minor > 0 && b.kind !== "expense") : [];
    if (open.length) notices.push(`Part of ${open.slice(0, 3).map(b => `“${b.description}” (item_id ${b.id})`).join(", ")} is invoiced and the rest is still to bill. If this is that rest, delete the new item and invoice the old one, or it counts twice.`);
    const day = (b: Billable) => b.worked_on ?? b.recorded_on;
    const twin = isNew && item.kind !== "expense" ? this.ofClient<Billable>("billable", client.id).find(b => b.id !== item.id && b.kind === item.kind && b.quantity === item.quantity && b.amount_minor === item.amount_minor && (day(b) === day(item) || b.description.trim().toLowerCase() === item.description.trim().toLowerCase())) : undefined;
    if (twin) notices.push(`The same amount is already recorded: “${twin.description}” of ${day(twin)} (item_id ${twin.id}, ${twin.state}). If it is the same work, delete the new item and use that one, or the client is billed twice.`);
    const project = item.project_id ? this.optional<Project>("project", item.project_id) : undefined;
    if (project?.budget_minor !== undefined) {
      const used = this.ofClient<Billable>("billable", client.id).filter(b => b.project_id === project.id).reduce((s, b) => s + b.amount_minor, 0);
      if (used > project.budget_minor) notices.push(`The work on “${project.name}” now adds up to more than its budget. If its price is fixed, check that nothing is recorded twice.`);
    }
    return notices.length ? { client_name: client.name, notices } : { client_name: client.name };
  }
  /** Lines priced for an estimate or a schedule must be able to become work later: the same checks, at save time. */
  private checkPricedLines(lines: PricedLine[]) {
    lines.forEach((line, n) => {
      if (line.service_id) this.get<Service>("service", line.service_id);
      try { checkWork({ kind: line.kind, measurement: line.measurement, quantity: line.quantity, amount_minor: line.amount_minor, ...(line.rate_minor !== undefined ? { rate_minor: line.rate_minor } : {}) }); }
      catch (e) { if (e instanceof DomainError) fail(e.code, `Line ${n + 1}: ${e.message}`); throw e; }
    });
  }
  /** The business rules an import row must also pass (the schema is checked in imports.ts): active client, open project, amounts. */
  private checkImportRules<T extends ReturnType<typeof checkImport>>(check: T): T {
    for (const row of check.rows) {
      if (row.status === "invalid" || !row.data) continue;
      const d = row.data as Record<string, any>;
      try {
        if (check.kind === "work") { this.activeClient(d.client_id); this.openProject(d.project_id, d.client_id); checkWork(d as any); checkWorkedOn(d.worked_on); }
        if (check.kind === "expenses" && d.client_id && d.billable_amount_minor > 0) this.activeClient(d.client_id);
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        Object.assign(row, { status: "invalid", errors: [e.message] }); delete (row as any).duplicate_of;
      }
    }
    const count = (s: string) => check.rows.filter(r => r.status === s).length;
    return Object.assign(check, { new: count("new"), duplicates: count("duplicate"), invalid: count("invalid") });
  }
  private allocation(item: Billable, reserved: number, invoiced: number) {
    item.reserved_minor += reserved; item.invoiced_minor += invoiced;
    item.remaining_minor = item.amount_minor - item.reserved_minor - item.invoiced_minor;
    if (Math.min(item.reserved_minor, item.invoiced_minor, item.remaining_minor) < 0) fail("ALLOCATION_CONFLICT", "This allocation exceeds the item's remaining amount. Reload billables_list and reduce the allocation.");
    item.state = item.invoiced_minor === item.amount_minor ? "invoiced" : item.invoiced_minor > 0 ? "partial" : item.reserved_minor > 0 ? "reserved" : "unbilled";
    this.put("billable", item);
  }
  /** A client that can take new work, timers and drafts: it exists and is not archived. */
  private activeClient(clientId: string): ClientRecord {
    const client = this.get<ClientRecord>("client", clientId);
    if (this.optional<ClientProfile>("client_profile", profileId(clientId))?.archived_at) fail("CLIENT_ARCHIVED", "This client is archived. Restore them with client_archive (archived false) first.");
    return client;
  }
  private ofClient<T>(kind: string, clientId: string): T[] {
    return this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM records WHERE kind = ? AND json_extract(data, '$.client_id') = ? ORDER BY sequence", kind, clientId).toArray().map(row => JSON.parse(row.data) as T);
  }
  /** Every record the reports read. */
  private books(): Books {
    const all = <T,>(kind: string) => this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM records WHERE kind = ? ORDER BY sequence", kind).toArray().map(row => JSON.parse(row.data) as T);
    const business = this.get<Business>("business", "business");
    const notes = all<CreditNote>("credit_note"), credits = all<Credit>("credit"), applications = all<CreditApplication>("credit_application");
    return { currency: business.currency, today: this.today(), business_name: business.name,
      clients: all("client"), billables: all("billable"), expenses: all("expense"), invoices: all("invoice"), payments: all<Payment>("payment").filter(p => !p.reversed_on), timers: all("timer"),
      credit_notes: notes, credits, refunds: all("refund"), invoice_events: all("invoice_event"), country: business.tax_profile?.country,
      settlements: [...notes.filter(n => n.applied_minor > 0).map(n => ({ invoice_id: n.invoice_id, amount_minor: n.applied_minor, date: n.issued_on ?? n.issued_at.slice(0, 10), reference: n.display_number, kind: "credit_note" as const })),
        ...applications.map(a => ({ invoice_id: a.invoice_id, amount_minor: a.amount_minor, date: a.applied_on, reference: credits.find(c => c.id === a.credit_id)?.reference ?? a.credit_id, kind: "credit" as const }))] };
  }
  /** A timer as the timer tools return it: elapsed minutes while running, and the client's name for the timer card. */
  private timerView(timer: Timer, now: number) {
    return { ...withElapsed(timer, now), client_name: this.optional<ClientRecord>("client", timer.client_id)?.name ?? null };
  }
  private sum(kind: string, field: string, invoiceId: string, extra = "") {
    return this.ctx.storage.sql.exec<{ total: number }>(`SELECT COALESCE(SUM(json_extract(data, '$.${field}')), 0) AS total FROM records WHERE kind = ? AND json_extract(data, '$.invoice_id') = ? ${extra}`, kind, invoiceId).one().total;
  }
  /** An invoice with what reduced it: reported payments (not reversed), credit notes and applied client credit. */
  private balance(invoice: Invoice) {
    const paid = this.sum("payment", "amount_minor", invoice.id, "AND json_extract(data, '$.reversed_on') IS NULL");
    const credited = this.sum("credit_note", "applied_minor", invoice.id) + this.sum("credit_application", "amount_minor", invoice.id);
    const closed = invoice.status === "cancelled" || invoice.status === "void";
    return { ...invoice, paid_minor: paid, ...(credited ? { credited_minor: credited } : {}), balance_minor: closed ? 0 : invoice.total_minor - paid - credited };
  }
  private events(invoiceId: string) {
    return this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM records WHERE kind = 'invoice_event' AND json_extract(data, '$.invoice_id') = ? ORDER BY sequence", invoiceId).toArray().map(row => JSON.parse(row.data) as InvoiceEvent);
  }
  /** The next number in a series, as the business numbers it (the invoice series, or credit notes with prefix CN- by default). */
  private nextNumber(series: "credit_note" | "estimate", preferences: Business["credit_note_preferences"]) {
    if (!this.ctx.storage.sql.exec("SELECT 1 FROM counters WHERE name = ?", series).toArray().length) this.bump(series, (preferences?.starting_number ?? 1) - 1);
    const number = this.ctx.storage.sql.exec<{ value: number }>("UPDATE counters SET value = value + 1 WHERE name = ? RETURNING value", series).one().value;
    return { number, display_number: `${preferences?.prefix ?? (series === "estimate" ? "EST-" : "CN-")}${String(number).padStart(preferences?.number_padding ?? 1, "0")}` };
  }
  /** A payment with what its invoice still owes, so the assistant never has to work the new balance out. */
  private withBalance(payment: Payment) {
    const { id, display_number, total_minor, paid_minor, balance_minor } = this.balance(this.get<Invoice>("invoice", payment.invoice_id));
    return { ...payment, invoice_after: { id, display_number, total_minor, paid_minor, balance_minor } };
  }
  /** Prices invoice lines from work items: checks each belongs to the client, reserves the amount and snapshots the item. */
  private reserveLines(clientId: string, lines: { item_id: string; amount_minor: number; discount?: Discount; tax?: Tax }[]) {
    if (new Set(lines.map(l => l.item_id)).size !== lines.length) fail("DUPLICATE_ITEM", "Combine allocations of the same item into one line.");
    return lines.map(line => {
      const item = this.get<Billable>("billable", line.item_id);
      if (item.client_id !== clientId) fail("CLIENT_MISMATCH", "All invoice lines must belong to the selected client.");
      const snapshot = structuredClone(item);
      this.allocation(item, line.amount_minor, 0);
      return { ...line, source_snapshot: snapshot };
    });
  }
  /** A project that can take new work: it exists, belongs to the client and is open. */
  private openProject(projectId: string | undefined, clientId: string) {
    if (!projectId) return;
    const project = this.get<Project>("project", projectId);
    if (project.client_id !== clientId) fail("CLIENT_MISMATCH", "This project belongs to another client.");
    if (project.status === "closed") fail("PROJECT_CLOSED", "This project is closed. Reopen it with project_close (closed false) first.");
  }
  /** Today where the business is (src/calendar.ts). */
  private all<T>(kind: string) { return this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM records WHERE kind = ? ORDER BY sequence", kind).toArray().map(row => JSON.parse(row.data) as T); }
  /** The day a moment was where the business is. */
  private dayOf(moment: string) { return dayIn(calendarOf(this.optional<Business>("business", "business")).time_zone, Date.parse(moment)); }
  private today() { return dayIn(calendarOf(this.optional<Business>("business", "business")).time_zone); }
  private check(invoice: Invoice) {
    const business = this.get<Business>("business", "business");
    const client = this.get<ClientRecord>("client", invoice.client_id);
    const blockers = taxBlockers(invoice, business, client), issued = issueDate(business);
    if (invoice.status !== "draft") blockers.push({ field: "status", message: "Only drafts can be issued.", next_tool: "invoice_get" });
    if (canonical(businessFacts(business)) !== canonical(invoice.business_snapshot) || canonical(client) !== canonical(invoice.client_snapshot)) blockers.push({ field: "snapshot", message: "Business or client details changed. Cancel and recreate the draft to review the current facts.", next_tool: "invoice_cancel_draft" });
    return { ready: blockers.length === 0, blockers, total_minor: invoice.total_minor, currency: invoice.currency, ...(invoice.status === "draft" ? { ...issued, ...dateNotice(invoice, issued.issue_date), ...termsNotice(invoice, issued.issue_date, this.optional<ClientProfile>("client_profile", profileId(invoice.client_id))?.terms?.payment_days) } : {}),
      notice: "Readiness validates recorded facts and arithmetic. It does not certify the legal tax treatment. Ask the user to approve the exact draft before issuing." };
  }
  private dispatch(operation: Operation, input: unknown, actor: Actor): unknown {
    switch (operation) {
      case "business_get": { const business = this.optional<Business>("business", "business"); return business ? withCalendar(business) : { setup_required: true, message: "Ask for the business name and currency, then call business_set. Tax setup is needed before issuing invoices." }; }
      case "business_set": {
        const { request_id, business_id, ...profile } = schemas.business_set.parse(input);
        if (!(Intl.supportedValuesOf("currency") as string[]).includes(profile.currency)) fail("INVALID_CURRENCY", "Use a supported ISO 4217 currency code.");
        const old = this.optional<Business>("business", "business");
        // Every record that holds an amount in minor units of the business currency locks it.
        if (old && old.currency !== profile.currency && this.ctx.storage.sql.exec("SELECT 1 FROM records WHERE kind IN ('billable','expense','invoice','payment','credit','credit_note','refund','deposit_request','estimate','recurring','service','client_rate','project') LIMIT 1").toArray().length)
          fail("CURRENCY_LOCKED", "The currency cannot change after financial records exist.");
        // Preferences merge with the stored ones; a series' starting number locks once any record in it has a number
        // (a void invoice keeps its number, so voiding never unlocks it). Before that, a new start resets the counter.
        const merge = <T extends object>(given: T | undefined, stored: T | undefined) => given ? { ...stored, ...given } as T : stored;
        const invoicePrefs = merge(profile.invoice_preferences, old?.invoice_preferences), creditPrefs = merge(profile.credit_note_preferences, old?.credit_note_preferences),
          estimatePrefs = merge(profile.estimate_preferences, old?.estimate_preferences);
        const restart = (series: "invoice" | "credit_note" | "estimate", given: number | undefined, stored: number | undefined, label: string) => {
          if (given === undefined || given === (stored ?? 1)) return;
          if (this.ctx.storage.sql.exec(`SELECT 1 FROM records WHERE kind = ? AND json_extract(data, '$.number') IS NOT NULL LIMIT 1`, series).toArray().length)
            fail("NUMBERING_LOCKED", `The ${label} starting number cannot change once a ${label} has a number. Numbers are never reused.`);
          if (series === "invoice") this.ctx.storage.sql.exec("UPDATE counters SET value = ? WHERE name = 'invoice'", given - 1);
          else this.ctx.storage.sql.exec("DELETE FROM counters WHERE name = ?", series);
        };
        restart("invoice", profile.invoice_preferences?.starting_number, old?.invoice_preferences?.starting_number, "invoice");
        restart("credit_note", profile.credit_note_preferences?.starting_number, old?.credit_note_preferences?.starting_number, "credit note");
        restart("estimate", profile.estimate_preferences?.starting_number, old?.estimate_preferences?.starting_number, "estimate");
        const { invoice_preferences: _i, credit_note_preferences: _c, estimate_preferences: _e, time_zone: given, ...rest } = profile;
        const zone = given ? zoneName(given) : old?.time_zone;
        const business: Business = { id: "business", ...rest, ...(zone ? { time_zone: zone } : {}), ...(invoicePrefs ? { invoice_preferences: invoicePrefs } : {}), ...(creditPrefs ? { credit_note_preferences: creditPrefs } : {}),
          ...(estimatePrefs ? { estimate_preferences: estimatePrefs } : {}), ...(old?.tax_profile ? { tax_profile: old.tax_profile } : {}) };
        this.put("business", business);
        if (!old) this.put("member", { id: `member:${actor.userId}`, ...{ user_id: actor.userId, role: "owner", status: "active" } });
        return withCalendar(business);
      }
      case "tax_profile_set": {
        const { profile } = schemas.tax_profile_set.parse(input);
        const business = this.get<Business>("business", "business");
        business.tax_profile = profile; this.put("business", business); return withCalendar(business);
      }
      case "team_list": { const p = schemas.team_list.parse(input); return this.list("member", p.limit, p.offset); }
      case "team_invite": {
        const p = schemas.team_invite.parse(input);
        if (!actor.inviteeId) fail("INVALID_IDENTITY", "Invitation recipient must be resolved by the server.");
        const old = this.optional<Member>("member", `member:${actor.inviteeId}`);
        if (old?.status === "active") fail("ALREADY_MEMBER", "This person is already a member. Use team_member_set to change their role.");
        const member: Member = { id: `member:${actor.inviteeId}`, user_id: actor.inviteeId, email: p.email, role: p.role, status: "invited", invitation_id: crypto.randomUUID(), expires_at: Date.now() + 7 * 86400000 };
        this.put("member", member); return member;
      }
      case "team_accept": {
        const p = schemas.team_accept.parse(input);
        const member = this.get<Member>("member", `member:${actor.userId}`);
        if (member.invitation_id !== p.invitation_id || member.status !== "invited" || (member.expires_at ?? 0) <= Date.now()) fail("INVITATION_INVALID", "This invitation is invalid or expired. Ask the owner to invite your verified email again.");
        member.status = "active"; delete member.expires_at; delete member.invitation_id; this.put("member", member); return member;
      }
      case "team_member_set": {
        const p = schemas.team_member_set.parse(input);
        const member = this.get<Member>("member", p.member_id);
        if (member.role === "owner") fail("OWNER_REQUIRED", "The owner cannot be removed or downgraded. Ownership transfer is not available.");
        if (p.role === "removed") member.status = "removed";
        else { if (member.status === "removed") fail("INVITATION_REQUIRED", "Send a new invitation before restoring access."); member.role = p.role; }
        this.put("member", member); return member;
      }
      case "clients_list": {
        const p = schemas.clients_list.parse(input);
        if (p.include_archived) return this.list("client", p.limit, p.offset);
        const rows = this.ctx.storage.sql.exec<{ data: string }>(`SELECT c.data FROM records c WHERE c.kind = 'client' AND NOT EXISTS (SELECT 1 FROM records p WHERE p.kind = 'client_profile'
          AND p.id = 'client-profile:' || c.id AND json_extract(p.data, '$.archived_at') IS NOT NULL) ORDER BY c.sequence LIMIT ? OFFSET ?`, p.limit + 1, p.offset).toArray();
        return { records: rows.slice(0, p.limit).map(row => JSON.parse(row.data)), next_offset: rows.length > p.limit ? p.offset + p.limit : null };
      }
      case "client_get": {
        const p = schemas.client_get.parse(input), client = this.get<ClientRecord>("client", p.client_id);
        const notes = this.ctx.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM records WHERE kind = 'client_note' AND json_extract(data, '$.client_id') = ?", client.id).one().n;
        return clientDetail(client, this.optional<ClientProfile>("client_profile", profileId(client.id)), this.ofClient<Contact>("contact", client.id), this.ofClient<ClientRate>("client_rate", client.id), notes, this.books());
      }
      case "client_archive": {
        const p = schemas.client_archive.parse(input); this.get<ClientRecord>("client", p.client_id);
        const profile = this.optional<ClientProfile>("client_profile", profileId(p.client_id)) ?? { id: profileId(p.client_id), client_id: p.client_id };
        if (p.archived) {
          const running = this.ctx.storage.sql.exec("SELECT 1 FROM records WHERE kind = 'timer' AND json_extract(data, '$.client_id') = ? AND json_extract(data, '$.state') = 'running'", p.client_id).toArray().length;
          if (running) fail("TIMER_RUNNING", "Stop or discard this client's running timer before archiving them.");
          profile.archived_at ??= new Date().toISOString();
        } else delete profile.archived_at;
        this.put("client_profile", profile);
        return { client_id: p.client_id, archived: !!profile.archived_at, archived_at: profile.archived_at ?? null };
      }
      case "client_terms_set": {
        const p = schemas.client_terms_set.parse(input); this.get<ClientRecord>("client", p.client_id);
        const profile = this.optional<ClientProfile>("client_profile", profileId(p.client_id)) ?? { id: profileId(p.client_id), client_id: p.client_id };
        profile.terms = { ...(p.payment_days !== undefined ? { payment_days: p.payment_days } : {}), ...(p.note ? { note: p.note } : {}) };
        this.put("client_profile", profile); return { client_id: p.client_id, terms: profile.terms };
      }
      case "client_contact_save": {
        const { request_id, business_id, contact_id, ...details } = schemas.client_contact_save.parse(input);
        this.get<ClientRecord>("client", details.client_id);
        const old = contact_id ? this.get<Contact>("contact", contact_id) : null;
        if (old && old.client_id !== details.client_id) fail("CLIENT_MISMATCH", "This contact belongs to another client.");
        const contact: Contact = { id: contact_id ?? crypto.randomUUID(), ...details };
        if (!contact.removed) delete contact.removed;
        this.put("contact", contact); return contact;
      }
      case "client_contacts_list": {
        const p = schemas.client_contacts_list.parse(input);
        const list = this.list("contact", p.limit, p.offset, { client_id: p.client_id });
        return { ...list, records: list.records.filter((c: Contact) => !c.removed) };
      }
      case "client_rate_set": {
        const p = schemas.client_rate_set.parse(input); this.get<ClientRecord>("client", p.client_id);
        const id = rateId(p.client_id, p.name);
        if (p.removed) {
          if (!this.optional("client_rate", id)) fail("NOT_FOUND", "This client has no rate with that name. Call client_rates_list.");
          this.ctx.storage.sql.exec("DELETE FROM records WHERE kind = 'client_rate' AND id = ?", id);
          return { id, client_id: p.client_id, name: p.name, removed: true };
        }
        const rate: ClientRate = { id, client_id: p.client_id, name: p.name, rate_minor: p.rate_minor, unit: p.unit, currency: this.get<Business>("business", "business").currency };
        this.put("client_rate", rate); return rate;
      }
      case "client_rates_list": { const p = schemas.client_rates_list.parse(input); return this.list("client_rate", p.limit, p.offset, { client_id: p.client_id }); }
      case "client_notes_add": {
        const p = schemas.client_notes_add.parse(input); this.get<ClientRecord>("client", p.client_id);
        const note: ClientNote = { id: crypto.randomUUID(), client_id: p.client_id, text: p.text, added_at: new Date().toISOString(), added_by: `member:${actor.userId}` };
        this.put("client_note", note); return note;
      }
      case "client_notes_list": {
        const p = schemas.client_notes_list.parse(input); this.get<ClientRecord>("client", p.client_id);
        const rows = this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM records WHERE kind = 'client_note' AND json_extract(data, '$.client_id') = ? ORDER BY sequence DESC LIMIT ? OFFSET ?", p.client_id, p.limit + 1, p.offset).toArray();
        return { records: rows.slice(0, p.limit).map(row => JSON.parse(row.data)), next_offset: rows.length > p.limit ? p.offset + p.limit : null };
      }
      case "client_save": {
        this.get<Business>("business", "business");
        const { request_id, business_id, client_id, ...details } = schemas.client_save.parse(input);
        if (client_id) this.get<ClientRecord>("client", client_id);
        const client = { id: client_id ?? crypto.randomUUID(), ...details }; this.put("client", client); return client;
      }
      case "billable_record": {
        const { request_id, business_id, item_id, ...details } = schemas.billable_record.parse(input);
        const existing = item_id ? this.get<Billable>("billable", item_id) : null;
        this.activeClient(details.client_id);
        this.openProject(details.project_id, details.client_id);
        if (existing?.expense_id) fail("LINKED_EXPENSE", "Edit this item through expense_record with its expense_id so expense cost and billable price stay consistent.");
        // Work recorded from a timer keeps its link when corrected.
        const saved = this.saveBillable({ ...details, ...(existing?.timer_id ? { timer_id: existing.timer_id } : {}) }, item_id);
        return { ...saved, ...this.workNotices(saved, !existing) };
      }
      case "timer_start": {
        const p = schemas.timer_start.parse(input);
        this.get<Business>("business", "business");
        this.activeClient(p.client_id);
        this.openProject(p.project_id, p.client_id);
        const now = Date.now(), started = p.started_at ? reportedTime(p.started_at, now) : now;
        const timer: Timer = { id: crypto.randomUUID(), client_id: p.client_id, description: p.description, ...(p.project_id ? { project_id: p.project_id } : {}), started_by: `member:${actor.userId}`, state: "running",
          started_at: new Date(started).toISOString(), clock_started_at: new Date(now).toISOString(), start_reported: !!p.started_at };
        this.put("timer", timer);
        return this.timerView(timer, now);
      }
      case "timer_stop": {
        const p = schemas.timer_stop.parse(input);
        const timer = this.get<Timer>("timer", p.timer_id);
        if (timer.started_by !== `member:${actor.userId}` && this.membership(actor.userId)?.role !== "owner") fail("FORBIDDEN", "Only the person who started this timer, or the business owner, can stop it.");
        if (timer.state === "recorded" || timer.state === "discarded") fail("TIMER_CLOSED", `This timer is already ${timer.state}.`, { billable_id: timer.billable_id ?? null });
        if (p.discard) {
          timer.state = "discarded"; this.put("timer", timer);
          return { timer, client_name: this.optional<ClientRecord>("client", timer.client_id)?.name ?? null, recorded: false };
        }
        if (timer.state === "running") {
          const now = Date.now(), stopped = p.stopped_at ? reportedTime(p.stopped_at, now) : now;
          if (stopped < Date.parse(timer.started_at)) fail("STOP_BEFORE_START", "The stop time is before the timer started. Check the reported time.");
          // Exact to the minute: the tracked time rounds to the nearest whole minute, stored as hours to six decimals.
          const minutes = (timer.earlier_minutes ?? 0) + Math.round((stopped - Date.parse(timer.started_at)) / 60_000);
          Object.assign(timer, { state: "stopped", stopped_at: new Date(stopped).toISOString(), clock_stopped_at: new Date(now).toISOString(),
            stop_reported: !!p.stopped_at, minutes, hours: hoursText(minutes) });
        }
        const warning = timer.minutes! > 12 * 60 ? "This timer ran for more than 12 hours. Confirm the time with the user before invoicing it." : undefined;
        if (p.rate_minor === undefined || timer.minutes === 0) {
          this.put("timer", timer);
          return { timer, client_name: this.optional<ClientRecord>("client", timer.client_id)?.name ?? null, recorded: false, ...(timer.minutes === 0 ? { message: "Less than a minute was tracked, so there is nothing to record." } : { message: "Stopped. Pass rate_minor to record this time as billable work." }), ...(warning ? { warning } : {}) };
        }
        this.activeClient(timer.client_id); this.openProject(timer.project_id, timer.client_id);
        const microHours = round(BigInt(timer.minutes!) * 1_000_000n, 60n);
        const billable = this.saveBillable({ client_id: timer.client_id, kind: "time", description: timer.description, quantity: timer.hours!, unit: "hours",
          rate_minor: p.rate_minor, amount_minor: round(BigInt(microHours) * BigInt(p.rate_minor), 1_000_000n), timer_id: timer.id, ...(this.dayOf(timer.started_at) !== this.today() ? { worked_on: this.dayOf(timer.started_at) } : {}), ...(timer.project_id ? { project_id: timer.project_id } : {}) });
        timer.state = "recorded"; timer.billable_id = billable.id; this.put("timer", timer);
        return { timer, client_name: this.optional<ClientRecord>("client", timer.client_id)?.name ?? null, recorded: true, billable, ...(warning ? { warning } : {}) };
      }
      case "timer_get": {
        const p = schemas.timer_get.parse(input);
        return this.timerView(this.get<Timer>("timer", p.timer_id), Date.now());
      }
      case "timer_update": {
        const p = schemas.timer_update.parse(input), now = Date.now();
        const timer = this.get<Timer>("timer", p.timer_id);
        if (timer.started_by !== `member:${actor.userId}` && this.membership(actor.userId)?.role !== "owner") fail("FORBIDDEN", "Only the person who started this timer, or the business owner, can change it.");
        if (timer.state === "recorded" || timer.state === "discarded") fail("TIMER_CLOSED", `This timer is already ${timer.state}. Correct recorded work with billable_record.`, { billable_id: timer.billable_id ?? null });
        if (p.stopped_at && timer.state !== "stopped") fail("TIMER_RUNNING", "Only a stopped timer has a stop time to correct. Use timer_stop to stop it.");
        if (p.client_id && p.client_id !== timer.client_id) {
          // A project belongs to one client, so moving the timer to another client takes it off the project.
          this.activeClient(p.client_id); timer.client_id = p.client_id; delete timer.project_id;
        }
        if (p.description) timer.description = p.description;
        if (p.started_at) { timer.started_at = new Date(reportedTime(p.started_at, now)).toISOString(); timer.start_reported = true; }
        if (p.stopped_at) { timer.stopped_at = new Date(reportedTime(p.stopped_at, now)).toISOString(); timer.stop_reported = true; }
        if (timer.state === "stopped") {
          const stopped = Date.parse(timer.stopped_at!);
          if (stopped < Date.parse(timer.started_at)) fail("STOP_BEFORE_START", "The stop time is before the timer started. Check the reported time.");
          timer.minutes = (timer.earlier_minutes ?? 0) + Math.round((stopped - Date.parse(timer.started_at)) / 60_000); timer.hours = hoursText(timer.minutes);
        }
        this.put("timer", timer);
        return this.timerView(timer, now);
      }
      case "timer_resume": {
        const p = schemas.timer_resume.parse(input), now = Date.now();
        const earlier = this.get<Timer>("timer", p.timer_id);
        // Resuming never starts a second clock: a running timer is returned as it is, a paused (stopped) timer
        // carries on in place with its minutes so far, and a recorded or discarded timer is resumed once, as a new
        // timer, which later resumes of it return while that one is open.
        if (earlier.state === "running") return { ...this.timerView(earlier, now), message: "This timer is already running." };
        const next = earlier.resumed_as ? this.optional<Timer>("timer", earlier.resumed_as) : undefined;
        if (next && (next.state === "running" || next.state === "stopped")) return { ...this.timerView(next, now), resumed_from: earlier.id, message: "This work was already resumed on the timer shown." };
        this.activeClient(earlier.client_id); this.openProject(earlier.project_id, earlier.client_id);
        if (earlier.state === "stopped") {
          const { stopped_at: _s, clock_stopped_at: _c, stop_reported: _r, minutes, hours: _h, ...rest } = earlier;
          const resumed: Timer = { ...rest, state: "running", earlier_minutes: minutes ?? 0, started_at: new Date(now).toISOString(), clock_started_at: new Date(now).toISOString(), start_reported: false };
          this.put("timer", resumed);
          return this.timerView(resumed, now);
        }
        const timer: Timer = { id: crypto.randomUUID(), client_id: earlier.client_id, description: earlier.description, ...(earlier.project_id ? { project_id: earlier.project_id } : {}), started_by: `member:${actor.userId}`, state: "running",
          started_at: new Date(now).toISOString(), clock_started_at: new Date(now).toISOString(), start_reported: false };
        this.put("timer", timer); this.put("timer", { ...earlier, resumed_as: timer.id } as Timer);
        return { ...this.timerView(timer, now), resumed_from: earlier.id };
      }
      case "timers_list": {
        const p = schemas.timers_list.parse(input), now = Date.now();
        const page = this.list("timer", p.limit, p.offset, { state: p.state, client_id: p.client_id });
        return { ...page, records: (page.records as Timer[]).map(timer => withElapsed(timer, now)) };
      }
      case "receivables_summary": case "aging_report": case "client_statement": case "revenue_report": case "cash_report": case "expense_report":
      case "time_report": case "ai_usage_report": case "profitability_report": case "tax_report": case "dashboard_summary": case "records_search": {
        const p: { business_id?: string; from?: string; to?: string } = schemas[operation].parse(input), books = this.books(), reversed = backwards(p, books.today);
        if (reversed) fail("INVALID_DATES", reversed);
        const result = runReport(operation, p, books);
        if (result === null) fail("NOT_FOUND", "Client not found. Call clients_list for client IDs.");
        return result;
      }
      case "unbilled_summary": {
        const p = schemas.unbilled_summary.parse(input), business = this.get<Business>("business", "business");
        let query = "SELECT data FROM records WHERE kind = 'billable' AND (json_extract(data, '$.remaining_minor') > 0 OR json_extract(data, '$.reserved_minor') > 0)";
        const bindings: string[] = [];
        if (p.client_id) { query += " AND json_extract(data, '$.client_id') = ?"; bindings.push(p.client_id); }
        const items = this.ctx.storage.sql.exec<{ data: string }>(query + " ORDER BY sequence", ...bindings).toArray().map(row => JSON.parse(row.data) as Billable);
        const clients = this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM records WHERE kind = 'client'").toArray().map(row => JSON.parse(row.data) as ClientRecord);
        const mine = <T extends { client_id: string }>(list: T[]) => list.filter(x => !p.client_id || x.client_id === p.client_id), books = this.books();
        return { ...summarizeUnbilled(items, clients, business.currency), ...notInTheSum(mine(books.timers), mine(this.all<Project>("project")), books.billables, clients, moment => this.dayOf(moment)) };
      }
      case "billables_list": { const { limit, offset, client_id, state } = schemas.billables_list.parse(input); return this.list("billable", limit, offset, { client_id, state }); }
      case "expense_record": {
        const { request_id, business_id, expense_id, ...p } = schemas.expense_record.parse(input);
        const business = this.get<Business>("business", "business");
        const old = expense_id ? this.get<Expense>("expense", expense_id) : null;
        if (p.client_id) { if (p.billable_amount_minor !== undefined && p.billable_amount_minor > 0) this.activeClient(p.client_id); else this.get<ClientRecord>("client", p.client_id); }
        if (p.billable_amount_minor !== undefined && !p.client_id) fail("CLIENT_REQUIRED", "A billable expense requires a client.");
        if (old?.billable_id && p.billable_amount_minor === undefined) fail("BILLABLE_AMOUNT_REQUIRED", "This expense has a linked billable. Include its billable amount, or zero to stop billing an unreserved item.");
        if (p.unpaid && p.paid_on) fail("PAID_AND_UNPAID", "An expense is either paid or unpaid. Give paid_on, or unpaid true, not both.");
        const id = expense_id ?? crypto.randomUUID();
        const billable = p.billable_amount_minor === undefined ? undefined : this.saveBillable({ client_id: p.client_id!, kind: "expense", description: p.description, amount_minor: p.billable_amount_minor, cost_minor: p.cost_minor, quantity: "1", unit: "expense", reference: p.reference, expense_id: id }, old?.billable_id);
        const expense: Expense = { id, ...keepPaymentFacts(old, p), currency: business.currency, billable_id: billable?.id };
        const alike = old && vendorKey(old.vendor) === vendorKey(expense.vendor) ? [] : similarVendors(this.all<Expense>("expense").filter(e => e.id !== id).map(e => e.vendor), expense.vendor)[0] ?? [];
        this.put("expense", expense);
        const asks = payeeQuestions(business, expense, this.all<Expense>("expense"));
        return { ...expense, ...(asks ? { payee_facts_missing: asks } : {}), ...(alike.length ? { similar_vendors: alike, similar_vendors_notice: `Saved as ${expense.vendor}. Expenses are also recorded for ${alike.join(" and ")}. If that is the same vendor, save this expense again under that name (expense_id), or its yearly total and 1099 facts stay split.` } : {}) };
      }
      case "billable_get": return this.get<Billable>("billable", schemas.billable_get.parse(input).item_id);
      case "expense_get": {
        const expense = this.get<Expense>("expense", schemas.expense_get.parse(input).expense_id);
        return { ...expense, billable: expense.billable_id ? this.optional<Billable>("billable", expense.billable_id) : null };
      }
      case "billable_delete": {
        const p = schemas.billable_delete.parse(input), item = this.get<Billable>("billable", p.item_id);
        if (p.remainder) {
          if (item.invoiced_minor === 0) fail("NOT_INVOICED", "Nothing of this item is invoiced yet. Correct it with billable_record, or delete it without remainder.");
          if (item.reserved_minor > 0) fail("ITEM_LOCKED", "A draft holds part of this item. Cancel or change that draft first.");
          if (item.remaining_minor === 0) fail("NOTHING_LEFT", "This item is fully invoiced; there is no remainder to drop.");
          const dropped = item.remaining_minor;
          item.amount_minor -= dropped; item.dropped_minor = (item.dropped_minor ?? 0) + dropped;
          this.allocation(item, 0, 0);
          return { item, dropped_minor: dropped };
        }
        if (item.expense_id) fail("LINKED_EXPENSE", "This item bills back an expense. Delete it with expense_delete, or stop billing it with expense_record and billable_amount_minor 0.");
        if (item.reserved_minor > 0 || item.invoiced_minor > 0) fail("ITEM_LOCKED", "A draft or invoice holds this item. Cancel the draft first; invoiced work cannot be deleted.");
        let timer: Timer | null = null;
        if (item.timer_id && (timer = this.optional<Timer>("timer", item.timer_id))) { timer.state = "discarded"; delete timer.billable_id; this.put("timer", timer); }
        this.ctx.storage.sql.exec("DELETE FROM records WHERE kind = 'billable' AND id = ?", item.id);
        return { deleted: item, ...(timer ? { timer_discarded: timer.id } : {}) };
      }
      case "expense_delete": {
        const expense = this.get<Expense>("expense", schemas.expense_delete.parse(input).expense_id);
        const item = expense.billable_id ? this.optional<Billable>("billable", expense.billable_id) : null;
        if (item && (item.reserved_minor > 0 || item.invoiced_minor > 0)) fail("ITEM_LOCKED", "A draft or invoice holds this expense's billable item. Cancel the draft first; invoiced expenses cannot be deleted.");
        if (item) this.ctx.storage.sql.exec("DELETE FROM records WHERE kind = 'billable' AND id = ?", item.id);
        this.ctx.storage.sql.exec("DELETE FROM records WHERE kind = 'expense' AND id = ?", expense.id);
        return { deleted: expense, ...(item ? { billable_deleted: item.id } : {}) };
      }
      case "expense_categories_list": return expenseCategories(this.books().expenses);
      case "tax_rate_save": {
        const { request_id, business_id, tax_rate_id, ...p } = schemas.tax_rate_save.parse(input);
        if (tax_rate_id) this.get("tax_rate", tax_rate_id);
        if ((p.tax.treatment === "taxable") !== (p.tax.components.length > 0)) fail("TAX_COMPONENTS_INVALID", "Taxable treatments need components; other treatments must have none.");
        const rate = { id: tax_rate_id ?? crypto.randomUUID(), ...p }; this.put("tax_rate", rate); return rate;
      }
      case "tax_rates_list": { const p = schemas.tax_rates_list.parse(input); return this.list("tax_rate", p.limit, p.offset); }
      case "record_history": {
        const p = schemas.record_history.parse(input);
        const rows = this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM records WHERE kind = 'audit' AND instr(data, ?) > 0 ORDER BY sequence DESC LIMIT ? OFFSET ?", JSON.stringify(p.record_id), p.limit + 1, p.offset).toArray();
        return { record_id: p.record_id, records: rows.slice(0, p.limit).map(row => JSON.parse(row.data)), next_offset: rows.length > p.limit ? p.offset + p.limit : null };
      }
      case "import_preview": { const p = schemas.import_preview.parse(input); return this.checkImportRules(checkImport(p.kind, p.rows, this.books())); }
      case "import_commit": {
        const p = schemas.import_commit.parse(input);
        const check = this.checkImportRules(checkImport(p.kind, p.rows, this.books()));
        const saved: { row: number; id: string }[] = [];
        for (const row of check.rows) {
          if (row.status === "invalid" || (row.status === "duplicate" && p.skip_duplicates)) continue;
          // Each row saves on its own: a row that still breaks a rule is reported, and the others are kept.
          try {
            const record = this.ctx.storage.transactionSync(() => this.dispatch(importOperation[p.kind], { ...row.data, request_id: `import-${p.request_id}-${row.row}` }, actor)) as { id: string };
            saved.push({ row: row.row, id: record.id });
          } catch (e) {
            if (!(e instanceof DomainError)) throw e;
            Object.assign(row, { status: "invalid", errors: [e.message] });
          }
        }
        return { kind: p.kind, saved, skipped: check.rows.filter(r => r.status === "duplicate" && p.skip_duplicates).map(r => ({ row: r.row, duplicate_of: r.duplicate_of })),
          invalid: check.rows.filter(r => r.status === "invalid").map(r => ({ row: r.row, errors: r.errors })) };
      }
      case "expenses_list": { const p = schemas.expenses_list.parse(input); return this.list("expense", p.limit, p.offset, { client_id: p.client_id }, { days: ["incurred_on", p.from, p.to], flag: ["unpaid", p.unpaid] }); }
      case "invoice_draft": {
        const p = schemas.invoice_draft.parse(input);
        const business = this.get<Business>("business", "business");
        const client = this.activeClient(p.client_id);
        const lines = this.reserveLines(p.client_id, p.lines);
        const invoice: Invoice = { id: crypto.randomUUID(), client_id: p.client_id, status: "draft", currency: business.currency,
          ...calculate(lines, p.discount), discount: p.discount, supply_date: p.supply_date, due_date: p.due_date, note: p.note ?? business.invoice_preferences?.default_note,
          business_snapshot: businessFacts(business), client_snapshot: client };
        this.put("invoice", invoice); return { ...this.balance(invoice), readiness: this.check(invoice), before_issue: SHOW_DRAFT };
      }
      case "invoice_get": {
        const invoice = this.get<Invoice>("invoice", schemas.invoice_get.parse(input).invoice_id), events = this.events(invoice.id);
        return { ...this.balance(invoice), ...(events.length ? { events } : {}) };
      }
      case "invoice_update_draft": {
        const p = schemas.invoice_update_draft.parse(input), invoice = this.get<Invoice>("invoice", p.invoice_id);
        if (invoice.status !== "draft") fail("DRAFT_REQUIRED", "Only drafts can change. Issued invoices are corrected with a credit note or, with no payments, voided.");
        const business = this.get<Business>("business", "business"), client = this.activeClient(invoice.client_id);
        let lines: Parameters<typeof calculate>[0] = invoice.lines;
        if (p.lines) {
          for (const line of invoice.lines) this.allocation(this.get<Billable>("billable", line.item_id), -line.amount_minor, 0);
          lines = this.reserveLines(invoice.client_id, p.lines);
        }
        const discount = p.discount === null ? undefined : p.discount ?? invoice.discount;
        const updated: Invoice = { ...invoice, ...calculate(lines, discount), discount, supply_date: p.supply_date ?? invoice.supply_date, due_date: p.due_date ?? invoice.due_date,
          note: p.note === null ? undefined : p.note ?? invoice.note, business_snapshot: businessFacts(business), client_snapshot: client };
        if (!updated.discount) delete updated.discount;
        if (!updated.note) delete updated.note;
        this.put("invoice", updated); return { ...this.balance(updated), readiness: this.check(updated), before_issue: SHOW_DRAFT };
      }
      case "invoice_duplicate": {
        const p = schemas.invoice_duplicate.parse(input), source = this.get<Invoice>("invoice", p.invoice_id);
        if (source.status === "draft") fail("ISSUED_REQUIRED", "Duplicate an issued, void or cancelled invoice. Change a draft with invoice_update_draft.");
        const business = this.get<Business>("business", "business"), client = this.activeClient(source.client_id);
        // A cancelled draft or a void invoice released its work: reuse those items where they are still free, so the
        // work is not billed twice. An issued invoice is repeat billing, so its lines become new work items.
        const released = source.status === "cancelled" || source.status === "void";
        const items = source.lines.map(line => {
          const s = line.source_snapshot, whole = line.amount_minor === s.amount_minor;
          const original = released ? this.optional<Billable>("billable", line.item_id) : null;
          if (original && original.remaining_minor >= line.amount_minor) return { line, item: original };
          return { line, item: this.saveBillable({ client_id: source.client_id, kind: s.kind, description: s.description, quantity: whole ? s.quantity : "1", unit: whole ? s.unit : "item",
            amount_minor: line.amount_minor, ...(whole && s.rate_minor !== undefined ? { rate_minor: s.rate_minor } : {}), ...(s.cost_minor !== undefined && whole ? { cost_minor: s.cost_minor } : {}),
            ...(s.measurement ? { measurement: s.measurement } : {}), ...(s.project_id ? { project_id: s.project_id } : {}), ...(s.reference ? { reference: s.reference } : {}) }) };
        });
        const lines = this.reserveLines(source.client_id, items.map(({ line, item }) => ({ item_id: item.id, amount_minor: line.amount_minor, ...(line.discount ? { discount: line.discount } : {}), ...(line.tax ? { tax: line.tax } : {}) })));
        const invoice: Invoice = { id: crypto.randomUUID(), client_id: source.client_id, status: "draft", currency: business.currency, ...calculate(lines, source.discount),
          ...(source.discount ? { discount: source.discount } : {}), supply_date: p.supply_date, due_date: p.due_date, ...(source.note ? { note: source.note } : {}),
          duplicated_from: source.id, business_snapshot: businessFacts(business), client_snapshot: client };
        this.put("invoice", invoice); return { ...this.balance(invoice), readiness: this.check(invoice), before_issue: SHOW_DRAFT };
      }
      case "invoice_void": {
        const p = schemas.invoice_void.parse(input), invoice = this.get<Invoice>("invoice", p.invoice_id);
        if (invoice.status !== "issued") fail("ISSUED_REQUIRED", "Only issued invoices can be voided. Cancel a draft with invoice_cancel_draft.");
        const b = this.balance(invoice);
        if (b.paid_minor > 0 || (b.credited_minor ?? 0) > 0 || this.sum("credit_note", "amount_minor", invoice.id) > 0)
          fail("INVOICE_SETTLED", "This invoice has payments, credit or credit notes. Issue a credit note instead, or reverse the payments first.");
        for (const line of invoice.lines) this.allocation(this.get<Billable>("billable", line.item_id), 0, -line.amount_minor);
        invoice.status = "void"; invoice.voided_at = new Date().toISOString(); invoice.voided_on = this.today(); invoice.void_reason = p.reason;
        this.put("invoice", invoice); return this.balance(invoice);
      }
      case "credit_note_issue": {
        const p = schemas.credit_note_issue.parse(input), invoice = this.get<Invoice>("invoice", p.invoice_id);
        if (invoice.status !== "issued") fail("ISSUED_REQUIRED", "Credit notes are issued against issued invoices.");
        if (p.expected_amount_minor !== p.amount_minor) fail("TOTAL_CHANGED", "Ask the user to approve the exact credit note amount.");
        const earlier = this.sum("credit_note", "amount_minor", invoice.id);
        if (p.amount_minor > invoice.total_minor - earlier) fail("CREDIT_TOO_LARGE", "Credit notes cannot add up to more than the invoice total.", { creditable_minor: invoice.total_minor - earlier });
        const business = this.get<Business>("business", "business");
        const applied = Math.min(p.amount_minor, Math.max(0, this.balance(invoice).balance_minor));
        // Tax is rounded on the running total of credit notes, less the tax already credited, so several small notes never credit more tax than the invoice had.
        const taxCredited = this.sum("credit_note", "tax_minor", invoice.id);
        const tax = invoice.total_minor ? round(BigInt(earlier + p.amount_minor) * BigInt(invoice.tax_minor), BigInt(invoice.total_minor)) - taxCredited : 0;
        const note: CreditNote = { id: crypto.randomUUID(), invoice_id: invoice.id, client_id: invoice.client_id, ...this.nextNumber("credit_note", business.credit_note_preferences),
          currency: invoice.currency, amount_minor: p.amount_minor, net_minor: p.amount_minor - tax, tax_minor: tax, reason: p.reason, issued_at: new Date().toISOString(), issued_on: this.today(),
          applied_minor: applied, invoice_display_number: invoice.display_number, business_snapshot: businessFacts(business), client_snapshot: invoice.client_snapshot };
        if (p.amount_minor > applied) {
          const credit: Credit = { id: crypto.randomUUID(), client_id: invoice.client_id, currency: invoice.currency, amount_minor: p.amount_minor - applied, source: "credit_note",
            received_on: note.issued_on!, reference: note.display_number, credit_note_id: note.id, applied_minor: 0, refunded_minor: 0, remaining_minor: p.amount_minor - applied };
          this.put("credit", credit); note.credit_id = credit.id;
          this.ctx.storage.sql.exec("INSERT OR IGNORE INTO payment_references(reference, payment_id) VALUES (?, ?)", credit.reference, credit.id);
        }
        this.put("credit_note", note); return { ...note, invoice: this.balance(invoice) };
      }
      case "credit_notes_list": {
        const p = schemas.credit_notes_list.parse(input); return this.list("credit_note", p.limit, p.offset, { client_id: p.client_id, invoice_id: p.invoice_id });
      }
      case "credit_note_get": {
        const note = this.get<CreditNote>("credit_note", schemas.credit_note_get.parse(input).credit_note_id);
        return { ...note, invoice: this.balance(this.get<Invoice>("invoice", note.invoice_id)) };
      }
      case "invoice_mark_sent": case "invoice_reminder_record": {
        const p = operation === "invoice_mark_sent" ? schemas.invoice_mark_sent.parse(input) : schemas.invoice_reminder_record.parse(input);
        const invoice = this.get<Invoice>("invoice", p.invoice_id);
        if (invoice.status !== "issued") fail("ISSUED_REQUIRED", "Only issued invoices are sent or reminded.");
        if (operation === "invoice_reminder_record" && this.balance(invoice).balance_minor <= 0) fail("INVOICE_PAID", "This invoice has nothing left to pay.");
        const event: InvoiceEvent = { id: crypto.randomUUID(), invoice_id: invoice.id, kind: operation === "invoice_mark_sent" ? "sent" : "reminder", on: p.sent_on, method: p.method,
          ...("to" in p && p.to ? { to: p.to } : {}), ...("note" in p && p.note ? { note: p.note } : {}) };
        this.put("invoice_event", event); return { ...event, events: this.events(invoice.id) };
      }
      case "late_fee_add": {
        const p = schemas.late_fee_add.parse(input), invoice = this.get<Invoice>("invoice", p.invoice_id);
        if (invoice.status !== "issued" || this.balance(invoice).balance_minor <= 0 || invoice.due_date >= this.today()) fail("NOT_OVERDUE", "Late fees apply only to issued invoices that are past due with a balance.");
        this.activeClient(invoice.client_id);
        return this.saveBillable({ client_id: invoice.client_id, kind: "fee", description: p.description ?? `Late fee for invoice ${invoice.display_number}`, quantity: "1", unit: "fee",
          amount_minor: p.amount_minor, reference: invoice.display_number });
      }
      case "invoice_document": {
        const invoice = this.balance(this.get<Invoice>("invoice", schemas.invoice_document.parse(input).invoice_id));
        const name = invoice.display_number ? `invoice-${invoice.display_number}` : `draft-invoice-${invoice.id.slice(0, 8)}`;
        return { invoice_id: invoice.id, display_number: invoice.display_number ?? null, status: invoice.status, filename: `${name.replace(/[^A-Za-z0-9_-]/g, "-")}.html`, media_type: "text/html",
          html: invoiceDocument(VERSION, { ok: true, data: invoice }) };
      }
      case "invoice_check": return this.check(this.get<Invoice>("invoice", schemas.invoice_check.parse(input).invoice_id));
      case "invoices_list": {
        const p = schemas.invoices_list.parse(input); const list = this.list("invoice", p.limit, p.offset, { status: p.status, client_id: p.client_id }, { days: ["issued_on", p.from, p.to, "issued_at"] });
        return { ...list, records: list.records.map(i => this.balance(i)) };
      }
      case "invoice_issue": {
        const p = schemas.invoice_issue.parse(input); const invoice = this.get<Invoice>("invoice", p.invoice_id);
        // Issuing twice (a retry with a new request_id, or two calls at once) says plainly that it is already issued.
        if (invoice.status === "issued") fail("DRAFT_REQUIRED", `This invoice is already issued as ${invoice.display_number}. Read it with invoice_get; do not issue it again.`, { invoice_id: invoice.id, display_number: invoice.display_number });
        const readiness = this.check(invoice);
        if (!readiness.ready) fail("INVOICE_NOT_READY", "Resolve the missing facts before issuing this invoice.", readiness);
        if (p.expected_total_minor !== invoice.total_minor) fail("TOTAL_CHANGED", "Read the invoice and ask the user to approve its exact recorded total.");
        this.meterIssued();
        for (const line of invoice.lines) this.allocation(this.get<Billable>("billable", line.item_id), -line.amount_minor, line.amount_minor);
        invoice.number = this.ctx.storage.sql.exec<{ value: number }>("UPDATE counters SET value = value + 1 WHERE name = 'invoice' RETURNING value").one().value;
        const preferences = invoice.business_snapshot.invoice_preferences;
        invoice.display_number = `${preferences?.prefix ?? ""}${String(invoice.number).padStart(preferences?.number_padding ?? 1, "0")}`;
        invoice.status = "issued"; invoice.issued_at = new Date().toISOString(); invoice.issued_on = this.today(); this.put("invoice", invoice);
        this.tracked.issued = { currency: invoice.currency, total_minor: invoice.total_minor };
        return this.balance(invoice);
      }
      case "invoice_cancel_draft": {
        const p = schemas.invoice_cancel_draft.parse(input); const invoice = this.get<Invoice>("invoice", p.invoice_id);
        if (invoice.status !== "draft") fail("DRAFT_REQUIRED", "Only unissued drafts can be cancelled. Correct an issued invoice with a credit note, or void it while it has no payments.");
        for (const line of invoice.lines) this.allocation(this.get<Billable>("billable", line.item_id), -line.amount_minor, 0);
        invoice.status = "cancelled"; invoice.cancelled_reason = p.reason; this.put("invoice", invoice); return this.balance(invoice);
      }
      case "payment_record": {
        const { request_id, business_id, ...p } = schemas.payment_record.parse(input);
        const old = this.ctx.storage.sql.exec<{ payment_id: string }>("SELECT payment_id FROM payment_references WHERE reference = ?", p.reference).toArray()[0];
        if (old) {
          const payment = this.optional<Payment>("payment", old.payment_id);
          if (!payment || payment.invoice_id !== p.invoice_id || payment.amount_minor !== p.amount_minor || payment.received_on !== p.received_on) fail("PAYMENT_REFERENCE_CONFLICT", "This payment reference already describes a different payment.");
          if (payment.reversed_on) fail("PAYMENT_REVERSED", `The payment with this reference was reversed on ${payment.reversed_on}. If the client paid again, record it with the new reference from the bank.`);
          return this.withBalance(payment);
        }
        const invoice = this.get<Invoice>("invoice", p.invoice_id);
        if (invoice.status !== "issued") fail("ISSUED_REQUIRED", "Payments can only be recorded against issued invoices.");
        if (p.amount_minor > this.balance(invoice).balance_minor) fail("OVERPAYMENT", "This payment exceeds the outstanding balance. Record the rest as client credit with credit_record.");
        const payment: Payment = { id: crypto.randomUUID(), ...p, currency: invoice.currency };
        this.put("payment", payment); this.ctx.storage.sql.exec("INSERT INTO payment_references(reference, payment_id) VALUES (?, ?)", p.reference, payment.id); return this.withBalance(payment);
      }
      case "project_save": {
        const { request_id, business_id, project_id, ...p } = schemas.project_save.parse(input);
        const old = project_id ? this.get<Project>("project", project_id) : null;
        this.activeClient(p.client_id);
        if (old && old.client_id !== p.client_id) fail("CLIENT_MISMATCH", "A project stays with its client.");
        if (p.starts_on && p.ends_on && p.ends_on < p.starts_on) fail("DATES_INVALID", "The end date is before the start date.");
        const project: Project = { id: project_id ?? crypto.randomUUID(), ...p, currency: this.get<Business>("business", "business").currency, status: old?.status ?? "open", ...(old?.closed_at ? { closed_at: old.closed_at } : {}) };
        this.put("project", project); return project;
      }
      case "projects_list": { const p = schemas.projects_list.parse(input); return this.list("project", p.limit, p.offset, { client_id: p.client_id, status: p.status }); }
      case "project_get": {
        const project = this.get<Project>("project", schemas.project_get.parse(input).project_id), books = this.books();
        return projectDetail(project, books.billables, books.invoices, books.clients.find(c => c.id === project.client_id)?.name ?? null);
      }
      case "project_close": {
        const p = schemas.project_close.parse(input), project = this.get<Project>("project", p.project_id);
        if (p.closed) {
          if (this.ctx.storage.sql.exec("SELECT 1 FROM records WHERE kind = 'timer' AND json_extract(data, '$.project_id') = ? AND json_extract(data, '$.state') = 'running'", project.id).toArray().length)
            fail("TIMER_RUNNING", "Stop or discard the project's running timer before closing it.");
          project.status = "closed"; project.closed_at ??= new Date().toISOString();
        } else { project.status = "open"; delete project.closed_at; }
        this.put("project", project); return project;
      }
      case "service_save": {
        const { request_id, business_id, service_id, ...p } = schemas.service_save.parse(input);
        const old = service_id ? this.get<Service>("service", service_id) : null;
        const service: Service = { id: service_id ?? crypto.randomUUID(), ...p, currency: this.get<Business>("business", "business").currency, ...(old?.archived ? { archived: true } : {}) };
        this.put("service", service); return service;
      }
      case "services_list": {
        const p = schemas.services_list.parse(input);
        const rows = this.ctx.storage.sql.exec<{ data: string }>(`SELECT data FROM records WHERE kind = 'service' ${p.include_archived ? "" : "AND json_extract(data, '$.archived') IS NULL"} ORDER BY sequence LIMIT ? OFFSET ?`, p.limit + 1, p.offset).toArray();
        return { records: rows.slice(0, p.limit).map(row => JSON.parse(row.data)), next_offset: rows.length > p.limit ? p.offset + p.limit : null };
      }
      case "service_archive": {
        const p = schemas.service_archive.parse(input), service = this.get<Service>("service", p.service_id);
        if (p.archived) service.archived = true; else delete service.archived;
        this.put("service", service); return service;
      }
      case "estimate_draft": {
        const { request_id, business_id, ...p } = schemas.estimate_draft.parse(input);
        const business = this.get<Business>("business", "business"), client = this.activeClient(p.client_id);
        this.openProject(p.project_id, p.client_id);
        this.checkPricedLines(p.lines);
        const estimate: Estimate = { id: crypto.randomUUID(), client_id: p.client_id, ...(p.project_id ? { project_id: p.project_id } : {}), status: "draft", currency: business.currency,
          ...priceEstimate(p.lines, p.discount, business.currency), ...(p.discount ? { discount: p.discount } : {}), valid_until: p.valid_until, ...(p.note ? { note: p.note } : {}),
          business_snapshot: businessFacts(business), client_snapshot: client };
        this.put("estimate", estimate); return estimate;
      }
      case "estimate_get": return this.get<Estimate>("estimate", schemas.estimate_get.parse(input).estimate_id);
      case "estimates_list": { const p = schemas.estimates_list.parse(input); return this.list("estimate", p.limit, p.offset, { client_id: p.client_id, status: p.status }); }
      case "estimate_issue": {
        const p = schemas.estimate_issue.parse(input), estimate = this.get<Estimate>("estimate", p.estimate_id);
        if (estimate.status !== "draft") fail("DRAFT_REQUIRED", "Only draft estimates can be issued.");
        if (p.expected_total_minor !== estimate.total_minor) fail("TOTAL_CHANGED", "Read the estimate and ask the user to approve its exact total.");
        const business = this.get<Business>("business", "business");
        Object.assign(estimate, this.nextNumber("estimate", business.estimate_preferences), { status: "issued", issued_at: new Date().toISOString(), issued_on: this.today() });
        this.put("estimate", estimate); return estimate;
      }
      case "estimate_accept_record": {
        const p = schemas.estimate_accept_record.parse(input), estimate = this.get<Estimate>("estimate", p.estimate_id);
        if (estimate.status !== "issued") fail("ISSUED_REQUIRED", "Record a response only for an issued estimate that has none yet.");
        estimate.status = p.accepted ? "accepted" : "declined"; estimate.response = { accepted: p.accepted, on: p.on, ...(p.note ? { note: p.note } : {}) };
        this.put("estimate", estimate); return estimate;
      }
      case "estimate_to_invoice": {
        const p = schemas.estimate_to_invoice.parse(input), estimate = this.get<Estimate>("estimate", p.estimate_id);
        // An estimate whose draft was cancelled can become a draft again.
        const redo = estimate.status === "invoiced" && estimate.invoice_id && this.optional<Invoice>("invoice", estimate.invoice_id)?.status === "cancelled";
        if (estimate.status === "invoiced" && !redo) fail("ESTIMATE_INVOICED", "This estimate is already on an invoice. Cancel that draft first to draft it again.");
        if (estimate.status !== "accepted" && !redo) fail("ACCEPTANCE_REQUIRED", "Only an accepted estimate becomes an invoice. Record the client's acceptance first.");
        const business = this.get<Business>("business", "business"), client = this.activeClient(estimate.client_id);
        this.openProject(estimate.project_id, estimate.client_id);
        const items = estimate.lines.map(line => this.saveBillable({ client_id: estimate.client_id, kind: line.kind, description: line.description, quantity: line.quantity, unit: line.unit,
          amount_minor: line.amount_minor, ...(line.rate_minor !== undefined ? { rate_minor: line.rate_minor } : {}), ...(line.measurement ? { measurement: line.measurement } : {}), reference: estimate.display_number,
          ...(estimate.project_id ? { project_id: estimate.project_id } : {}) }));
        const lines = this.reserveLines(estimate.client_id, items.map((item, i) => ({ item_id: item.id, amount_minor: item.amount_minor,
          ...(estimate.lines[i].discount ? { discount: estimate.lines[i].discount } : {}), ...(estimate.lines[i].tax ? { tax: estimate.lines[i].tax } : {}) })));
        const invoice: Invoice = { id: crypto.randomUUID(), client_id: estimate.client_id, status: "draft", currency: business.currency, ...calculate(lines, estimate.discount),
          ...(estimate.discount ? { discount: estimate.discount } : {}), supply_date: p.supply_date, due_date: p.due_date, note: estimate.note ?? business.invoice_preferences?.default_note,
          business_snapshot: businessFacts(business), client_snapshot: client };
        if (!invoice.note) delete invoice.note;
        this.put("invoice", invoice);
        estimate.status = "invoiced"; estimate.invoice_id = invoice.id; this.put("estimate", estimate);
        return { estimate_id: estimate.id, invoice: { ...this.balance(invoice), readiness: this.check(invoice) } };
      }
      case "estimate_cancel": {
        const p = schemas.estimate_cancel.parse(input), estimate = this.get<Estimate>("estimate", p.estimate_id);
        if (!["draft", "issued"].includes(estimate.status)) fail("ESTIMATE_CLOSED", `This estimate is already ${estimate.status}.`);
        estimate.status = "cancelled"; estimate.cancelled_reason = p.reason; this.put("estimate", estimate); return estimate;
      }
      case "recurring_invoice_save": {
        const { request_id, business_id, recurring_id, ...p } = schemas.recurring_invoice_save.parse(input);
        const old = recurring_id ? this.get<Recurring>("recurring", recurring_id) : null;
        this.activeClient(p.client_id); this.openProject(p.project_id, p.client_id);
        if (old && old.client_id !== p.client_id) fail("CLIENT_MISMATCH", "A schedule stays with its client. End it and add a new one.");
        if (old?.status === "ended") fail("SCHEDULE_ENDED", "This schedule has ended. Add a new one with recurring_invoice_save.");
        if (p.ends_on && p.ends_on < p.next_date) fail("DATES_INVALID", "The end date is before the next date.");
        this.checkPricedLines(p.lines); priceEstimate(p.lines, p.discount, "XXX"); // checks tax components and amounts as a draft would
        const schedule: Recurring = { id: recurring_id ?? crypto.randomUUID(), ...p, currency: this.get<Business>("business", "business").currency, anchor_day: old && old.next_date === p.next_date ? old.anchor_day : Number(p.next_date.slice(8, 10)),
          status: old?.status ?? "active", drafts: old?.drafts ?? [] };
        if (old?.status === "paused" && old.last_error) schedule.status = "active";
        this.put("recurring", schedule); this.setRecurringAlarm(); return schedule;
      }
      case "recurring_invoices_list": { const p = schemas.recurring_invoices_list.parse(input); return this.list("recurring", p.limit, p.offset, { client_id: p.client_id, status: p.status }); }
      case "recurring_invoice_pause": {
        const p = schemas.recurring_invoice_pause.parse(input), schedule = this.get<Recurring>("recurring", p.recurring_id);
        if (schedule.status === "ended") fail("SCHEDULE_ENDED", "This schedule has ended. Add a new one with recurring_invoice_save.");
        schedule.status = p.action === "pause" ? "paused" : p.action === "end" ? "ended" : "active";
        if (p.action === "resume") delete schedule.last_error;
        this.put("recurring", schedule); this.setRecurringAlarm(); return schedule;
      }
      case "payment_get": return this.get<Payment>("payment", schemas.payment_get.parse(input).payment_id);
      case "payment_reverse": {
        const p = schemas.payment_reverse.parse(input), payment = this.get<Payment>("payment", p.payment_id);
        if (payment.reversed_on) fail("ALREADY_REVERSED", "This payment is already reversed.");
        payment.reversed_on = p.reversed_on; payment.reversal_reason = p.reason; this.put("payment", payment);
        return { ...payment, invoice: this.balance(this.get<Invoice>("invoice", payment.invoice_id)) };
      }
      case "credit_record": {
        const p = schemas.credit_record.parse(input); this.get<ClientRecord>("client", p.client_id);
        const old = this.ctx.storage.sql.exec<{ payment_id: string }>("SELECT payment_id FROM payment_references WHERE reference = ?", p.reference).toArray()[0];
        if (old) {
          const credit = this.optional<Credit>("credit", old.payment_id);
          if (!credit || credit.source === "credit_note" || credit.client_id !== p.client_id || credit.amount_minor !== p.amount_minor || credit.received_on !== p.received_on) fail("PAYMENT_REFERENCE_CONFLICT", "This payment reference already describes a different payment.");
          return credit;
        }
        let deposit: DepositRequest | null = null;
        if (p.deposit_request_id) {
          deposit = this.get<DepositRequest>("deposit_request", p.deposit_request_id);
          if (deposit.client_id !== p.client_id || deposit.status !== "requested") fail("DEPOSIT_INVALID", "That deposit request is for another client or no longer open.");
        }
        const credit: Credit = { id: crypto.randomUUID(), client_id: p.client_id, currency: this.get<Business>("business", "business").currency, amount_minor: p.amount_minor,
          source: deposit ? "deposit" : "payment", received_on: p.received_on, reference: p.reference, ...(p.note ? { note: p.note } : {}), ...(deposit ? { deposit_request_id: deposit.id } : {}),
          applied_minor: 0, refunded_minor: 0, remaining_minor: p.amount_minor };
        this.put("credit", credit); this.ctx.storage.sql.exec("INSERT INTO payment_references(reference, payment_id) VALUES (?, ?)", p.reference, credit.id);
        if (deposit) { deposit.status = "received"; deposit.credit_id = credit.id; this.put("deposit_request", deposit); }
        return credit;
      }
      case "credit_apply": {
        const p = schemas.credit_apply.parse(input), credit = this.get<Credit>("credit", p.credit_id), invoice = this.get<Invoice>("invoice", p.invoice_id);
        if (invoice.status !== "issued") fail("ISSUED_REQUIRED", "Credit applies to issued invoices.");
        if (invoice.client_id !== credit.client_id) fail("CLIENT_MISMATCH", "This credit belongs to another client.");
        if (p.amount_minor > credit.remaining_minor) fail("CREDIT_TOO_LARGE", "This is more than the credit has left.", { remaining_minor: credit.remaining_minor });
        if (p.amount_minor > this.balance(invoice).balance_minor) fail("OVERPAYMENT", "This is more than the invoice has left to pay.");
        credit.applied_minor += p.amount_minor; credit.remaining_minor -= p.amount_minor; this.put("credit", credit);
        const application: CreditApplication = { id: crypto.randomUUID(), credit_id: credit.id, invoice_id: invoice.id, client_id: credit.client_id, amount_minor: p.amount_minor, applied_on: p.applied_on };
        this.put("credit_application", application); return { ...application, credit, invoice: this.balance(invoice) };
      }
      case "credits_list": {
        const p = schemas.credits_list.parse(input);
        let query = "SELECT data FROM records WHERE kind = 'credit'"; const bindings: (string | number)[] = [];
        if (p.client_id) { query += " AND json_extract(data, '$.client_id') = ?"; bindings.push(p.client_id); }
        if (p.open_only) query += " AND json_extract(data, '$.remaining_minor') > 0";
        const rows = this.ctx.storage.sql.exec<{ data: string }>(query + " ORDER BY sequence LIMIT ? OFFSET ?", ...bindings, p.limit + 1, p.offset).toArray();
        const records = rows.slice(0, p.limit).map(row => JSON.parse(row.data) as Credit);
        return { records, remaining_minor: records.reduce((s, c) => s + c.remaining_minor, 0), next_offset: rows.length > p.limit ? p.offset + p.limit : null };
      }
      case "deposit_request_record": {
        const p = schemas.deposit_request_record.parse(input); this.activeClient(p.client_id);
        const request: DepositRequest = { id: crypto.randomUUID(), client_id: p.client_id, amount_minor: p.amount_minor, currency: this.get<Business>("business", "business").currency,
          requested_on: p.requested_on, ...(p.due_date ? { due_date: p.due_date } : {}), ...(p.note ? { note: p.note } : {}), status: "requested" };
        this.put("deposit_request", request); return request;
      }
      case "refund_record": {
        const p = schemas.refund_record.parse(input), credit = this.get<Credit>("credit", p.credit_id);
        if (p.amount_minor > credit.remaining_minor) fail("CREDIT_TOO_LARGE", "This is more than the credit has left.", { remaining_minor: credit.remaining_minor });
        credit.refunded_minor += p.amount_minor; credit.remaining_minor -= p.amount_minor; this.put("credit", credit);
        const refund: Refund = { id: crypto.randomUUID(), credit_id: credit.id, client_id: credit.client_id, amount_minor: p.amount_minor, refunded_on: p.refunded_on, reference: p.reference };
        this.put("refund", refund); return { ...refund, credit };
      }
      case "payments_list": { const p = schemas.payments_list.parse(input); return this.list("payment", p.limit, p.offset, { invoice_id: p.invoice_id }, { days: ["received_on", p.from, p.to] }); }
      case "records_export": { const p = schemas.records_export.parse(input); return { format: "otis-records-v1", kind: p.kind, ...this.list(p.kind, p.limit, p.offset) }; }
      default: fail("NOT_AVAILABLE", "This operation is handled by the MCP service.");
    }
  }
}

/** A time the user reported: not in the future (one minute of clock skew allowed) and no more than 7 days ago. */
function reportedTime(value: string, now: number): number {
  const time = Date.parse(value);
  if (time > now + 60_000) fail("TIME_IN_FUTURE", "A reported time cannot be in the future.");
  if (time < now - 7 * 86_400_000) fail("TIME_TOO_OLD", "A reported time must be within the last 7 days. Record older work with billable_record.");
  return time;
}
/** Whole minutes as hours to six decimals, without trailing zeros: 90 → "1.5", 83 → "1.383333". */
function hoursText(minutes: number): string {
  const micro = String(round(BigInt(minutes) * 1_000_000n, 60n)).padStart(7, "0");
  const whole = micro.slice(0, -6), fraction = micro.slice(-6).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
/** A running timer also reports how long it has been running. */
function withElapsed(timer: Timer, now: number): Timer & { elapsed_minutes?: number } {
  return timer.state === "running" ? { ...timer, elapsed_minutes: (timer.earlier_minutes ?? 0) + Math.max(0, Math.round((now - Date.parse(timer.started_at)) / 60_000)) } : timer;
}

/** A work date may be any past day, but not a future one (a day of slack covers time zones ahead of UTC). */
function checkWorkedOn(workedOn: string | undefined) {
  if (workedOn && workedOn > new Date(Date.now() + 864e5).toISOString().slice(0, 10)) fail("INVALID_INPUT", "worked_on cannot be in the future. Record work on or after the day it is done.");
}
