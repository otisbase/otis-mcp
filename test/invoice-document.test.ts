import { describe, expect, it } from "vitest";
import { invoiceDocument } from "../src/views/invoice";

/** Every field a stored invoice can carry; what only the business may know says PRIVATE. */
const stored = {
  id: "PRIVATE-invoice-id", client_id: "PRIVATE-client-id", status: "issued", number: 7, display_number: "A-0007", currency: "USD", issued_at: "2026-12-04T10:00:00Z", issued_on: "2026-12-04",
  supply_date: "2026-12-03", due_date: "2026-12-18", subtotal_minor: 33000, discount_minor: 1000, net_minor: 32000, tax_minor: 2000, total_minor: 34000, paid_minor: 4000, credited_minor: 500, balance_minor: 29500, note: "Thank you for the work",
  events: [{ note: "PRIVATE event" }], discount: { kind: "fixed", amount_minor: 1000 },
  business_snapshot: { id: "business", name: "Seller Studio", currency: "USD", billing_address: "1 Seller Road", updated_by: "PRIVATE person",
    invoice_preferences: { prefix: "A-", starting_number: 987654, default_note: "PRIVATE default note", payment_instructions: "Pay to Bank 123" }, credit_note_preferences: { prefix: "PRIVATE-CN-" },
    tax_profile: { country: "US", region: "OH", registration_status: "registered", reviewed_on: "2026-11-01", notes: "PRIVATE tax notes", registrations: [{ jurisdiction: "US-OH", number: "OH-55", effective_from: "1999-09-09" }] } },
  client_snapshot: { id: "PRIVATE-client", name: "Buyer Cafe", email: "buyer@example.com", billing_address: "2 Buyer Road", country: "US", region: "OH", customer_type: "business", tax_ids: ["BUY-1"], tax_evidence: "PRIVATE evidence" },
  lines: [{ item_id: "PRIVATE-item", amount_minor: 33000, line_discount_minor: 200, invoice_discount_minor: 777001, net_minor: 32000, tax_minor: 2000, total_minor: 34000, taxes: [{ name: "Sales tax", rate_ppm: 62500, taxable_fraction_ppm: 1000000, amount_minor: 2000 }],
    tax: { treatment: "taxable", jurisdiction: "PRIVATE jurisdiction", reason: "Taxable in Ohio", service_category: "PRIVATE category", evidence: ["PRIVATE line evidence"] },
    source_snapshot: { id: "PRIVATE-item", client_id: "PRIVATE-client-id", expense_id: "PRIVATE-expense", timer_id: "PRIVATE-timer", project_id: "PRIVATE-project", reference: "PRIVATE reference", kind: "expense", description: "Printing", quantity: "1", unit: "expense",
      cost_minor: 24681357, amount_minor: 33000, currency: "USD", recorded_at: "1998-08-08T08:00:00Z", recorded_on: "1998-08-08", worked_on: "1997-07-07", state: "PRIVATE state", remaining_minor: 0 } }],
};

describe("the invoice file a client may get", () => {
  const html = invoiceDocument("1.0.0", { ok: true, data: stored }), data = JSON.parse(html.match(/window\.otisRender\((\{.*\})\);/)![1].replace(/\\u003c/g, "<"));
  it("holds nothing only the business may know", () => {
    expect(html).not.toContain("PRIVATE");
    for (const hidden of ["24681357", "987654", "777001", "1999-09-09", "1998-08-08", "1997-07-07", "cost_minor", "tax_evidence", "reviewed_on"]) expect(JSON.stringify(data)).not.toContain(hidden);
  });
  it("keeps everything the page prints", () => {
    for (const shown of ["A-0007", "2026-12-04", "2026-12-03", "2026-12-18", "Thank you for the work", "Seller Studio", "1 Seller Road", "Pay to Bank 123", "OH-55", "US-OH", "Buyer Cafe", "2 Buyer Road", "buyer@example.com", "BUY-1", "Printing", "Sales tax", "62500", "Taxable in Ohio"]) expect(JSON.stringify(data)).toContain(shown);
    expect(data.data).toMatchObject({ subtotal_minor: 33000, discount_minor: 1000, total_minor: 34000, paid_minor: 4000, credited_minor: 500, balance_minor: 29500 });
  });
});
