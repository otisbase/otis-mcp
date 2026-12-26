import { z } from "zod";
import { zoneName } from "./calendar";

const text = z.string().trim().min(1).max(2000);
const id = z.string().min(1).max(128);
export const money = z.number().int().min(0).max(1_000_000_000_000);
const requestId = z.string().min(8).max(128).describe("Stable ID for this action; reuse only for identical retries.");
const context = { business_id: id.optional().describe("Omit for your own business; use businesses_list for shared business IDs.") };
const write = { ...context, request_id: requestId };
const page = { limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).default(0) };
const country = z.string().regex(/^[A-Z]{2}$/);
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const value = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(value.getTime()) && value.toISOString().startsWith(s);
}, "Use a valid calendar date in YYYY-MM-DD format.");
/** A moment with its UTC offset, such as 2026-10-23T09:00:00+03:00. */
const instant = z.iso.datetime({ offset: true });
export const discountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), amount_minor: money }),
  z.object({ kind: z.literal("percent"), rate_ppm: z.number().int().min(0).max(1_000_000) })
]);
export const taxSchema = z.object({
  treatment: z.enum(["taxable", "zero_rated", "exempt", "out_of_scope", "reverse_charge", "not_registered"]),
  jurisdiction: text, reason: text, service_category: text,
  evidence: z.array(text).max(10).default([]),
  mode: z.enum(["exclusive", "inclusive"]).default("exclusive"),
  components: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    rate_ppm: z.number().int().min(1).max(1_000_000).describe("Parts per million: 20% = 200000; 8.875% = 88750."),
    taxable_fraction_ppm: z.number().int().min(1).max(1_000_000).default(1_000_000)
  })).max(5).default([])
});
export const taxProfileSchema = z.object({
  country, region: text.optional(),
  registration_status: z.enum(["registered", "not_registered", "unknown"]),
  registrations: z.array(z.object({ jurisdiction: text, number: text, effective_from: date })).max(20).default([]),
  reviewed_on: date, notes: text
});
export const invoicePreferencesSchema = z.object({
  // No defaults: business_set merges what is given with what is stored, so an omitted field keeps its value.
  prefix: z.string().regex(/^[A-Za-z0-9_-]{0,24}$/).optional(),
  number_padding: z.number().int().min(1).max(12).optional(),
  starting_number: z.number().int().min(1).max(999999999).optional(),
  default_note: text.optional(), payment_instructions: text.optional()
});
/** Lines priced by the assistant, for estimates and recurring invoices. */
const pricedLines = z.array(z.object({ description: z.string().trim().min(1).max(2000), kind: z.enum(["time", "expense", "ai_usage", "fee"]).default("time"),
  quantity: z.string().regex(/^\d{1,9}(?:\.\d{1,6})?$/).refine((s) => Number(s) > 0), unit: z.string().min(1).max(40),
  rate_minor: money.optional(), amount_minor: money.refine(n => n > 0), service_id: id.optional(), discount: discountSchema.optional(), tax: taxSchema.optional(),
  measurement: z.enum(["measured", "estimated"]).optional().describe("Required for ai_usage lines.") })).min(1).max(100);
