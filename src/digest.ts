import { allPeople, businessTotals, usageEvents } from "./admin";
import { notifyDigest } from "./notify";
import { registry, type Milestone } from "./registry";
import { emailList } from "./tracking";
import { eu } from "./regions";

/**
 * The daily admin digest: the previous UTC day's sign-ups, activity, progress, usage, feedback, plan pressure and admin
 * actions, emailed to DIGEST_TO by the 06:00 UTC cron (wrangler.jsonc). Internal accounts are left out. It is sent every
 * day, quiet or not, so a missing email means something broke. The very first digest covers everything since launch.
 */
export const LAUNCH_DAY = "2026-10-20";
/** The registry and usage events started with the admin deploy; earlier activity was not recorded. */
export const TRACKING_DAY = "2026-10-25";
type Rows = Record<string, unknown>[];
export type Digest = {
  from: string; to: string;
  signups: { email: string; assistants: string[]; at: string; before_tracking: boolean }[];
  active: { period: number; week: number; month: number };
  people: number;
  milestones: Record<Milestone, number>;
  usage: Record<string, Rows> | { unavailable: string };
  feedback: { kind: string; message: string; reply_email: string | null; internal: boolean }[];
  watch: { new_records: number; issued_invoices: number };
  adminActions: { at: string; admin: string; tool: string; target_email: string | null; reason: string | null; outcome: string }[];
};

export async function collectDigest(env: Env, from: string, to: string): Promise<Digest> {
  const r = registry(env);
  const report = await r.periodReport(from, to);
  const stats = await r.stats({ from: to, to, includeInternal: false });
  const people = await allPeople(env);
  let usage: Digest["usage"];
  if (!env.ANALYTICS_API_TOKEN) usage = { unavailable: "ANALYTICS_API_TOKEN is not set." };
  else {
    try { usage = await usageEvents(env, people, from, to, false); } catch (e) { usage = { unavailable: e instanceof Error ? e.message : "The usage queries failed." }; }
  }
  const inbox = JSON.parse(await eu(env.FEEDBACK).getByName("inbox").list({ from, to, limit: 100, offset: 0 })) as { records: { account_id: string; kind: string; message: string; email?: string }[] };
  const internal = new Set(people.filter(p => p.internal).map(p => p.user_id));
  return {
    from, to, signups: report.signups, people: report.people, milestones: report.milestones, adminActions: report.adminActions,
    active: { period: report.active, week: stats.wau, month: stats.mau },
    usage,
    feedback: inbox.records.map(f => ({ kind: f.kind, message: f.message, reply_email: f.email ?? null, internal: internal.has(f.account_id) })),
    watch: (await businessTotals(env, people, false)).plan_pressure
  };
}

const STEPS: [Milestone, string][] = [["first_call", "First tool call"], ["business", "Business set up"], ["client", "First client"], ["work", "First work recorded"],
  ["draft", "First invoice draft"], ["issued", "First invoice issued"], ["payment", "First payment recorded"]];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sum = (rows: Rows, key: string) => rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
function money(minor: number, currency: string): string {
  try {
    const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
    return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
  } catch { return `${minor} ${currency} minor units`; }
}

