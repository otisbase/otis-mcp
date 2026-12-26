import type { Billable, ClientRecord, Project, Timer } from "./models";

/** Units that count as hours in the unbilled work summary; timers record "hours". */
const HOUR_UNITS = new Set(["hour", "hours", "hr", "hrs", "h"]);

/** A decimal quantity string (up to six decimals) as an integer count of millionths. */
function micro(quantity: string): bigint {
  const [whole, fraction = ""] = quantity.split(".");
  return BigInt(whole) * 1_000_000n + BigInt((fraction + "000000").slice(0, 6));
}
const round2 = (n: number) => Math.round(n * 100) / 100;
/** Millionths back to a plain decimal string without trailing zeros: 5, 4.25, 0.75. */
function decimal(value: bigint): string {
  const whole = value / 1_000_000n, fraction = String(value % 1_000_000n).padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export type UnbilledClient = { client_id: string; name: string; amount_minor: number; reserved_minor: number; hours: string; hours_to_bill: number; items: number };
export type UnbilledSummary = {
  currency: string; total_minor: number; reserved_minor: number; hours: string; hours_to_bill: number; items: number; clients: UnbilledClient[];
};

/**
 * What is ready to invoice, per client, for unbilled_summary and the unbilled work view. amount_minor is the
 * remaining amount no draft or invoice holds; reserved_minor is what open drafts hold. hours counts the time items
 * with remaining work, in full, measured in hours; hours_to_bill counts only the share of them not billed yet. Clients are ordered by amount, largest first.
 */
export function summarizeUnbilled(billables: readonly Billable[], clients: readonly ClientRecord[], currency: string): UnbilledSummary {
  const names = new Map(clients.map(client => [client.id, client.name]));
  const rows = new Map<string, { amount: number; reserved: number; hours: bigint; open: number; items: number }>();
  for (const item of billables) {
    if (item.remaining_minor <= 0 && item.reserved_minor <= 0) continue;
    const row = rows.get(item.client_id) ?? { amount: 0, reserved: 0, hours: 0n, open: 0, items: 0 };
    row.amount += item.remaining_minor; row.reserved += item.reserved_minor;
    if (item.remaining_minor > 0) {
      row.items++;
      if (item.kind === "time" && HOUR_UNITS.has(item.unit.trim().toLowerCase())) { row.hours += micro(item.quantity); row.open += Number(item.quantity) * item.remaining_minor / item.amount_minor; }
    }
    rows.set(item.client_id, row);
  }
  const list = [...rows].map(([client_id, row]) => ({ client_id, name: names.get(client_id) ?? "Unknown client", amount_minor: row.amount,
    reserved_minor: row.reserved, hours: decimal(row.hours), hours_to_bill: round2(row.open), items: row.items, _open: row.open, _hours: row.hours }))
    .sort((a, b) => b.amount_minor - a.amount_minor || a.name.localeCompare(b.name));
  return {
    currency,
    total_minor: list.reduce((sum, row) => sum + row.amount_minor, 0),
    reserved_minor: list.reduce((sum, row) => sum + row.reserved_minor, 0),
    hours: decimal(list.reduce((sum, row) => sum + row._hours, 0n)),
    hours_to_bill: round2(list.reduce((sum, row) => sum + row._open, 0)),
    items: list.reduce((sum, row) => sum + row.items, 0),
    clients: list.map(({ _hours, _open, ...row }) => row)
  };
}

/**
 * What unbilled_summary leaves out of its sum: time on stopped timers nobody recorded as work, and open projects with
 * a price or budget larger than the work recorded on them. Named beside the sum, never added to it.
 */
export function notInTheSum(timers: readonly Timer[], projects: readonly Project[], billables: readonly Billable[], clients: readonly ClientRecord[], dayOf: (moment: string) => string) {
  const name = (id: string) => clients.find(c => c.id === id)?.name ?? "Unknown client";
  const stopped = timers.filter(t => t.state === "stopped" && (t.minutes ?? 0) > 0).map(t => ({ timer_id: t.id, client_id: t.client_id, name: name(t.client_id), description: t.description, hours: t.hours!, worked_on: dayOf(t.started_at) }));
  const open = projects.filter(p => p.status === "open" && p.budget_minor !== undefined).map(p => {
    const recorded = billables.filter(b => b.project_id === p.id).reduce((s, b) => s + b.amount_minor, 0);
    return { project_id: p.id, project: p.name, client_id: p.client_id, name: name(p.client_id), budget_minor: p.budget_minor!, recorded_minor: recorded, not_recorded_minor: p.budget_minor! - recorded };
  }).filter(p => p.not_recorded_minor > 0);
  return {
    ...(stopped.length ? { timers_not_recorded: stopped, timers_notice: "Tracked time that is not in the totals because it has no rate yet. Tell the user, and record it with timer_stop and the rate." } : {}),
    ...(open.length ? { budgets_not_recorded: open, budgets_notice: "Not in the totals. If a budget is an agreed fixed price, the part not recorded is still to be billed when it is earned. If it is only a limit, ignore it." } : {}),
  };
}