/** A report window. Without dates, the last twelve months to today. */
const span = { from: date.optional().describe("First day, inclusive. Default: twelve months before `to`."), to: date.optional().describe("Last day, inclusive. Default: today.") };
const grouping = { period: z.enum(["month", "quarter", "year"]).default("month") };
/** Rows to import: each row has the fields of client_save, billable_record or expense_record (without request_id). */
const importRows = { kind: z.enum(["clients", "work", "expenses"]),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(200).describe("For work and expenses, a row may name its client with client_name instead of client_id.") };
/** How and when a business's own bill was paid, and what kind of vendor it went to. Never a tax ID. */
const paymentFacts = {
  due_on: date.optional().describe("The day an unpaid bill is due."),
  paid_on: date.optional().describe("The day the money left, when the user gave it."),
  unpaid: z.boolean().optional().describe("true: the bill is not paid yet. Giving paid_on later marks it paid."),
  payment_method: z.enum(["bank", "check", "cash", "card", "paypal", "stripe", "other"]).nullable().optional().describe("How it was paid. card is any credit or debit card; bank is a transfer, ACH or wire. Leave out when unknown; null removes a wrong one."),
  paid_for: z.enum(["services", "rent", "attorney_fees", "attorney_settlement", "goods", "travel", "software", "other"]).optional()
    .describe("What the money was for. services: work by a contractor or firm. attorney_fees: legal services to this business. attorney_settlement: proceeds paid to an attorney in a legal settlement. Leave out when unknown."),
  vendor_details: z.object({
    entity: z.enum(["individual", "partnership", "llc", "llc_corporation", "corporation", "unknown"]).optional().describe("llc_corporation: an LLC taxed as a C or S corporation. Only what the user or the vendor's W-9 says."),
    w9: z.enum(["on_file", "missing", "unknown"]).optional().describe("Whether the user holds the vendor's Form W-9. Never record the tax ID itself.")
  }).optional().describe("Facts about the vendor, applied to all of this vendor's expenses.")
};
const billableFields = {
  client_id: id, kind: z.enum(["time", "expense", "ai_usage", "fee"]).describe("fee: a charge that is not time, an expense or AI usage, such as a late fee."), description: text,
  quantity: z.string().regex(/^\d{1,9}(?:\.\d{1,6})?$/).refine((s) => Number(s) > 0),
  unit: z.string().min(1).max(40), amount_minor: money,
  rate_minor: money.optional(), cost_minor: money.optional(),
  measurement: z.enum(["measured", "estimated"]).optional(), reference: text.optional(),
  project_id: id.optional().describe("The project this work counts toward, for its budget."),
  worked_on: date.optional().describe("The day the work was done, when it was not today (such as yesterday's hours or a timesheet). Omit for today; reports then use the day it was recorded.")
};
export const schemas = {
  otis_menu: z.object({}),
  businesses_list: z.object(page),
  business_get: z.object(context),
  business_set: z.object({ ...write, name: text, currency: z.string().regex(/^[A-Z]{3}$/), billing_address: text.optional(), invoice_preferences: invoicePreferencesSchema.optional(),
    time_zone: z.string().max(64).refine(s => zoneName(s) !== null, "Use an IANA time zone name such as America/New_York.").optional()
      .describe("Where the business is, as an IANA name such as America/New_York: invoices and reports take their dates from it. Omitted keeps the stored one; with none stored, Otis uses the country and state in the tax profile."),
    estimate_preferences: invoicePreferencesSchema.pick({ prefix: true, number_padding: true, starting_number: true }).partial().optional().describe("Estimate numbering, its own series. Default prefix EST-."),
    credit_note_preferences: invoicePreferencesSchema.pick({ prefix: true, number_padding: true, starting_number: true }).partial().optional().describe("Credit note numbering, its own series. Default prefix CN-.") }),
  tax_profile_set: z.object({ ...write, profile: taxProfileSchema }),
  tax_guide: z.object({ country: country.optional() }),
  team_list: z.object({ ...context, ...page }),
  team_invite: z.object({ ...write, email: z.string().trim().toLowerCase().email().max(254), role: z.enum(["editor", "viewer"]) }),
  team_accept: z.object({ ...write, invitation_id: id }),
  team_member_set: z.object({ ...write, member_id: id, role: z.enum(["editor", "viewer", "removed"]) }),
  clients_list: z.object({ ...context, ...page, include_archived: z.boolean().default(false).describe("Also list archived clients.") }),
  client_get: z.object({ ...context, client_id: id }),
  client_archive: z.object({ ...write, client_id: id, archived: z.boolean().default(true).describe("false restores an archived client.") }),
  client_contact_save: z.object({ ...write, client_id: id, contact_id: id.optional().describe("Omit to add a contact; give it to change or remove one."), name: text,
    email: z.string().trim().email().max(254).optional(), phone: z.string().trim().min(3).max(40).optional(), role: z.string().trim().min(1).max(80).optional().describe("Such as Billing or Approver."),
    receives_invoices: z.boolean().default(false), removed: z.boolean().default(false).describe("true removes the contact; its history stays.") }),
  client_contacts_list: z.object({ ...context, ...page, client_id: id.optional() }),
  client_rate_set: z.object({ ...write, client_id: id, name: z.string().trim().min(1).max(120).describe("The service, such as Design or Workshop day. Setting the same name again replaces its rate."),
    rate_minor: money, unit: z.string().trim().min(1).max(40).default("hour"), removed: z.boolean().default(false).describe("true removes this rate.") }),
  client_rates_list: z.object({ ...context, ...page, client_id: id.optional() }),
  client_terms_set: z.object({ ...write, client_id: id, payment_days: z.number().int().min(0).max(365).optional().describe("Days from issue to due date: 0 is due on receipt, 30 is net 30."),
    note: text.optional().describe("Agreed terms or a currency note shown when drafting for this client.") }),
  client_notes_add: z.object({ ...write, client_id: id, text }),
  client_notes_list: z.object({ ...context, ...page, client_id: id }),
  client_save: z.object({ ...write, client_id: id.optional(), name: text,
    email: z.string().email().max(254).optional(), billing_address: text.optional(),
    country: country.optional(), region: text.optional(), postal_code: text.optional(),
    customer_type: z.enum(["business", "consumer", "unknown"]).default("unknown"),
    tax_ids: z.array(text).max(20).default([]), tax_evidence: text.optional()
  }),
  billable_record: z.object({ ...write, item_id: id.optional(), ...billableFields }),
  billables_list: z.object({ ...context, ...page, client_id: id.optional(), state: z.enum(["unbilled", "reserved", "partial", "invoiced"]).optional() }),
  unbilled_summary: z.object({ ...context, client_id: id.optional().describe("Only this client's unbilled work.") }),
  timer_start: z.object({ ...write, client_id: id, description: text, project_id: id.optional().describe("The project the tracked time counts toward."),
    started_at: instant.optional().describe("Only when the user reports an earlier start, such as 'I started at 9'. Omit to use Otis's clock.") }),
  timer_stop: z.object({ ...write, timer_id: id,
    stopped_at: instant.optional().describe("Only when the user reports an earlier stop. Omit to use Otis's clock."),
    rate_minor: money.optional().describe("Hourly rate in minor units. With it, the tracked time is recorded as billable work, on the day the timer started; call again with it to record an already stopped timer."),
    discard: z.literal(true).optional().describe("Only when the user wants this timer thrown away. Records nothing.") }),
  timer_get: z.object({ ...context, timer_id: id }),
  timer_update: z.object({ ...write, timer_id: id, client_id: id.optional(), description: text.optional(),
    started_at: instant.optional().describe("A corrected start the user reported."),
    stopped_at: instant.optional().describe("A corrected stop the user reported; only for a stopped timer.") }),
  timer_resume: z.object({ ...write, timer_id: id }),
  timers_list: z.object({ ...context, ...page, state: z.enum(["running", "stopped", "recorded", "discarded"]).optional(), client_id: id.optional() }),
  expense_record: z.object({ ...write, expense_id: id.optional(), vendor: text, category: text, description: text, incurred_on: date,
    cost_minor: money, client_id: id.optional(), billable_amount_minor: money.optional(), reference: text.optional(), ...paymentFacts }),
  expenses_list: z.object({ ...context, ...page, client_id: id.optional(), from: date.optional().describe("First bill day, inclusive."), to: date.optional().describe("Last bill day, inclusive."),
    unpaid: z.boolean().optional().describe("true: only bills recorded as not paid yet; false: leave them out.") }),
  invoice_draft: z.object({ ...write, client_id: id,
    lines: z.array(z.object({ item_id: id, amount_minor: money.refine(n => n > 0), discount: discountSchema.optional(), tax: taxSchema.optional() })).min(1).max(100),
    discount: discountSchema.optional(), supply_date: date.describe("The last day the work was done or the goods were supplied, not today unless it was today."),
    due_date: date.describe("The issue day plus the client's payment terms."), note: text.optional()
  }),
  invoice_get: z.object({ ...context, invoice_id: id }),
  invoice_check: z.object({ ...context, invoice_id: id }),
  invoices_list: z.object({ ...context, ...page, status: z.enum(["draft", "issued", "cancelled", "void"]).optional(), client_id: id.optional(),
    from: date.optional().describe("First issue day, inclusive. Leaves out invoices never issued."), to: date.optional().describe("Last issue day, inclusive. Leaves out invoices never issued.") }),
  invoice_issue: z.object({ ...write, invoice_id: id,
    expected_total_minor: money, confirmed: z.literal(true).describe("Only after the user approves this draft and its exact total.") }),
  invoice_cancel_draft: z.object({ ...write, invoice_id: id, reason: text }),
  payment_record: z.object({ ...write, invoice_id: id, amount_minor: money.refine(n => n > 0), received_on: date,
    reference: text.describe("Unique business-wide payment reference. Reuse when reporting the same payment.") }),
  invoice_update_draft: z.object({ ...write, invoice_id: id,
    lines: z.array(z.object({ item_id: id, amount_minor: money.refine(n => n > 0), discount: discountSchema.optional(), tax: taxSchema.optional() })).min(1).max(100).optional().describe("Replaces every line; omit to keep them."),
    discount: discountSchema.nullable().optional().describe("null removes the invoice discount."), supply_date: date.optional(), due_date: date.optional(), note: text.nullable().optional() }),
  invoice_duplicate: z.object({ ...write, invoice_id: id, supply_date: date, due_date: date }),
  invoice_void: z.object({ ...write, invoice_id: id, reason: text, confirmed: z.literal(true).describe("Only after the user approves voiding this invoice.") }),
  credit_note_issue: z.object({ ...write, invoice_id: id, amount_minor: money.refine(n => n > 0).describe("The credit including tax. At most the invoice total less earlier credit notes."), reason: text,
    expected_amount_minor: money, confirmed: z.literal(true).describe("Only after the user approves this credit note and its amount.") }),
  credit_notes_list: z.object({ ...context, ...page, client_id: id.optional(), invoice_id: id.optional() }),
  credit_note_get: z.object({ ...context, credit_note_id: id }),
  invoice_mark_sent: z.object({ ...write, invoice_id: id, sent_on: date, method: z.enum(["email", "portal", "post", "hand", "other"]), to: text.optional().describe("Who it went to, as the user says.") }),
  invoice_reminder_record: z.object({ ...write, invoice_id: id, sent_on: date, method: z.enum(["email", "portal", "post", "phone", "other"]), note: text.optional() }),
  late_fee_add: z.object({ ...write, invoice_id: id, amount_minor: money.refine(n => n > 0).describe("The fee the user agreed, from their terms."), description: text.optional() }),
  invoice_document: z.object({ ...context, invoice_id: id }),
  project_save: z.object({ ...write, project_id: id.optional(), client_id: id, name: text,
    budget_hours: z.string().regex(/^\d{1,6}(?:\.\d{1,2})?$/).optional().describe("Budget in hours, such as 40 or 12.5."), budget_minor: money.optional().describe("Budget in money, minor units."),
    starts_on: date.optional(), ends_on: date.optional(), note: text.optional() }),
  projects_list: z.object({ ...context, ...page, client_id: id.optional(), status: z.enum(["open", "closed"]).optional() }),
  project_get: z.object({ ...context, project_id: id }),
  project_close: z.object({ ...write, project_id: id, closed: z.boolean().default(true).describe("false reopens the project.") }),
  service_save: z.object({ ...write, service_id: id.optional(), name: z.string().trim().min(1).max(120), kind: z.enum(["time", "expense", "ai_usage", "fee"]).default("time"),
    unit: z.string().trim().min(1).max(40).default("hour"), rate_minor: money, description: text.optional() }),
  services_list: z.object({ ...context, ...page, include_archived: z.boolean().default(false) }),
  service_archive: z.object({ ...write, service_id: id, archived: z.boolean().default(true) }),
  estimate_draft: z.object({ ...write, client_id: id, project_id: id.optional(), lines: pricedLines,
    discount: discountSchema.optional(), valid_until: date, note: text.optional() }),
  estimate_get: z.object({ ...context, estimate_id: id }),
  estimates_list: z.object({ ...context, ...page, client_id: id.optional(), status: z.enum(["draft", "issued", "accepted", "declined", "cancelled", "invoiced"]).optional() }),
  estimate_issue: z.object({ ...write, estimate_id: id, expected_total_minor: money, confirmed: z.literal(true).describe("Only after the user approves this estimate and its exact total.") }),
  estimate_accept_record: z.object({ ...write, estimate_id: id, accepted: z.boolean().describe("false records a decline."), on: date, note: text.optional() }),
  estimate_to_invoice: z.object({ ...write, estimate_id: id, supply_date: date, due_date: date }),
  estimate_cancel: z.object({ ...write, estimate_id: id, reason: text }),
  recurring_invoice_save: z.object({ ...write, recurring_id: id.optional().describe("Omit to add a schedule; give it to change one."), client_id: id, project_id: id.optional(),
    name: z.string().trim().min(1).max(120).describe("Such as Monthly retainer."), lines: pricedLines, discount: discountSchema.optional(), note: text.optional(),
    frequency: z.enum(["weekly", "monthly", "quarterly", "yearly"]), interval: z.number().int().min(1).max(12).default(1).describe("Every 1, 2, 3 … periods."),
    next_date: date.describe("The supply date of the next draft; Otis prepares it at 06:00 UTC that day."), payment_days: z.number().int().min(0).max(365).default(30).describe("Days from the supply date to the due date."),
    ends_on: date.optional().describe("No drafts after this date.") }),
  recurring_invoices_list: z.object({ ...context, ...page, client_id: id.optional(), status: z.enum(["active", "paused", "ended"]).optional() }),
  recurring_invoice_pause: z.object({ ...write, recurring_id: id, action: z.enum(["pause", "resume", "end"]) }),
  payment_get: z.object({ ...context, payment_id: id }),
  payment_reverse: z.object({ ...write, payment_id: id, reversed_on: date, reason: text.describe("Such as bounced, refunded or recorded by mistake.") }),
  credit_record: z.object({ ...write, client_id: id, amount_minor: money.refine(n => n > 0), received_on: date,
    reference: text.describe("Unique business-wide payment reference, shared with payment_record."), note: text.optional(), deposit_request_id: id.optional().describe("The deposit request this pays.") }),
  credit_apply: z.object({ ...write, credit_id: id, invoice_id: id, amount_minor: money.refine(n => n > 0), applied_on: date }),
  credits_list: z.object({ ...context, ...page, client_id: id.optional(), open_only: z.boolean().default(true).describe("Only credits with something left.") }),
  deposit_request_record: z.object({ ...write, client_id: id, amount_minor: money.refine(n => n > 0), requested_on: date, due_date: date.optional(), note: text.optional() }),
  refund_record: z.object({ ...write, credit_id: id, amount_minor: money.refine(n => n > 0), refunded_on: date, reference: text }),
  payments_list: z.object({ ...context, ...page, invoice_id: id.optional(), from: date.optional().describe("First day received, inclusive."), to: date.optional().describe("Last day received, inclusive.") }),
  receivables_summary: z.object({ ...context, client_id: id.optional().describe("Only this client's open invoices."), limit: z.number().int().min(1).max(100).default(25).describe("Most invoices to list; totals always cover all."),
    offset: z.number().int().min(0).default(0).describe("Skip this many invoices, to read the ones after the first page.") }),
  aging_report: z.object({ ...context, client_id: id.optional() }),
  client_statement: z.object({ ...context, client_id: id,
    from: date.optional().describe("First day, inclusive. Default: the last 30 days, unless full_history is true."), to: date.optional().describe("Last day, inclusive. Default: today."),
    full_history: z.boolean().default(false).describe("The client's entire account history, from its first entry. Offer it after showing the default 30 days.") }),
  revenue_report: z.object({ ...context, ...span, ...grouping, client_id: id.optional() }),
  cash_report: z.object({ ...context, ...span, ...grouping, client_id: id.optional() }),
  expense_report: z.object({ ...context, ...span, ...grouping, client_id: id.optional(), category: text.optional(),
    group_by: z.enum(["category", "vendor"]).default("category").describe("vendor: totals per vendor with how they were paid, and for a US business the payees who may need a Form 1099 for the calendar year of `to`."),
    basis: z.enum(["incurred", "paid"]).default("incurred").describe("incurred: count on the bill's day. paid: count on the day paid and leave out unpaid bills (cash basis).") }),
  time_report: z.object({ ...context, ...span, ...grouping, client_id: id.optional() }),
  ai_usage_report: z.object({ ...context, ...span, ...grouping, client_id: id.optional() }),
  profitability_report: z.object({ ...context, ...span, ...grouping, client_id: id.optional(),
    scope: z.enum(["clients", "business"]).default("clients").describe("clients: each client's revenue less their direct costs. business: the whole business, all income less all expenses."),
    basis: z.enum(["issued", "cash"]).default("issued").describe("Only for scope business. issued: invoices on their issue day and expenses on the bill's day (accrual). cash: money received and paid, without the sales tax collected.") }),
  tax_report: z.object({ ...context, ...span, period: z.enum(["month", "quarter", "year"]).default("quarter"), client_id: id.optional() }),
  dashboard_summary: z.object(context),
  records_search: z.object({ ...context, query: z.string().trim().min(1).max(200).describe("Words to find; every word must match."),
    kinds: z.array(z.enum(["client", "billable", "expense", "invoice", "payment", "timer"])).max(6).default([]).describe("Record kinds to search; empty searches all."),
    limit: z.number().int().min(1).max(100).default(25) }),
  billable_get: z.object({ ...context, item_id: id }),
  expense_get: z.object({ ...context, expense_id: id }),
  billable_delete: z.object({ ...write, item_id: id, remainder: z.literal(true).optional().describe("For a partly invoiced item: drops only what is not invoiced yet, and the invoiced part stays.") }),
  expense_delete: z.object({ ...write, expense_id: id }),
  expense_categories_list: z.object(context),
  tax_rate_save: z.object({ ...write, tax_rate_id: id.optional().describe("Omit to add; give it to replace a saved rate."), name: z.string().trim().min(1).max(80).describe("Such as UK VAT standard or NY sales tax."), tax: taxSchema }),
  tax_rates_list: z.object({ ...context, ...page }),
  record_history: z.object({ ...context, record_id: id, ...page }),
  import_preview: z.object({ ...context, ...importRows }),
  import_commit: z.object({ ...write, ...importRows, skip_duplicates: z.boolean().default(true).describe("Leave out rows that look like records you already have.") }),
  records_export: z.object({ ...context, ...page, kind: z.enum(["business", "client", "client_profile", "contact", "client_rate", "client_note", "tax_rate", "credit_note", "credit", "credit_application", "refund", "deposit_request", "invoice_event", "project", "service", "estimate", "recurring", "billable", "expense", "timer", "invoice", "payment", "audit"]) }),
  feedback_send: z.object({ request_id: requestId, kind: z.enum(["feature", "problem", "other"]),
    message: z.string().trim().min(1).max(4000).describe("The exact plain-text message the user approved. Nothing they did not write or approve."),
    client: z.string().trim().min(1).max(120).optional().describe("The assistant sending this, if known, such as Claude Code."),
    reply_ok: z.boolean().default(false).describe("True only if the user agreed to share their verified email so the team can reply.") })
} as const;
export type Operation = keyof typeof schemas;
export const READ_OPERATIONS = new Set<Operation>(["otis_menu", "businesses_list", "business_get", "tax_guide", "team_list", "clients_list", "billables_list", "unbilled_summary", "timer_get", "timers_list", "expenses_list", "invoice_get", "invoice_check", "invoices_list", "payments_list", "records_export",
  "receivables_summary", "aging_report", "client_statement", "revenue_report", "cash_report", "expense_report", "time_report", "ai_usage_report", "profitability_report", "tax_report", "dashboard_summary", "records_search",
  "client_get", "client_contacts_list", "client_rates_list", "client_notes_list",
  "billable_get", "expense_get", "expense_categories_list", "tax_rates_list", "record_history", "import_preview",
  "credit_notes_list", "credit_note_get", "invoice_document", "payment_get", "credits_list",
  "projects_list", "project_get", "services_list", "estimate_get", "estimates_list", "recurring_invoices_list"]);
