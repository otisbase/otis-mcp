import { calculate } from "./billing";
import type { Billable, Discount, EstimateLine, Invoice, Project } from "./models";

/** A project with its budget used and left, from the work items that carry its project_id. Shared by the store and the demo. */
export function projectDetail(project: Project, billables: Billable[], invoices: Invoice[], clientName: string | null) {
  const work = billables.filter(b => b.project_id === project.id);
  const hours = work.reduce((s, b) => s + (b.kind === "time" && /^(hours?|hrs?|h)$/i.test(b.unit.trim()) ? Number(b.quantity) : 0), 0);
  const amount = work.reduce((s, b) => s + b.amount_minor, 0);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const budgetHours = project.budget_hours !== undefined ? Number(project.budget_hours) : undefined;
  const invoiceIds = new Set(invoices.filter(i => i.status === "issued" || i.status === "draft").filter(i => i.lines.some(l => work.some(w => w.id === l.item_id))).map(i => i.id));
  return {
    ...project, client_name: clientName,
    used: { hours: round2(hours), amount_minor: amount, invoiced_minor: work.reduce((s, b) => s + b.invoiced_minor, 0),
      on_drafts_minor: work.reduce((s, b) => s + b.reserved_minor, 0), unbilled_minor: work.reduce((s, b) => s + b.remaining_minor, 0), items: work.length, invoices: invoiceIds.size },
    left: {
      ...(budgetHours !== undefined ? { hours: round2(budgetHours - hours), hours_percent_used: budgetHours ? Math.round(hours * 1000 / budgetHours) / 10 : null } : {}),
      ...(project.budget_minor !== undefined ? { amount_minor: project.budget_minor - amount, amount_percent_used: project.budget_minor ? Math.round(amount * 1000 / project.budget_minor) / 10 : null } : {}),
    },
    over_budget: (budgetHours !== undefined && hours > budgetHours) || (project.budget_minor !== undefined && amount > project.budget_minor),
  };
}

type LineInput = Omit<EstimateLine, "line_discount_minor" | "invoice_discount_minor" | "net_minor" | "tax_minor" | "taxes" | "total_minor">;
/** Prices estimate lines with the invoice calculation, so an accepted estimate becomes an invoice with the same totals. */
export function priceEstimate(lines: LineInput[], discount: Discount | undefined, currency: string) {
  const priced = calculate(lines.map((line, i) => ({ item_id: String(i), amount_minor: line.amount_minor, discount: line.discount, tax: line.tax,
    source_snapshot: { id: String(i), client_id: "", kind: line.kind, description: line.description, quantity: line.quantity, unit: line.unit, amount_minor: line.amount_minor, currency,
      state: "unbilled", reserved_minor: 0, invoiced_minor: 0, remaining_minor: line.amount_minor } as Billable })), discount);
  return { ...priced, lines: priced.lines.map((l, i) => { const { item_id, source_snapshot, ...money } = l; return { ...lines[i], ...money } as EstimateLine; }) };
}

/** The date a schedule's next draft is due after `from`: whole weeks, or months keeping the anchor day (clamped to short months). */
export function advanceDate(from: string, frequency: "weekly" | "monthly" | "quarterly" | "yearly", interval: number, anchorDay: number): string {
  const d = new Date(`${from}T00:00:00Z`);
  if (frequency === "weekly") { d.setUTCDate(d.getUTCDate() + 7 * interval); return d.toISOString().slice(0, 10); }
  const months = (frequency === "monthly" ? 1 : frequency === "quarterly" ? 3 : 12) * interval;
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(anchorDay, last));
  return target.toISOString().slice(0, 10);
}
export const addDays = (date: string, days: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
