import type { ClientProfile, ClientRate, ClientRecord, Contact } from "./models";
import { receivables, type Books } from "./reports";

/** One client as client_get returns it, shared by the store and the demo account. */
export function clientDetail(client: ClientRecord, profile: ClientProfile | null, contacts: Contact[], rates: ClientRate[], notes: number, books: Books) {
  const open = receivables(books, { client_id: client.id });
  const work = books.billables.filter(b => b.client_id === client.id);
  return {
    ...client, archived: !!profile?.archived_at, archived_at: profile?.archived_at ?? null, terms: profile?.terms ?? null,
    contacts: contacts.filter(c => !c.removed), rates, notes,
    currency: books.currency,
    outstanding_minor: open.outstanding_minor, overdue_minor: open.overdue_minor, open_invoices: open.open_invoices,
    unbilled_minor: work.reduce((s, b) => s + b.remaining_minor, 0), on_drafts_minor: work.reduce((s, b) => s + b.reserved_minor, 0),
  };
}
/** The id of a client's single rate for a service name: setting the same name again replaces it. */
export const rateId = (clientId: string, name: string) => `rate:${clientId}:${name.trim().toLowerCase().replace(/\s+/g, " ")}`;
export const profileId = (clientId: string) => `client-profile:${clientId}`;