export type TaxProfile = z.infer<typeof taxProfileSchema>;
export type Tax = z.infer<typeof taxSchema>;
export type Discount = z.infer<typeof discountSchema>;
export type Business = { id: "business"; name: string; currency: string; time_zone?: string; billing_address?: string; invoice_preferences?: z.infer<typeof invoicePreferencesSchema>; tax_profile?: TaxProfile;
  credit_note_preferences?: { prefix?: string; number_padding?: number; starting_number?: number }; estimate_preferences?: { prefix?: string; number_padding?: number; starting_number?: number } };
export type ClientRecord = { id: string; name: string; email?: string; billing_address?: string; country?: string; region?: string; postal_code?: string; customer_type: "business" | "consumer" | "unknown"; tax_ids: string[]; tax_evidence?: string };
export type ClientProfile = { id: string; client_id: string; archived_at?: string; terms?: { payment_days?: number; note?: string } };
export type Contact = { id: string; client_id: string; name: string; email?: string; phone?: string; role?: string; receives_invoices: boolean; removed?: boolean };
export type ClientRate = { id: string; client_id: string; name: string; rate_minor: number; unit: string; currency: string };
export type ClientNote = { id: string; client_id: string; text: string; added_at: string; added_by: string };
export type Billable = Omit<z.infer<typeof schemas.billable_record>, "request_id" | "business_id" | "item_id"> & {
  id: string; currency: string; expense_id?: string; timer_id?: string; recorded_at?: string; /** The day it was recorded, where the business is (since 1.3.1). */ recorded_on?: string; reserved_minor: number; invoiced_minor: number; remaining_minor: number;
  /** What the user chose not to bill of a partly invoiced item (billable_delete with remainder); amount_minor no longer counts it. */ dropped_minor?: number;
  state: "unbilled" | "reserved" | "partial" | "invoiced";
};
export type InvoiceLine = {
  item_id: string; source_snapshot: Billable; amount_minor: number; discount?: Discount; tax?: Tax;
  line_discount_minor: number; invoice_discount_minor: number; net_minor: number; tax_minor: number;
  taxes: { name: string; rate_ppm: number; taxable_fraction_ppm: number; amount_minor: number }[]; total_minor: number;
};
/** issued_at and voided_at are moments; issued_on and voided_on are the days where the business was then (since 1.3.1). */
export type Invoice = {
  id: string; client_id: string; status: "draft" | "issued" | "cancelled" | "void"; lines: InvoiceLine[];
  currency: string; subtotal_minor: number; discount_minor: number; net_minor: number; tax_minor: number; total_minor: number;
  discount?: Discount; supply_date: string; due_date: string; note?: string; number?: number; display_number?: string; issued_at?: string; issued_on?: string; cancelled_reason?: string; voided_at?: string; voided_on?: string; void_reason?: string; duplicated_from?: string; recurring_id?: string;
  business_snapshot: Business; client_snapshot: ClientRecord;
};
export type Expense = Omit<z.infer<typeof schemas.expense_record>, "request_id" | "business_id" | "expense_id" | "payment_method"> & { id: string; currency: string; billable_id?: string; payment_method?: "bank" | "check" | "cash" | "card" | "paypal" | "stripe" | "other" };
/** Time tracked from a start to a stop. Times are Otis's clock unless the user reported them (start_reported, stop_reported). */
export type Timer = {
  id: string; client_id: string; description: string; started_by: string; state: "running" | "stopped" | "recorded" | "discarded";
  started_at: string; clock_started_at: string; start_reported: boolean;
  stopped_at?: string; clock_stopped_at?: string; stop_reported?: boolean;
  minutes?: number; hours?: string; billable_id?: string; project_id?: string;
  /** Minutes from earlier runs before a pause; started_at is the start of the current run. */
  earlier_minutes?: number;
  /** A recorded or discarded timer that was resumed: the timer that carries on the work. */
  resumed_as?: string;
};
export type Recurring = { id: string; client_id: string; project_id?: string; name: string; lines: z.infer<typeof pricedLines>; discount?: Discount; note?: string;
  frequency: "weekly" | "monthly" | "quarterly" | "yearly"; interval: number; next_date: string; anchor_day: number; payment_days: number; ends_on?: string; currency: string;
  status: "active" | "paused" | "ended"; drafts: { invoice_id: string; supply_date: string; prepared_at: string }[]; last_error?: { on: string; code: string; message: string } };
