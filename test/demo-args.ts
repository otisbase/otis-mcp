import type { Operation } from "../src/models";

/** Arguments that make each demo read tool answer from a real demo record. Add one when a read tool needs an ID. */
export function demoArgs(operation: Operation): Record<string, unknown> {
  const args: Partial<Record<Operation, Record<string, unknown>>> = {
    records_export: { kind: "timer" },
    invoice_get: { invoice_id: "invoice-1041" }, invoice_check: { invoice_id: "invoice-1041" },
    timer_get: { timer_id: "timer-harbor-permits" },
    invoice_document: { invoice_id: "invoice-1041" }, payment_get: { payment_id: "payment-1041-part" }, credit_note_get: { credit_note_id: "credit-note-1" },
    project_get: { project_id: "project-harbor-permits" }, estimate_get: { estimate_id: "estimate-fernhill-rebrand" },
    billable_get: { item_id: "fernhill-menu-pricing" }, expense_get: { expense_id: "expense-fernhill-supplies" }, record_history: { record_id: "business" },
    import_preview: { kind: "clients", rows: [{ name: "Fernhill Coffee" }, { name: "New Client", email: "new@example.com" }, { email: "bad" }] },
    client_statement: { client_id: "harbor-pine" }, client_get: { client_id: "fernhill-coffee" }, client_notes_list: { client_id: "fernhill-coffee" }, records_search: { query: "brand" },
  };
  return args[operation] ?? {};
}
