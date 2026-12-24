import type { Billable, ClientRecord } from "./models";

/** Units that count as hours in the unbilled work summary; timers record "hours". */
const HOUR_UNITS = new Set(["hour", "hours", "hr", "hrs", "h"]);

/** A decimal quantity string (up to six decimals) as an integer count of millionths. */
function micro(quantity: string): bigint {
  const [whole, fraction = ""] = quantity.split(".");
  return BigInt(whole) * 1_000_000n + BigInt((fraction + "000000").slice(0, 6));
}
/** Millionths back to a plain decimal string without trailing zeros: 5, 4.25, 0.75. */
function decimal(value: bigint): string {
  const whole = value / 1_000_000n, fraction = String(value % 1_000_000n).padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export type UnbilledClient = { client_id: string; name: string; amount_minor: number; reserved_minor: number; hours: string; items: number };
export type UnbilledSummary = {
  currency: string; total_minor: number; reserved_minor: number; hours: string; items: number; clients: UnbilledClient[];
};

/**
 * What is ready to invoice, per client, for unbilled_summary and the unbilled work view. amount_minor is the
 * remaining amount no draft or invoice holds; reserved_minor is what open drafts hold. hours counts the time items
 * with remaining work, in full, measured in hours. Clients are ordered by amount, largest first.
 */
export function summarizeUnbilled(billables: readonly Billable[], clients: readonly ClientRecord[], currency: string): UnbilledSummary {
  const names = new Map(clients.map(client => [client.id, client.name]));
  const rows = new Map<string, { amount: number; reserved: number; hours: bigint; items: number }>();
  for (const item of billables) {
    if (item.remaining_minor <= 0 && item.reserved_minor <= 0) continue;
    const row = rows.get(item.client_id) ?? { amount: 0, reserved: 0, hours: 0n, items: 0 };
    row.amount += item.remaining_minor; row.reserved += item.reserved_minor;
    if (item.remaining_minor > 0) {
      row.items++;
      if (item.kind === "time" && HOUR_UNITS.has(item.unit.trim().toLowerCase())) row.hours += micro(item.quantity);
    }
    rows.set(item.client_id, row);
  }
  const list = [...rows].map(([client_id, row]) => ({ client_id, name: names.get(client_id) ?? "Unknown client", amount_minor: row.amount,
    reserved_minor: row.reserved, hours: decimal(row.hours), items: row.items, _hours: row.hours }))
    .sort((a, b) => b.amount_minor - a.amount_minor || a.name.localeCompare(b.name));
  return {
    currency,
    total_minor: list.reduce((sum, row) => sum + row.amount_minor, 0),
    reserved_minor: list.reduce((sum, row) => sum + row.reserved_minor, 0),
    hours: decimal(list.reduce((sum, row) => sum + row._hours, 0n)),
    items: list.reduce((sum, row) => sum + row.items, 0),
    clients: list.map(({ _hours, ...row }) => row)
  };
}