export function digestText(d: Digest): { subject: string; text: string } {
  const date = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
  const single = d.from === d.to, sameYear = d.from.slice(0, 4) === d.to.slice(0, 4);
  const short = single ? date(d.to, { day: "numeric", month: "short", year: "numeric" })
    : `${date(d.from, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })} – ${date(d.to, { day: "numeric", month: "short", year: "numeric" })}`;
  const calls = "unavailable" in d.usage ? 0 : sum(d.usage.tool_calls, "calls");
  const quiet = !d.signups.length && !d.active.period && !d.feedback.length && !calls;
  const subject = `Otis ${single ? "daily" : "since launch"}: ${quiet ? "quiet day" : `${plural(d.signups.length, "sign-up")}, ${d.active.period} active`} · ${short}`;

  const lines = single
    ? [`Otis on ${date(d.to, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} (UTC). Internal accounts are not counted.`, ""]
    : [`Otis from ${date(d.from, { day: "numeric", month: "long", year: "numeric" })} to ${date(d.to, { day: "numeric", month: "long", year: "numeric" })} (UTC), since launch. Internal accounts are not counted.`,
      `Tracking of sign-ups, activity and usage began on ${date(TRACKING_DAY, { day: "numeric", month: "long", year: "numeric" })}; feedback and stored records go back to launch.`, ""];
  if (quiet) lines.push("Quiet day.", "");
  lines.push(d.signups.length ? `Sign-ups (${d.signups.length})` : "Sign-ups: none.");
  for (const s of d.signups) lines.push(`- ${s.email}${s.assistants.length ? ` via ${s.assistants.join(" and ")}` : ""}${s.before_tracking ? " (using Otis before tracking began)" : ""}`);
  lines.push("", `Active: ${single ? `${d.active.period} that day` : `${plural(d.active.period, "person", "people")} over the period`}, ${d.active.week} in the last 7 days, ${d.active.month} in the last 30 days.`, `${plural(d.people, "person", "people")} in total, not counting internal accounts.`);
  const reached = STEPS.filter(([m]) => d.milestones[m] > 0);
  lines.push("", reached.length ? "Progress" : "Progress: nobody reached a new step.");
  for (const [m, label] of reached) lines.push(`- ${label}: ${d.milestones[m]}`);

  lines.push("");
  if ("unavailable" in d.usage) lines.push(`Usage: unavailable (${d.usage.unavailable})`);
  else {
    const u = d.usage;
    const errors = u.tool_calls.filter(row => row.outcome !== "ok");
    const errorCount = sum(errors, "calls");
    const byCode = new Map<string, number>();
    for (const row of errors) byCode.set(String(row.outcome), (byCode.get(String(row.outcome)) ?? 0) + Number(row.calls));
    lines.push("Usage", `- Tool calls: ${calls} (${errorCount ? `${plural(errorCount, "error")}: ${[...byCode].map(([code, n]) => `${code} ${n}`).join(", ")}` : "no errors"})`);
    lines.push(`- Records created: ${u.records_created.length ? u.records_created.map(row => `${row.kind} ${row.created}`).join(", ") : "none"}`);
    lines.push(`- Invoices issued: ${u.invoices.length ? u.invoices.map(row => `${row.invoices} in ${row.currency} totalling ${money(Number(row.total_minor), String(row.currency))}`).join("; ") : "none"}`);
    lines.push(`- Plan-limit refusals: ${u.plan_limits.length ? u.plan_limits.map(row => `${row.plan_limit} ${row.refusals}`).join(", ") : "none"}`);
    lines.push(`- Demo calls: ${sum(u.demo_calls, "calls")}`);
  }

  lines.push("", d.feedback.length ? `Feedback (${d.feedback.length})` : "Feedback: none.");
  for (const f of d.feedback) lines.push(`- [${f.kind}] ${f.message} (${f.reply_email ? `reply to ${f.reply_email}` : "no reply wanted"})${f.internal ? " (internal account)" : ""}`);
  lines.push("", d.watch.new_records || d.watch.issued_invoices
    ? `Watch list: ${plural(d.watch.new_records, "business", "businesses")} at 80% of its monthly new records, ${d.watch.issued_invoices} at 80% of issued invoices.`
    : "Watch list: no business near a monthly limit.");
  lines.push("", d.adminActions.length ? `Admin actions (${d.adminActions.length})` : "Admin actions: none.");
  for (const a of d.adminActions) lines.push(`- ${a.at.slice(11, 16)} ${a.tool} by ${a.admin}${a.target_email ? ` about ${a.target_email}` : ""}${a.reason ? `: ${a.reason}` : ""} (${a.outcome})`);
  return { subject, text: lines.join("\n") };
}

/**
 * Emails the digest for the UTC day before `now` to every DIGEST_TO address, and records it in the access log.
 * The first digest ever sent covers LAUNCH_DAY to that day instead.
 */
export async function sendDigest(env: Env, now = new Date()): Promise<boolean> {
  const recipients = emailList(env.DIGEST_TO);
  if (!recipients.length) return false;
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString().slice(0, 10);
  const from = await registry(env).digestSent() ? day : LAUNCH_DAY;
  const { subject, text } = digestText(await collectDigest(env, from, day));
  for (const to of recipients) await notifyDigest(env, to, subject, text);
  await registry(env).log({ admin: "daily digest", tool: "daily_digest", outcome: "sent", at: new Date().toISOString(),
    reason: from === day ? `Daily admin digest for ${day}` : `Since-launch digest for ${from} to ${day}` });
  return true;
}