export type Project = { id: string; client_id: string; name: string; budget_hours?: string; budget_minor?: number; currency: string; starts_on?: string; ends_on?: string; note?: string; status: "open" | "closed"; closed_at?: string };
export type Service = { id: string; name: string; kind: "time" | "expense" | "ai_usage" | "fee"; unit: string; rate_minor: number; currency: string; description?: string; archived?: boolean };
export type EstimateLine = { description: string; kind: "time" | "expense" | "ai_usage" | "fee"; quantity: string; unit: string; rate_minor?: number; amount_minor: number; service_id?: string; measurement?: "measured" | "estimated"; discount?: Discount; tax?: Tax;
  line_discount_minor: number; invoice_discount_minor: number; net_minor: number; tax_minor: number; taxes: InvoiceLine["taxes"]; total_minor: number };
export type Estimate = { id: string; client_id: string; project_id?: string; status: "draft" | "issued" | "accepted" | "declined" | "cancelled" | "invoiced"; lines: EstimateLine[]; currency: string;
  subtotal_minor: number; discount_minor: number; net_minor: number; tax_minor: number; total_minor: number; discount?: Discount; valid_until: string; note?: string;
  number?: number; display_number?: string; issued_at?: string; issued_on?: string; response?: { accepted: boolean; on: string; note?: string }; cancelled_reason?: string; invoice_id?: string;
  business_snapshot: Business; client_snapshot: ClientRecord };
