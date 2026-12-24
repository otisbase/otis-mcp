import { z } from "zod";
import { schemas, type Billable, type ClientRecord, type Expense } from "./models";
import { workDay } from "./reports";

/*
 * Imports from other tools: rows of clients, work or expenses, checked against the same schemas as client_save,
 * billable_record and expense_record. import_preview and import_commit run the same check, so what the user approved
 * is what is saved. Duplicates are judged against records already in the business and earlier rows of the import:
 * clients by name or email, work by client, description, quantity and amount (and, for a row with a work date, that
 * day too, so the same task on another day is new work), expenses by vendor, date and cost.
 */
export type ImportKind = "clients" | "work" | "expenses";
type Existing = { clients: ClientRecord[]; billables: Billable[]; expenses: Expense[] };
export type ImportRow = { row: number; status: "new" | "duplicate" | "invalid"; errors?: string[]; duplicate_of?: string; data?: Record<string, unknown> };

const operationFor = { clients: "client_save", work: "billable_record", expenses: "expense_record" } as const;
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

export function checkImport(kind: ImportKind, rows: Record<string, unknown>[], existing: Existing) {
  const schema = schemas[operationFor[kind]];
  const seen = new Map<string, string>();
  const keyOf = (d: any): string[] => kind === "clients" ? [`n:${norm(d.name)}`, ...(d.email ? [`e:${norm(d.email)}`] : [])]
    : kind === "work" ? (d.worked_on ? [`${d.client_id}|${norm(d.description)}|${d.quantity}|${d.amount_minor}|${d.worked_on}`] : [`${d.client_id}|${norm(d.description)}|${d.quantity}|${d.amount_minor}`])
    : [`${norm(d.vendor)}|${d.incurred_on}|${d.cost_minor}`];
  for (const c of existing.clients) for (const k of keyOf(c)) seen.set(k, c.id);
  // Saved work answers to both: an undated row matches it by its facts, a dated row by its facts and its day.
  if (kind === "work") for (const b of existing.billables) for (const k of [...keyOf({ ...b, worked_on: undefined }), ...keyOf({ ...b, worked_on: workDay(b) ?? "-" })]) seen.set(k, b.id);
  if (kind === "expenses") for (const e of existing.expenses) for (const k of keyOf(e)) seen.set(k, e.id);

  const results: ImportRow[] = rows.map((raw, index) => {
    const { client_name, request_id, business_id, item_id, expense_id, client_id: given, ...rest } = raw as Record<string, unknown>;
    const errors: string[] = [];
    let client_id = given as string | undefined;
    if (kind !== "clients" && !client_id && client_name) {
      const matches = existing.clients.filter(c => norm(c.name) === norm(client_name));
      if (matches.length === 1) client_id = matches[0].id;
      else errors.push(matches.length ? `More than one client is named ${client_name}; give client_id.` : `No client is named ${client_name}. Import or create the client first.`);
    }
    if (client_id && !existing.clients.some(c => c.id === client_id)) errors.push(`Client ${client_id} was not found.`);
    const candidate = { ...rest, ...(kind === "clients" ? (given ? { client_id: given } : {}) : client_id ? { client_id } : {}), request_id: "import-row" };
    if (kind === "clients" && given) errors.push("A client row cannot carry client_id: imports only add clients.");
    const parsed = (schema as z.ZodType).safeParse(candidate);
    // A client named but not found already says so; the schema's "client_id: required" would repeat it.
    if (!parsed.success) errors.push(...parsed.error.issues.filter(i => !(client_name && !client_id && i.path[0] === "client_id")).map(i => `${i.path.join(".") || "row"}: ${plainIssue(i)}`));
    if (errors.length) return { row: index + 1, status: "invalid", errors };
    const { request_id: _r, ...data } = parsed.data as Record<string, unknown>;
    const duplicate = keyOf(data).map(k => seen.get(k)).find(Boolean);
    for (const k of keyOf(data)) if (!seen.has(k)) seen.set(k, `row ${index + 1}`);
    return duplicate ? { row: index + 1, status: "duplicate", duplicate_of: duplicate, data } : { row: index + 1, status: "new", data };
  });
  const count = (s: ImportRow["status"]) => results.filter(r => r.status === s).length;
  return { kind, rows: results, new: count("new"), duplicates: count("duplicate"), invalid: count("invalid") };
}
export { operationFor as importOperation };

/** Zod's issue text in words a person reads on an import card. */
function plainIssue(issue: { code: string; message: string; minimum?: unknown; maximum?: unknown; origin?: unknown }): string {
  if (issue.code === "too_small" && issue.origin === "string") return issue.minimum === 1 ? "required" : `at least ${issue.minimum} characters`;
  if (issue.code === "too_big" && issue.origin === "string") return `at most ${issue.maximum} characters`;
  if (issue.code === "invalid_type" && /undefined/.test(issue.message)) return "required";
  return issue.message;
}
