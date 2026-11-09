import { env } from "cloudflare:workers";
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { privateOperation } from "../src/mcp";
import { registry } from "../src/registry";
import { collectDigest, digestText, sendDigest } from "../src/digest";
import { rid } from "./auth-fixture";

type Sent = { to: string; subject: string; text: string };
const DAY = "2026-11-08", AT = `${DAY}T10:00:00.000Z`;
function mailer() {
  const sent: Sent[] = [];
  const bindings = { ...env, DIGEST_TO: "boss@example.com", ANALYTICS_API_TOKEN: undefined, EMAIL: { send: async (m: unknown) => { sent.push(m as Sent); return { messageId: "local-only" }; } } } as unknown as Env;
  return { bindings, sent };
}
const person = (extra: Record<string, unknown> = {}) => ({ userId: rid(), email: `${rid()}@example.com`, businessId: rid(), clientId: "client-a", clientName: "Claude", internal: false, at: AT, ...extra });

describe("daily digest", () => {
  it("collects the day's sign-ups, activity and progress, without internal accounts", async () => {
    const r = registry(env), jane = person(), staff = person({ internal: true });
    await r.signedIn(jane);
    await r.signedIn(staff);
    await r.activity({ userId: jane.userId, businessId: jane.businessId, day: DAY, milestones: ["first_call", "business"], internal: false, at: AT });
    const d = await collectDigest({ ...env, ANALYTICS_API_TOKEN: undefined } as Env, DAY, DAY);
    expect(d.signups.map(s => s.email)).toContain(jane.email);
    expect(d.signups.map(s => s.email)).not.toContain(staff.email);
    expect(d.signups.find(s => s.email === jane.email)!.assistants).toEqual(["Claude"]);
    expect(d.active.period).toBeGreaterThanOrEqual(1);
    expect(d.milestones.business).toBeGreaterThanOrEqual(1);
    expect(d.usage).toEqual({ unavailable: "ANALYTICS_API_TOKEN is not set." });
  });

  it("includes the day's feedback in full, with the reply email only when agreed", async () => {
    const email = `${rid()}@example.com`;
    await privateOperation(env, { userId: rid(), email }, "feedback_send", { request_id: rid(), kind: "feature", message: "Please add recurring invoices.", reply_ok: true });
    const today = new Date().toISOString().slice(0, 10);
    const d = await collectDigest({ ...env, ANALYTICS_API_TOKEN: undefined } as Env, today, today);
    expect(d.feedback.find(f => f.message === "Please add recurring invoices.")).toMatchObject({ kind: "feature", reply_email: email });
  });

  it("reads like a short report, and says when the day was quiet", () => {
    const base = { from: DAY, to: DAY, signups: [], active: { period: 0, week: 0, month: 0 }, people: 3, milestones: { first_call: 0, business: 0, client: 0, work: 0, draft: 0, issued: 0, payment: 0 },
      usage: { unavailable: "ANALYTICS_API_TOKEN is not set." }, feedback: [], watch: { new_records: 0, issued_invoices: 0 }, adminActions: [] };
    const quiet = digestText(base);
    expect(quiet.subject).toBe("Otis daily: quiet day · 8 Nov 2026");
    expect(quiet.text).toContain("Quiet day.");
    expect(quiet.text).toContain("3 people in total");
    expect(quiet.text).toContain("Usage: unavailable (ANALYTICS_API_TOKEN is not set.)");
    const busy = digestText({ ...base, signups: [{ email: "jane@example.com", assistants: ["Claude"], at: AT, before_tracking: false }], active: { period: 2, week: 4, month: 5 },
      milestones: { ...base.milestones, issued: 1 },
      usage: { tool_calls: [{ tool: "invoice_issue", outcome: "ok", calls: 3 }, { tool: "client_save", outcome: "INVALID_INPUT", calls: 1 }], clients: [], records_created: [{ kind: "client", created: 2 }],
        invoices: [{ currency: "USD", invoices: 2, total_minor: 123450 }, { currency: "JPY", invoices: 1, total_minor: 5000 }], plan_limits: [], demo_calls: [{ day: "2026-11-08 00:00:00", calls: 7 }] },
      feedback: [{ kind: "problem", message: "The total looked wrong.", reply_email: null, internal: false }], watch: { new_records: 1, issued_invoices: 0 } });
    expect(busy.subject).toBe("Otis daily: 1 sign-up, 2 active · 8 Nov 2026");
    expect(busy.text).toContain("jane@example.com via Claude");
    expect(busy.text).toContain("Active: 2 that day, 4 in the last 7 days, 5 in the last 30 days.");
    expect(busy.text).toContain("First invoice issued: 1");
    expect(busy.text).toContain("Tool calls: 4 (1 error: INVALID_INPUT 1)");
    expect(busy.text).toContain("Records created: client 2");
    expect(busy.text).toContain("Invoices issued: 2 in USD totalling $1,234.50; 1 in JPY totalling ¥5,000");
    expect(busy.text).toContain("Demo calls: 7");
    expect(busy.text).toContain("[problem] The total looked wrong. (no reply wanted)");
    expect(busy.text).toContain("1 business at 80% of its monthly new records");
    expect(busy.text).not.toContain("Quiet day.");
  });

  it("the first digest covers everything since launch, then daily ones follow", async () => {
    const m = mailer();
    expect(await sendDigest(m.bindings, new Date("2026-11-09T06:00:00Z"))).toBe(true);
    expect(m.sent.map(s => s.to)).toEqual(["boss@example.com"]);
    expect(m.sent[0].subject).toMatch(/^Otis since launch: .* · 20 Oct – 8 Nov 2026$/);
    expect(m.sent[0].text).toContain("since launch");
    expect(m.sent[0].text).toContain("Tracking of sign-ups, activity and usage began on 25 October 2026");
    expect(await sendDigest(m.bindings, new Date("2026-11-10T06:00:00Z"))).toBe(true);
    expect(m.sent[1].subject).toMatch(/^Otis daily: .* · 9 Nov 2026$/);
    const entries = (await registry(env).accessLog(50, 0)).records.filter(r => r.tool === "daily_digest");
    expect(entries.map(r => r.reason)).toEqual(["Daily admin digest for 2026-11-09", "Since-launch digest for 2026-10-20 to 2026-11-08"]);
  });

  it("marks people who used Otis before tracking began", () => {
    const text = digestText({ from: "2026-10-20", to: DAY, signups: [{ email: "early@example.com", assistants: [], at: AT, before_tracking: true }], active: { period: 1, week: 1, month: 1 }, people: 1,
      milestones: { first_call: 0, business: 0, client: 0, work: 0, draft: 0, issued: 0, payment: 0 }, usage: { unavailable: "x" }, feedback: [], watch: { new_records: 0, issued_invoices: 0 }, adminActions: [] }).text;
    expect(text).toContain("- early@example.com (using Otis before tracking began)");
    expect(text).toContain("Active: 1 person over the period");
  });

  it("sends nothing without DIGEST_TO", async () => {
    const m = mailer();
    expect(await sendDigest({ ...m.bindings, DIGEST_TO: undefined } as Env, new Date("2026-11-09T06:00:00Z"))).toBe(false);
    expect(m.sent).toEqual([]);
  });

  it("still sends when the usage queries fail", async () => {
    const m = mailer();
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("down", { status: 500 }));
    try {
      expect(await sendDigest({ ...m.bindings, ANALYTICS_API_TOKEN: "test-token" } as Env, new Date("2026-11-09T06:00:00Z"))).toBe(true);
      expect(m.sent[0].text).toContain("Usage: unavailable (Analytics Engine answered 500.)");
    } finally {
      spy.mockRestore();
    }
  });

  it("the daily schedule sends the digest", async () => {
    const m = mailer();
    const ctx = createExecutionContext();
    await worker.scheduled!(createScheduledController({ scheduledTime: new Date("2026-11-09T06:00:00Z"), cron: "0 6 * * *" }), m.bindings, ctx);
    await waitOnExecutionContext(ctx);
    expect(m.sent).toHaveLength(1);
  });
});