export type Payment = { id: string; invoice_id: string; amount_minor: number; currency: string; received_on: string; reference: string; reversed_on?: string; reversal_reason?: string };
export type CreditNote = { id: string; invoice_id: string; client_id: string; number: number; display_number: string; currency: string; amount_minor: number; net_minor: number; tax_minor: number;
  reason: string; issued_at: string; issued_on?: string; applied_minor: number; credit_id?: string; invoice_display_number?: string; business_snapshot: Business; client_snapshot: ClientRecord };
export type Credit = { id: string; client_id: string; currency: string; amount_minor: number; source: "payment" | "credit_note" | "deposit"; received_on: string; reference: string; note?: string;
  credit_note_id?: string; deposit_request_id?: string; applied_minor: number; refunded_minor: number; remaining_minor: number };
export type CreditApplication = { id: string; credit_id: string; invoice_id: string; client_id: string; amount_minor: number; applied_on: string };
export type Refund = { id: string; credit_id: string; client_id: string; amount_minor: number; refunded_on: string; reference: string };
export type DepositRequest = { id: string; client_id: string; amount_minor: number; currency: string; requested_on: string; due_date?: string; note?: string; status: "requested" | "received" | "cancelled"; credit_id?: string };
export type InvoiceEvent = { id: string; invoice_id: string; kind: "sent" | "reminder"; on: string; method: string; to?: string; note?: string };
export type Member = { id: string; user_id: string; role: "owner" | "editor" | "viewer"; status: "active" | "invited" | "removed"; invitation_id?: string; expires_at?: number; email?: string };
export type Actor = { userId: string; home: boolean; inviteeId?: string; team?: boolean };
export type Blocker = { field: string; message: string; next_tool: string };
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { [key: string]: JsonValue | undefined };
export type DomainResult = { ok: true; data: JsonValue } | { ok: false; code: string; message: string; details?: JsonValue };
/**
 * Team sharing (invitations, roles, shared businesses) is switched off and kept for a possible Pro plan.
 * With TEAM_ENABLED other than "true", the MCP offers none of these tools and every
 * business is reachable by its owner only. The membership model stays in place.
 */
export const TEAM_OPERATIONS: ReadonlySet<Operation> = new Set<Operation>(["team_list", "team_invite", "team_accept", "team_member_set"]);
export const teamEnabled = (env: { TEAM_ENABLED?: string }) => env.TEAM_ENABLED === "true";
/** The tools the MCP offers: every operation, without the team tools while teams are off. */
export function offeredOperations(team: boolean): Operation[] {
  return (Object.keys(schemas) as Operation[]).filter(operation => team || !TEAM_OPERATIONS.has(operation));
}
/**
 * The tools a person needs most, listed first: a directory shows only the first few names of a server's tools,
 * and an assistant reads the list from the top. The order changes nothing about how a tool works.
 */
const EVERYDAY: readonly Operation[] = ["invoice_draft", "timer_start", "billable_record", "expense_record", "estimate_draft", "payment_record", "receivables_summary", "unbilled_summary"];
export function listedOperations(team: boolean): Operation[] {
  return [...EVERYDAY, ...offeredOperations(team).filter(operation => !EVERYDAY.includes(operation))];
}
/**
 * Free plan limits per business, enforced by BusinessStore and published on /pricing.
 * Monthly limits reset at 00:00 UTC on the 1st. Invoices count only when issued, never toward new records.
 * The request limit is abuse protection and resets at 00:00 UTC each day.
 */
export const FREE_PLAN = { issued_invoices_per_month: 50, new_records_per_month: 1_000, requests_per_day: 10_000 } as const;
/** Feedback messages per person per UTC day; separate from the business plan counters. */
export const FEEDBACK_PER_DAY = 20;
export class DomainError extends Error { constructor(public readonly code: string, message: string, public readonly details?: unknown) { super(message); } }
export function fail(code: string, message: string, details?: unknown): never { throw new DomainError(code, message, details); }
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().filter(key => object[key] !== undefined).map(key => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
